// Essai : Super Ressort (2026-12-18). 27 Ressorts en 3 x 3 x 3 se changent en 3 Super Ressorts empilés (fait par le serveur), qui lancent deux
// fois plus haut (~16,3 kubes) sans fausse alerte « vol », au polling comme en temps réel ; le même saut sans rien dessous reste
// signalé.
// Base de TEST (crée des comptes et des kubes loin de tout, puis les efface).
// usage : KUBE_DB_URL=... node tools/test/super_ressort_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import WebSocket from 'ws';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const put = (x, y, z, b) => db.query(`INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, $4)
	ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block`, [...addr(x, y, z), b]);
const get = async (x, y, z) => (await db.query('SELECT block FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z))).rows[0]?.block ?? null;
const JUMP = 72, SUPER = 78;
const G = 2;
const X = 305 * 32 + 10, Y = 300 * 32 + 10;   // Super Ressort
const X2 = X + 40, Y2 = Y;                    // témoins, hors de portée du Super Ressort
const cells = [];
for (const [x0, y0] of [[X, Y], [X2, Y2]]) for (let dx = -2; dx <= 5; dx++) for (let dy = -2; dy <= 5; dy++) cells.push([x0 + dx, y0 + dy, G]);
const cube = [];
for (let i = 0; i < 27; i++) cube.push([X + i % 3, Y + Math.trunc(i / 3) % 3, G + 1 + Math.trunc(i / 9)]);
const ids = [];
async function joueur(nom, at) {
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
		safe_x = $1, safe_y = $2, safe_z = $3 WHERE id = $4`, [...at, id]);
	await call('poll', { rev: 1, play: r.play, pos: [...at, 0] });
	const notes = async () => (await db.query(`SELECT detail FROM cheat_log WHERE player_id = $1`, [id])).rows.map(r => r.detail);
	return { id, play: r.play, rt: r.rt, call, notes };
}
// rebonds sur place, comme le jeu (40 images/s ; gravité 0,03 par image, chute limitée à 0,9), une position tous les 0,1 s
function bounces(z0, v0, n) {
	const out = [];
	for (let k = 0; k < n; k++) {
		let z = z0, g = -v0, t = 0;
		do { z -= g; g = Math.min(0.9, g + 0.03); t++; if (t % 4 === 0) out.push(Math.max(z0, z)); } while (z > z0);
		out.push(z0);
	}
	return out;
}
async function rebondir(P, at, v0, n) {
	const ws = new WebSocket(SITE.replace('http', 'ws') + 'ws');
	await new Promise(res => ws.on('open', res));
	ws.send(JSON.stringify({ t: 'hello', token: P.rt }));
	await wait(400);
	for (let i = 0; i < 5; i++) { ws.send(JSON.stringify({ t: 'pos', x: at[0], y: at[1], z: at[2], a: 0, s: 0 })); await wait(100); }
	let top = 0;
	for (const z of bounces(at[2], v0, n)) { top = Math.max(top, z - at[2]); ws.send(JSON.stringify({ t: 'pos', x: at[0], y: at[1], z, a: 0, s: 0 })); await wait(100); }
	await wait(1500);
	ws.close();
	return top;
}
try {
	for (const [x, y, z] of cells) await put(x, y, z, 10);
	for (const [x, y, z] of cube) await put(x, y, z, JUMP);
	await put(X2 + 1, Y2 + 1, G + 1, JUMP);

	// 1. mégakube de 27 Ressorts : 3 Super Ressorts empilés au centre, depuis le bas
	const P = await joueur('SupR', [X + 1.5, Y + 4.5, G + 1]);
	const r = await P.call('mk', { play: P.play, x: X, y: Y, z: G + 1, id: JUMP, pos: [X + 1.5, Y + 4.5, G + 1] });
	ok(r.ok, 'mégakube de Ressorts accepté', r);
	const col = [await get(X + 1, Y + 1, G + 1), await get(X + 1, Y + 1, G + 2), await get(X + 1, Y + 1, G + 3)];
	ok(col.every(b => b === SUPER), '3 Super Ressorts empilés au centre', col);
	const rest = [];
	for (const [x, y, z] of cube) if (!(x === X + 1 && y === Y + 1)) rest.push(await get(x, y, z));
	ok(rest.length === 24 && rest.every(b => b === 0), 'les 24 autres Ressorts ont disparu', rest);

	// 2. polling : debout sur la pile de Super Ressorts, 16 kubes plus haut une seconde après
	const on = [X + 1.5, Y + 1.5, G + 4];
	await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', safe_x = $1, safe_y = $2, safe_z = $3 WHERE id = $4`, [...on, P.id]);
	await P.call('poll', { play: P.play, pos: [...on, 0] });
	await wait(1000);
	const q = await P.call('poll', { play: P.play, pos: [on[0], on[1], on[2] + 16, 0] });
	ok(!q.correct, 'polling : 16 kubes au-dessus du Super Ressort, pas corrigé', q.correct);
	await wait(1000);
	await P.call('poll', { play: P.play, pos: [...on, 0] });

	// 3. temps réel : trois rebonds sur le Super Ressort
	const top = await rebondir(P, on, 0.7 * Math.SQRT2, 3);
	ok(top > 15.5 && top < 17, `rebonds de ${top.toFixed(1)} kubes`);
	ok((await P.notes()).length === 0, 'temps réel : rebonds sur le Super Ressort, pas signalé', await P.notes());

	// 4. témoins, sur une autre dalle : rebonds normaux sur un Ressort ordinaire (pas signalé), puis les rebonds du Super Ressort sans
	// aucun Ressort dessous (signalé : le Super Ressort n'ouvre rien ailleurs)
	const at2 = [X2 + 1.5, Y2 + 1.5, G + 2];
	const U = await joueur('SupU', at2);
	await rebondir(U, at2, 0.7, 3);
	ok((await U.notes()).length === 0, 'Ressort ordinaire, rebonds normaux : pas signalé', await U.notes());
	await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(X2 + 1, Y2 + 1, G + 1));
	const T = await joueur('SupT', at2);
	await rebondir(T, at2, 0.7 * Math.SQRT2, 2);
	const n = await T.notes();
	ok(n.some(d => /monté|ne retombe|sans appui|en l'air/.test(d)), 'sans Ressort, rebonds de 16 kubes : signalé', n);
} finally {
	for (const [x, y, z] of [...cells, ...cube, [X2 + 1, Y2 + 1, G + 1]]) await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z));
	for (const id of ids) {
		await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM edit_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
	}
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
