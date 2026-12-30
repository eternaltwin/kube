// Essai : Dolmens ramassés et reposés (action set, zone louée seulement), au moins trois l'un sur l'autre pour révéler la carte (dolmen),
// pas de jetons gagnés en les déplaçant, mégakube de Dolmen (mk) : zone retenue, découverte en y entrant (poll), plus de mégakube
// de Sombre ni de Dolmen dans les 5 x 5 zones autour.
// Base de TEST (crée deux comptes à mot de passe, une location et des kubes loin de tout, puis les efface).
// usage (Docker) : docker compose exec app node tools/test/dolmen_mega_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { hashPassword } from '../../server/core/passwords.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra).slice(0, 300))); if (!cond) fails++; };
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const cells = new Set();
const put = (x, y, z, b, pid = null) => { cells.add(`${x},${y},${z}`); return db.query(`INSERT INTO world_edits (gx, gy, addr, block, player_id) VALUES ($1, $2, $3, $4, $5)
	ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block, player_id = EXCLUDED.player_id`, [...addr(x, y, z), b, pid]); };
const block = async (x, y, z) => (await db.query('SELECT block FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z))).rows[0]?.block ?? null;
// un joueur connecté, avec sa partie ouverte
async function joueur(nom) {
	const pseudo = nom + Math.random().toString(36).slice(2, 7);
	const id = (await db.query('INSERT INTO players (pseudo, pass_hash) VALUES ($1, $2) RETURNING id', [pseudo, await hashPassword('motdepasse123')])).rows[0].id;
	let cookie = '';
	const call = async (a, b = {}) => {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
		return r.json();
	};
	await call('login', { pseudo, pass: 'motdepasse123' });
	const play = (await call('play', { tz: -60 })).play, j = { id, pseudo, pos: null };
	j.at = async (x, y, z) => { j.pos = [x, y, z]; await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', energy_used = 0, mk_day = 0 WHERE id = $4`, [x, y, z, id]); };
	j.call = (a, b = {}) => call(a, { play, pos: j.pos, ...b });
	j.edit = (x, y, z, b, old) => j.call('set', { edits: [[x, y, z, b, old, 0, ...j.pos]] });
	j.inv = async v => { if (v) await db.query('UPDATE players SET inv = $1 WHERE id = $2', [JSON.stringify(v), id]); return JSON.parse((await db.query('SELECT inv FROM players WHERE id = $1', [id])).rows[0].inv || '{}'); };
	j.row = async c => (await db.query(`SELECT ${c} AS v FROM players WHERE id = $1`, [id])).rows[0].v;
	return j;
}
const ZX = 320, ZY = 320, X0 = ZX * 32, Y0 = ZY * 32, Z = 20;   // zone loin de tout
const J = await joueur('Dom'), L = await joueur('Lou');
const rights = r => db.query('UPDATE rentals SET rights = $1 WHERE zx = $2 AND zy = $3', [JSON.stringify(r), ZX, ZY]);
const cube = async (ox, oy, b) => { for (let i = 0; i < 27; i++) await put(ox + i % 3, oy + Math.trunc(i / 3) % 3, Z + Math.trunc(i / 9), b, J.id); };
const mk = (j, ox, oy, id) => { for (let k = 0; k < 3; k++) cells.add(`${ox + 1},${oy + 1},${Z + k}`); return j.call('mk', { x: ox, y: oy, z: Z, id }); };
try {
	const A = [X0 + 10, Y0 + 10];
	const tower = async () => { for (let k = 0; k < 3; k++) await put(...A, Z + k, 56, L.id); };
	await tower();
	await put(A[0], A[1], Z - 1, 3);   // appui
	await J.at(A[0] + 2.5, A[1] + 0.5, Z);
	await J.inv({ 56: 1 });

	// ------------------------------------------------ hors zone louée, sans droits, avec le droit de prendre
	let r = await J.edit(...A, Z + 2, 0, 56);
	ok(r.refused?.[0]?.[3] === 'dolmen' && await block(...A, Z + 2) === 56, 'hors zone louée : pas ramassable', r.refused);
	r = await J.edit(...A, Z + 3, 56, 0);
	ok(r.refused?.[0]?.[3] === 'dolmen' && (await J.inv())[56] === 1, 'hors zone louée : pas posable', r.refused);
	await db.query(`INSERT INTO rentals (zx, zy, player_id, until, rights) VALUES ($1, $2, $3, now() + interval '10 days', '[]')`, [ZX, ZY, L.id]);
	r = await J.edit(...A, Z + 2, 0, 56);
	ok(r.refused?.[0]?.[3] === 'zone', 'zone louée sans droits : refusé', r.refused);
	await rights([{ name: J.pseudo, put: 0, take: 1 }]);
	await db.query("UPDATE players SET items = '{\"bag\":6}' WHERE id = $1", [J.id]);
	await J.inv({ 56: 3, 3: 20 });
	r = await J.edit(...A, Z + 2, 0, 56);
	ok(r.refused?.[0]?.[3] === 'sac' && await block(...A, Z + 2) === 56, 'trois Dolmens dans le plus grand sac (200) : le quatrième est refusé', r.refused);
	// tous les Dolmens de la zone, le dernier aussi
	await J.inv({});
	for (let k = 2; k >= 0; k--) r = await J.edit(...A, Z + k, 0, 56);
	ok(!r.refused.length && r.inv[56] === 3 && await block(...A, Z) === 0, 'la tour entière, seul Dolmen de la zone : ramassée', r.inv);
	r = await J.call('dolmen_del', { x: A[0], y: A[1], z: Z });
	ok(/inconnue/.test(r.error || ''), 'suppression d\'un Dolmen en double : n\'existe plus', r);
	await db.query("UPDATE players SET items = '{\"bag\":0}' WHERE id = $1", [J.id]);
	await tower();
	await J.inv({});
	await J.edit(A[0] + 1, A[1], Z, 0, 0);
	r = await J.edit(...A, Z + 2, 0, 56);
	ok(r.ok && !r.refused.length && r.inv[56] === 1 && await block(...A, Z + 2) === 0, 'droit de prendre : ramassé', r);
	ok(!JSON.parse(await J.row('found') || '[]').includes(56), 'le Dolmen ne compte pas dans la collection');
	await rights([{ name: J.pseudo, put: 1, take: 1 }]);
	r = await J.edit(...A, Z + 2, 56, 0);
	ok(!r.refused.length && await block(...A, Z + 2) === 56, 'annulation (touche U) : remis en place', r.refused);
	r = await J.edit(...A, Z + 2, 0, 56);
	ok(!r.refused.length, 'ramassé de nouveau');

	// ------------------------------------------------ trois l'un sur l'autre pour révéler la carte ; pas de jetons une fois déplacé
	const touch = (j, z = Z) => j.call('dolmen', { x: A[0], y: A[1], z });
	r = await touch(J);
	ok(/trois|3 Dolmens/.test(r.error || ''), 'deux Dolmens seulement : ne révèle rien', r);
	await J.edit(A[0] + 1, A[1], Z, 3, 0);   // une autre action : la suivante n'est pas une annulation
	r = await J.edit(...A, Z + 2, 56, 0);
	ok(!r.refused.length && await block(...A, Z + 2) === 56, 'droit de poser : reposé', r.refused);
	await L.at(A[0] + 2.5, A[1] + 0.5, Z);
	await db.query('UPDATE players SET discovered = NULL WHERE id = ANY($1)', [[J.id, L.id]]);
	r = await touch(J, Z + 1);
	ok(r.ok && r.added === 25 && !r.won, 'trois alignés : 25 zones révélées, pas de jetons (colonne déplacée)', { added: r.added, won: r.won });

	// ------------------------------------------------ jetons d'un Dolmen fabriqué : une seule fois par région
	await J.at(X0 + 24.5, Y0 + 21.5, Z);
	for (let k = 0; k < 3; k++) await put(...A, Z + k, 0);
	await cube(X0 + 20, Y0 + 20, 55);
	r = await mk(J, X0 + 20, Y0 + 20, 55);
	ok(r.ok && !r.won && await block(X0 + 21, Y0 + 21, Z) === 56, 'Dolmen fabriqué là où un autre a été ramassé : pas de jetons', r);
	await db.query('DELETE FROM dolmen_moved WHERE x BETWEEN $1 AND $2', [X0 - 64, X0 + 96]);
	for (let k = 0; k < 3; k++) await put(X0 + 21, Y0 + 21, Z + k, 0);
	await cube(X0 + 20, Y0 + 20, 55);
	r = await mk(J, X0 + 20, Y0 + 20, 55);
	ok(r.ok && r.won > 0, 'région vierge : jetons comme avant', r);
	for (let k = 0; k < 3; k++) await put(X0 + 21, Y0 + 21, Z + k, 0);

	// ------------------------------------------------ mégakube de Dolmen
	const M = [X0 + 20, Y0 + 20];
	await cube(...M, 56);
	await db.query("UPDATE rentals SET until = now() - interval '1 day' WHERE zx = $1 AND zy = $2", [ZX, ZY]);
	r = await mk(J, ...M, 56);
	ok(/zone louée/.test(r.error || '') && await block(...M, Z) === 56, 'hors zone louée : refusé, les 27 Dolmens restent', r);
	await db.query("UPDATE rentals SET until = now() + interval '10 days' WHERE zx = $1 AND zy = $2", [ZX, ZY]);
	await db.query('UPDATE players SET discovered = NULL WHERE id = ANY($1)', [[J.id, L.id]]);
	const [mk0, tok0] = [await J.row('mk_total'), await J.row('tokens')];
	r = await mk(J, ...M, 56);
	ok(r.ok && r.mega?.added === 25, 'mégakube de Dolmen : accepté, zones découvertes par celui qui le fait', { ok: r.ok, added: r.mega?.added, err: r.error });
	ok(await J.row('mk_total') === mk0 + 1 && await J.row('tokens') === tok0, 'compté dans les mégakubes, sans jetons');
	let left = 0;
	for (let i = 0; i < 27; i++) if (await block(M[0] + i % 3, M[1] + Math.trunc(i / 3) % 3, Z + Math.trunc(i / 9)) !== 0) left++;
	ok(left === 0, 'les 27 Dolmens ont disparu');

	// un autre joueur entre dans la zone (position acceptée par le serveur)
	const poll = j => j.call('poll', { pos: [...j.pos, 0], rev: 0 });
	await L.at(X0 - 8.5, Y0 + 10.5, Z);
	r = await poll(L);
	ok(!r.mega && !(await L.row('discovered')), 'zone d\'à côté : rien', r.mega);
	await L.at(X0 + 4.5, Y0 + 10.5, Z);
	const tl = await L.row('tokens');
	r = await poll(L);
	ok(r.mega?.added === 25 && r.mega.discovered.includes(`${ZX + 2},${ZY - 2}`) && JSON.parse(await L.row('discovered')).length === 25, 'entrée dans la zone : 25 zones découvertes', { z: r.mega?.z, added: r.mega?.added });
	r = await poll(L);
	ok(r.mega && r.mega.added === undefined && await L.row('tokens') === tl, 'ensuite : la zone est signalée, rien de plus, pas de jetons', r.mega);

	// plus de mégakube de Sombre ni de Dolmen dans les 5 x 5 zones autour, même pour un autre
	const near = async (dzx, id) => {
		const ox = X0 + dzx * 32 + 4, oy = Y0 + 4;
		await cube(ox, oy, id);
		await J.at(ox + 5.5, oy + 1.5, Z);
		return { r: await mk(J, ox, oy, id), left: await block(ox, oy, Z) };
	};
	let n = await near(0, 56);
	ok(/révèle déjà/.test(n.r.error || '') && n.left === 56, 'deuxième mégakube de Dolmen dans la zone : refusé', n);
	n = await near(2, 55);
	ok(/révèle déjà/.test(n.r.error || '') && n.left === 55, 'mégakube de Sombre à 2 zones : refusé, les kubes restent', n);
	n = await near(3, 55);
	ok(n.r.ok, 'mégakube de Sombre à 3 zones : accepté', n);
} finally {
	for (const c of cells) {
		const a = addr(...c.split(',').map(Number));
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', a);
		await db.query('DELETE FROM edit_log WHERE gx = $1 AND gy = $2 AND addr = $3', a);
	}
	await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2', [ZX, ZY]);
	await db.query('DELETE FROM dolmen_megas WHERE zx = $1 AND zy = $2', [ZX, ZY]);
	await db.query('DELETE FROM dolmen_moved WHERE x BETWEEN $1 AND $2 AND y BETWEEN $3 AND $4', [X0 - 64, X0 + 160, Y0 - 64, Y0 + 96]);
	for (const t of ['dolmen_mega_seen', 'dolmen_touched', 'wallet_history', 'cheat_log']) await db.query(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [[J.id, L.id]]);
	await db.query('DELETE FROM players WHERE id = ANY($1)', [[J.id, L.id]]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
