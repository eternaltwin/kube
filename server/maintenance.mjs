// Ménage, dans le serveur lui-même : quelques minutes après le démarrage puis une fois par jour.
//   - journal des kubes posés / pris (edit_log) de plus de 30 jours : il ne sert qu'aux envois récents et aux statistiques de
//     l'admin, l'état du monde est dans world_edits. Par paquets de 50 000 lignes, sans bloquer la table ;
//   - notifications de plus de 60 jours ;
//   - journal des groupes de plus de 60 jours ;
//   - essais de connexion ratés de plus d'un jour, sessions finies ;
//   - traces de connexion (doubles comptes) de plus de 90 jours ;
//   - fichiers bruts du monde (2 Mo) qui ont leur version compressée.
// Et toutes les 30 minutes : les locations ouvertes à un groupe qui se terminent bientôt (journal du groupe), et le sol du niveau le plus bas des zones publiques se régénère (game/publicfloor.mjs).
import { Db } from './core/db.mjs';
import { prune as pruneSessions } from './core/session.mjs';
import { pruneRaw } from './game/world.mjs';
import { regenPublicFloor } from './game/publicfloor.mjs';
import { logRentEnds, LOG_DAYS } from './game/groupe-journal.mjs';
import { startEtForum, stopEtForum } from './game/etforum.mjs';

const DAY = 86400000;
let timer = null, floorTimer = null, running = false;
export const lastMaintenance = { at: null, summary: '' };   // dernier ménage (onglet Serveur du panneau admin)

const pause = ms => new Promise(r => setTimeout(r, ms));

export async function maintenance() {
	if (running) return;
	running = true;
	const db = new Db();
	try {
		let logs = 0;
		for (let i = 0; i < 400; i++) {
			const r = await db.q("DELETE FROM edit_log WHERE id IN (SELECT id FROM edit_log WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '30' DAY LIMIT 50000)");
			logs += r.rowCount;
			if (r.rowCount < 50000) break;
			await pause(2000);   // laisse passer les joueurs entre deux paquets
		}
		await db.q("DELETE FROM admin_log WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '365' DAY");
		await db.q("DELETE FROM notifs WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '60' DAY");   // la liste ne montre que 30 jours
		await db.q(`DELETE FROM groupe_journal WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '${LOG_DAYS}' DAY`);
		await db.q('DELETE FROM server_errors WHERE at < ?', [Date.now() - 30 * DAY]);   // journal des erreurs : 30 jours
		await db.q("DELETE FROM player_traces WHERE last_at < CURRENT_TIMESTAMP - INTERVAL '90' DAY");
		const fails = (await db.q("DELETE FROM login_fails WHERE at < CURRENT_TIMESTAMP - INTERVAL '1' DAY")).rowCount;
		const sessions = await pruneSessions(db);
		await db.release();
		const raw = await pruneRaw();
		lastMaintenance.at = Date.now();
		lastMaintenance.summary = `${logs} lignes du journal des kubes, ${fails} essais de connexion, ${sessions} sessions finies, ${raw} fichiers bruts du monde effacés`;
		if (logs || fails || sessions || raw)
			console.log(`Kube ménage : ${logs} lignes du journal des kubes, ${fails} essais de connexion, ${sessions} sessions finies, ${raw} fichiers bruts du monde effacés`);
	} catch (e) {
		console.error('Kube ménage :', e?.message || e);
	} finally {
		await db.release().catch(() => { });
		running = false;
	}
}

// sol des zones publiques : toutes les 30 minutes
async function floorTick() {
	try {
		const r = await regenPublicFloor();
		if (r.soil || r.concrete) console.log(`Kube : sol des zones publiques régénéré (${r.soil} case(s) de sol, ${r.concrete} béton(s)).`);
	} catch (e) { console.error('Kube sol des zones publiques :', e?.message || e); }
}

// journal des groupes : locations qui se terminent bientôt
async function rentEndsTick() {
	const db = new Db();
	try { await logRentEnds(db); } catch (e) { console.error('Kube journal des groupes :', e?.message || e); } finally { await db.release().catch(() => { }); }
}

export function startMaintenance() {
	const run = () => { maintenance(); timer = setTimeout(run, DAY); timer.unref(); };
	timer = setTimeout(run, 5 * 60000);   // pas au démarrage même : le serveur a mieux à faire
	timer.unref();
	floorTimer = setInterval(() => { floorTick(); rentEndsTick(); }, 30 * 60000);
	floorTimer.unref();
	startEtForum();   // forum relié à celui d'Eternaltwin : relu en arrière-plan (mentions)
}
export function stopMaintenance() { clearTimeout(timer); timer = null; clearInterval(floorTimer); floorTimer = null; stopEtForum(); }
