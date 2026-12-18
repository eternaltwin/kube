// Essai (temps réel) : la nage repart de zéro quand le jeu dit qu'il ne nage plus (il a touché un kube qui n'est pas de l'eau :
// rocher, Ressort), même sans position envoyée pile au contact ; nager trop loin sans jamais rien toucher reste signalé.
// (2026-12-18 : explorateurs signalés « loin de la terre » à tort)
// Base de TEST. usage : KUBE_DB_URL=... node tools/test/nage_rt_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import WebSocket from 'ws';
import { Ctx } from '../../server/core/context.mjs';
import { worldBlocks } from '../../server/game/world.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
// pleine mer : 120 colonnes de suite vers l'est sans rien de plein jusqu'à z = 5 (eau ou vide), et pas de terre à côté
const ctx = new Ctx({}, null);
let SEA = null;
for (let k = 0; k < 400 && !SEA; k++) {
	const x = -6000 + (k % 20) * 300, y = 5000 + Math.floor(k / 20) * 300, cells = [];
	for (let d = -2; d <= 122; d++) for (let dy = -2; dy <= 2; dy++) for (let z = 0; z <= 5; z++) cells.push([x + d, y + dy, z]);
	const w = await worldBlocks(ctx, cells);
	if ([...w.values()].every(b => b === 0 || b === 2) && w.get(`${x},${y},0`) === 2) SEA = [x + 0.5, y + 0.5, 1];
}
ok(!!SEA, 'pleine mer trouvée', SEA);
const ids = [];
async function nageur(nom) {
	let cookie = '';
	const call = async (a, b = {}) => {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
		return r.json();
	};
	await db.query("UPDATE players SET created_at = created_at - INTERVAL '2 hours'");
	const pseudo = nom + Math.random().toString(36).slice(2, 7);
	await call('register', { pseudo, pass: 'motdepasse123' });
	const id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
	ids.push(id);
	const r = await call('play', { tz: -60 });
	await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', pos_last = now() AT TIME ZONE 'utc', ac_swim = 0, ac_air = 0,
		safe_x = $1, safe_y = $2, safe_z = $3 WHERE id = $4`, [...SEA, id]);
	await call('poll', { rev: 1, play: r.play, pos: [...SEA, 0] });   // vitesse et nage permises données au relais
	const ws = new WebSocket(SITE.replace('http', 'ws') + 'ws');
	await new Promise(res => ws.on('open', res));
	ws.send(JSON.stringify({ t: 'hello', token: r.rt }));
	await wait(400);
	const p = { x: SEA[0], y: SEA[1], z: SEA[2] };
	// n positions, 10 par seconde, de dx kubes chacune ; s : bits du jeu (2 : nage)
	const go = async (n, dx, s, z = () => 1) => { for (let i = 0; i < n; i++) { p.x += dx; ws.send(JSON.stringify({ t: 'pos', x: p.x, y: p.y, z: z(i), a: 0, s })); await wait(100); } };
	const notes = async () => (await db.query(`SELECT detail FROM cheat_log WHERE player_id = $1 AND kind IN ('nage', 'vol')`, [id])).rows.map(r => r.detail);
	return { go, notes, close: () => ws.close() };
}
try {
	if (SEA) {
		// sans Slip : 32 kubes de nage dans le jeu, le relais signale au-delà de 32 x 1,15 + 5 = 41,8
		const a = await nageur('Explo');
		await a.go(60, 0.6, 2);                                   // 36 kubes à la nage
		await a.go(5, 0.6, 0, i => 1.6 + 0.3 * Math.sin(i));      // saut sur un rocher et retour à l'eau : le jeu ne nage plus (souffle rendu)
		await a.go(60, 0.6, 2);                                   // encore 36 kubes à la nage
		await wait(1500);
		ok((await a.notes()).length === 0, 'explorateur : 36 kubes, un rocher, 36 kubes : pas signalé', await a.notes());
		a.close();
		const b = await nageur('Triche');
		await b.go(120, 0.6, 2);                                  // 72 kubes sans jamais rien toucher
		await wait(1500);
		const n = await b.notes();
		ok(n.some(d => d.includes('loin de la terre')), 'nageur qui ne touche rien : 72 kubes, signalé', n);
		b.close();
	}
} finally {
	for (const id of ids) {
		await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
	}
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
