// Serveur de Kube : pages du site, API du jeu, temps réel (WebSocket) et ménage quotidien, dans un seul processus.
//   npm start (ou yarn start)  ->  écoute sur HOST:PORT ; WebSocket sur <base>ws, ou sur WSS_PORT s'il est donné.
// Configuration : variables d'environnement ou fichier .env (voir .env.example).
import { storeErrors, flushErrors } from './core/errlog.mjs';   // en premier : il garde aussi les erreurs du démarrage
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { cfg, BASE, PORT, WSS_PORT, HOST } from './config.mjs';
import { pool, migrate, schemaState, Db } from './core/db.mjs';
import { grantConfigAdmins } from './game/admins.mjs';
import { runOnceTasks } from './game/once.mjs';
import { syncWorldFiles } from './game/world.mjs';
import { moveImagesToS3 } from './game/photos.mjs';
import { autoSeedBeton } from './game/beton.mjs';
import * as realtime from './realtime.mjs';
import { rtTooFast, rtAllowed } from './game/anticheat.mjs';
import { createApp } from './app.mjs';
import { startMaintenance, stopMaintenance } from './maintenance.mjs';
import { DIST } from './routes/site.mjs';

process.on('unhandledRejection', e => console.error('Kube : erreur non traitée :', e?.stack || e));

// schéma de la base : appliqué par « npm run db:sync » (dbsync.mjs), pas ici ; le serveur vérifie seulement qu'il est à jour.
// KUBE_DB_AUTO_SYNC=true (tests locaux, compte qui a les droits) : appliqué ici, comme avant.
try {
	if (cfg('db_auto_sync', false)) await migrate();
	const st = await schemaState();
	if (st === 'missing' || st === 'old') {
		console.error(st === 'missing'
			? 'Kube : la base n\'a pas encore de schéma : lancez « npm run db:sync » (ou yarn db:sync) avant le serveur.'
			: 'Kube : le schéma de la base n\'est pas à jour (schema.sql a changé) : lancez « npm run db:sync » (ou yarn db:sync).');
		await pool.end().catch(() => { });
		process.exit(1);
	}
	if (st === 'unknown') console.warn('Kube : table schema_sync illisible pour ce compte : schéma de la base supposé à jour.');
	storeErrors(Db);   // journal des erreurs en base, à partir d'ici
} catch (e) {
	console.error('Kube : base de données inaccessible ou schéma impossible à appliquer :', e?.message || e);
	console.error('Vérifiez KUBE_DB_URL (ou KUBE_DB_HOST, KUBE_DB_NAME, KUBE_DB_USER, KUBE_DB_PASS) dans .env.');
	await pool.end().catch(() => { });
	process.exit(1);
}

// u0.keep depuis la base, avant la première génération du monde (sinon une zone serait faite sans lui)
{
	const db = new Db();
	try { await syncWorldFiles(db); } catch (e) {
		// pas de monde à moitié faux : sans u0.keep, les zones générées n'auraient plus les îles gardées
		console.error('Kube : u0.keep impossible à reprendre de la base :', e?.message || e);
		await db.release(); await pool.end().catch(() => { });
		process.exit(1);
	}
	await db.release();
}

const server = http.createServer(createApp());
server.keepAliveTimeout = 65000;   // plus long que celui du serveur web devant (nginx : 60 s)
server.headersTimeout = 66000;
server.requestTimeout = 120000;   // envoi jamais terminé : abandonné
const wsPath = BASE + 'ws';
server.on('upgrade', (req, socket, head) => {
	const p = (req.url || '').split('?')[0];
	if (p === wsPath || p === wsPath + '/') realtime.upgrade(req, socket, head);
	else socket.destroy();
});

// WebSocket sur son propre port (le serveur web y relaie /ws) : toute adresse y mène au temps réel
let wsServer = null;
if (WSS_PORT && WSS_PORT !== PORT) {
	wsServer = http.createServer((req, res) => { res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' }).end('WebSocket seulement.'); });
	wsServer.on('upgrade', (req, socket, head) => realtime.upgrade(req, socket, head));
}

const listen = (srv, port) => new Promise((resolve, reject) => {
	srv.once('error', reject);
	srv.listen(port, HOST, () => { srv.off('error', reject); resolve(); });
});
try {
	await listen(server, PORT);
	if (wsServer) await listen(wsServer, WSS_PORT);
} catch (e) {
	console.error(`Kube : impossible d'écouter (${e.code === 'EADDRINUSE' ? 'port déjà utilisé' : e.message}).`);
	await pool.end().catch(() => { });
	process.exit(1);
}
realtime.onTooFast(rtTooFast);   // joueur trop rapide sur ses positions : anti-triche
realtime.onHello(rtAllowed);     // jeton revérifié en base à chaque connexion
realtime.start();
startMaintenance();
// sans accès au serveur (hébergé par Eternaltwin) : administrateurs de départ (KUBE_ADMINS), puis béton des zones de départ, une fois
(async () => {
	const db = new Db();
	try {
		const n = await grantConfigAdmins({ db });
		if (n) console.log(`Kube : ${n} administrateur(s) de départ nommé(s) (KUBE_ADMINS).`);
	} catch (e) { console.error('Kube : KUBE_ADMINS :', e?.message || e); }
	finally { await db.release(); }
	try { await runOnceTasks(); } catch (e) { console.error('Kube : corrections uniques :', e?.message || e); }
	await autoSeedBeton();
	await moveImagesToS3();
})();
console.log(`Kube : http://${HOST}:${PORT}${BASE} (temps réel : ${wsServer ? `port ${WSS_PORT}` : wsPath})`);
// pages construites par Vite (npm run build) : sans elles, l'API marche mais le site répond 404
if (!fs.existsSync(path.join(DIST, 'index.html'))) console.warn('Kube : public/ est vide : lancez « npm run build » (ou yarn build) pour construire les pages.');

// arrêt propre (mise à jour, redémarrage) : plus de nouvelles connexions, les requêtes en cours se terminent
let stopping = false;
async function shutdown(sig) {
	if (stopping) return;
	stopping = true;
	console.log(`Kube : arrêt (${sig})...`);
	stopMaintenance();
	realtime.stop();
	const closed = Promise.all([server, wsServer].filter(Boolean).map(s => new Promise(r => s.close(r))));
	const force = setTimeout(() => { server.closeAllConnections(); wsServer?.closeAllConnections(); }, 8000);
	await closed;
	clearTimeout(force);
	await flushErrors();
	await pool.end().catch(() => { });
	process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
