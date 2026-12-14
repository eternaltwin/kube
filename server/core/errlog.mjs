// Journal des erreurs du serveur, pour l'onglet « Serveur » du panneau admin : une fois hébergé par Eternaltwin, on n'a plus accès
// aux journaux du serveur. console.error et console.warn continuent d'écrire comme avant ; chaque message est aussi gardé :
//   - en mémoire (les 200 derniers), dès le premier instant ;
//   - en base (table server_errors, 30 jours) dès que la base est prête (storeErrors), toutes les 10 secondes : les erreurs
//     restent visibles après un redémarrage (chaque mise à jour en est un) ;
//   - si le serveur s'arrête avant de les avoir écrites en base (plantage, base inaccessible au démarrage…) : dans un fichier
//     du cache du monde (dossier gardé entre deux démarrages), repris en base au démarrage suivant.
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import { WORLD_CACHE } from '../config.mjs';

const MAX = 200;
const list = [];          // { at, level, msg, n, id }, du plus ancien au plus récent ; id : ligne en base, une fois écrite
const dirty = new Set();  // entrées à écrire (ou à recompter) en base
const PENDING = path.join(WORLD_CACHE, 'erreurs-a-reprendre.jsonl');
export const startedAt = Date.now();
const origError = console.error.bind(console);

function keep(level, msg, at = Date.now(), n = 1) {
	const last = list[list.length - 1];
	// même message répété : compté, pas recopié (une erreur dans une boucle ne remplit pas tout le journal)
	if (last && last.msg === msg && last.level === level) { last.n += n; last.at = at; dirty.add(last); return; }
	const e = { at, level, msg, n, id: null };
	list.push(e); dirty.add(e);
	if (list.length > MAX) list.shift();
}
for (const level of ['error', 'warn']) {
	const orig = console[level].bind(console);
	console[level] = (...args) => {
		try { keep(level, util.format(...args).slice(0, 4000)); } catch { }
		orig(...args);
	};
}

// plantage : le message passe par console.error (donc dans le journal) juste avant l'arrêt
process.on('uncaughtExceptionMonitor', (e, origin) => console.error(`Kube : plantage du serveur (${origin}) :`, e?.stack || e));
// arrêt avec des erreurs pas encore en base : sur le disque, pour le démarrage suivant (écriture synchrone, seule possible ici)
process.on('exit', () => {
	if (!dirty.size) return;
	try {
		fs.mkdirSync(WORLD_CACHE, { recursive: true });
		fs.appendFileSync(PENDING, [...dirty].map(e => JSON.stringify({ at: e.at, level: e.level, msg: e.msg, n: e.n })).join('\n') + '\n');
	} catch { }
});

let Db = null, flushing = null;
// écrit en base ce qui manque ; jamais d'erreur renvoyée (ni écrite par console.error : elle reviendrait ici)
export function flushErrors() {
	if (!Db || !dirty.size) return flushing ?? Promise.resolve();
	flushing ??= (async () => {
		const todo = [...dirty];
		dirty.clear();
		const db = new Db();
		try {
			for (const e of todo) {
				if (e.id) await db.q('UPDATE server_errors SET n = ?, at = ? WHERE id = ?', [e.n, e.at, e.id]);
				else e.id = await db.insertId('INSERT INTO server_errors (at, level, msg, n) VALUES (?, ?, ?, ?)', [e.at, e.level, e.msg, e.n]);
			}
		} catch (err) {
			for (const e of todo) dirty.add(e);   // réessayé au prochain tour
			origError('Kube : journal des erreurs impossible à écrire en base :', err?.message || err);
		} finally {
			await db.release().catch(() => { });
			flushing = null;
		}
	})();
	return flushing;
}
// base prête (appelé par index.mjs) : reprend les erreurs laissées sur le disque au dernier arrêt, puis écrit toutes les 10 s
export function storeErrors(DbClass) {
	Db = DbClass;
	try {
		if (fs.existsSync(PENDING)) {
			const lines = fs.readFileSync(PENDING, 'utf8').split('\n').filter(Boolean);
			fs.rmSync(PENDING, { force: true });
			const old = [];
			for (const l of lines) try { const e = JSON.parse(l); old.push({ at: +e.at || Date.now(), level: e.level === 'warn' ? 'warn' : 'error', msg: String(e.msg).slice(0, 4000), n: +e.n || 1, id: null }); } catch { }
			for (const e of old) dirty.add(e);   // en base seulement : la liste en mémoire est celle de ce démarrage
		}
	} catch { }
	flushErrors();
	setInterval(flushErrors, 10000).unref();
}

// onglet Serveur : les 200 dernières, en base (tous démarrages confondus) ; sans base, celles de la mémoire
export async function recentErrors(db) {
	await flushErrors();
	try {
		const rows = await db.all('SELECT at, level, msg, n FROM server_errors ORDER BY at DESC, id DESC LIMIT ?', [MAX]);
		return rows.map(r => ({ at: Number(r.at), level: r.level, msg: r.msg, n: r.n }));
	} catch { return list.slice().reverse().map(({ at, level, msg, n }) => ({ at, level, msg, n })); }
}
export async function clearErrors(db) {
	await flushErrors();
	list.length = 0; dirty.clear();
	await db.q('DELETE FROM server_errors');
}
