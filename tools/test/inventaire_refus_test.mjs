// Essai : faux « Inventaire » et « Portée » du décalage réseau (2026-12-18).
// - une prise refusée (le jeu a déjà mis le kube dans son sac) suivie de la pose de ce kube : pose refusée, pas notée, une fois par
//   prise refusée ; poser un kube qu'on n'a jamais eu reste noté
// - des kubes envoyés juste après une correction de position (le jeu ne l'a pas encore reçue) : refusés, pas notés « portée »
// Base de TEST (crée des comptes à mot de passe et des kubes loin de tout, puis les efface).
// usage : KUBE_DB_URL=... node tools/test/inventaire_refus_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { hashPassword } from '../../server/core/passwords.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let cookie = '', fails = 0;
const call = async (a, b = {}) => {
	const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
	for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
	return r.json();
};
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const put = (x, y, z, b) => db.query(`INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, $4)
	ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block`, [...addr(x, y, z), b]);
const del = (x, y, z) => db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z));
const KUBE = 3, OTHER = 4;
const X = 303 * 32 + 10, Y = 300 * 32 + 10, G = 2;   // loin de tout : une bande de sol (G) de X - 1 à X + 9
const cells = [];
for (let dx = -1; dx <= 9; dx++) for (let dy = -1; dy <= 1; dy++) cells.push([X + dx, Y + dy, G]);
const FAR = [X + 8, Y, G + 1];   // kube à 7,5 kubes du joueur : hors de portée (7), mais de peu (refus sans note)
const ids = [];
const player = async inv => {
	cookie = '';
	const pseudo = 'InvR' + Math.random().toString(36).slice(2, 7);
	const id = (await db.query(`INSERT INTO players (pseudo, pass_hash, inv) VALUES ($1, $2, $3) RETURNING id`,
		[pseudo, await hashPassword('motdepasse123'), JSON.stringify(inv)])).rows[0].id;
	ids.push(id);
	await call('login', { pseudo, pass: 'motdepasse123' });
	const play = (await call('play', { tz: -60 })).play;
	await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', ac_air = 0, ac_swim = 0 WHERE id = $4`, [X + 0.5, Y + 0.5, G + 1, id]);
	await call('poll', { play, pos: [X + 0.5, Y + 0.5, G + 1, 0] });
	return { id, play };
};
const at = [X + 0.5, Y + 0.5, G + 1];
// [x, y, z, kube mis, kube que le jeu croit dans la case, coffre, position annoncée]
const take = (x, y, z, old, p = at) => [x, y, z, 0, old, 0, ...p];
const place = (x, y, z, b, p = at) => [x, y, z, b, 0, 0, ...p];
const set = (P, edits) => call('set', { play: P.play, edits });
const notes = async (id, kind) => (await db.query('SELECT detail FROM cheat_log WHERE player_id = $1 AND kind = $2', [id, kind])).rows.map(r => r.detail);
try {
	for (const [x, y, z] of cells) await put(x, y, z, 10);
	await put(...FAR, KUBE);

	// 1. prise refusée puis pose du même kube, dans le même envoi
	{
		const P = await player({ [OTHER]: 1 });
		const r = await set(P, [take(...FAR, KUBE), place(X + 1, Y, G + 1, KUBE)]);
		ok(r.refused?.[0]?.[3] === 'portee' && r.refused?.[1]?.[3] === 'inventaire', 'prise refusée (portée), pose refusée (inventaire)', r.refused);
		ok((await notes(P.id, 'inventaire')).length === 0, 'pas de note « inventaire »', await notes(P.id, 'inventaire'));
		ok((await notes(P.id, 'portee')).length === 0, 'pas de note « portée » (de peu)', await notes(P.id, 'portee'));
		// une 2e pose du même kube : une seule prise refusée, elle est notée
		await wait(200);
		const r2 = await set(P, [place(X + 1, Y + 1, G + 1, KUBE)]);
		ok(r2.refused?.[0]?.[3] === 'inventaire', '2e pose : refusée', r2.refused);
		ok((await notes(P.id, 'inventaire')).length === 1, '2e pose : notée', await notes(P.id, 'inventaire'));
	}

	// 2. prise refusée dans un envoi, pose dans l'envoi suivant (le jeu n'avait pas encore reçu le refus)
	{
		const P = await player({ [OTHER]: 1 });
		await set(P, [take(...FAR, KUBE)]);
		await wait(200);
		const r = await set(P, [place(X + 1, Y, G + 1, KUBE)]);
		ok(r.refused?.[0]?.[3] === 'inventaire', 'envoi suivant : pose refusée', r.refused);
		ok((await notes(P.id, 'inventaire')).length === 0, 'envoi suivant : pas notée', await notes(P.id, 'inventaire'));
		// un autre kube que celui de la prise refusée : noté
		await wait(200);
		const r2 = await set(P, [place(X + 1, Y + 1, G + 1, 5)]);
		ok(r2.refused?.[0]?.[3] === 'inventaire', 'autre kube jamais eu : refusé', r2.refused);
		ok((await notes(P.id, 'inventaire')).length === 1, 'autre kube jamais eu : noté', await notes(P.id, 'inventaire'));
	}

	// 3. sans prise refusée : poser un kube qu'on n'a pas reste noté
	{
		const P = await player({ [OTHER]: 1 });
		const r = await set(P, [place(X + 1, Y, G + 1, KUBE)]);
		ok(r.refused?.[0]?.[3] === 'inventaire', 'kube absent du sac : refusé', r.refused);
		ok((await notes(P.id, 'inventaire')).length === 1, 'kube absent du sac : noté', await notes(P.id, 'inventaire'));
	}

	// 4. portée : kubes envoyés de l'ancienne place juste après une correction de position
	{
		const P = await player({ [KUBE]: 5 });
		await wait(1000);
		const q = await call('poll', { play: P.play, pos: [X + 60.5, Y + 0.5, G + 1, 0] });   // 60 kubes en 1 s : corrigé
		ok(!!q.correct, 'saut de 60 kubes : position corrigée', q.correct);
		const r = await set(P, [place(X + 61, Y, G + 1, KUBE, [X + 60.5, Y + 0.5, G + 1])]);
		ok(r.refused?.[0]?.[3] === 'portee', 'kube envoyé de la place refusée : refusé', r.refused);
		ok((await notes(P.id, 'portee')).length === 0, 'juste après la correction : pas de note « portée »', await notes(P.id, 'portee'));
	}
	// 5. même chose sans correction juste avant : noté
	{
		const P = await player({ [KUBE]: 5 });
		const r = await set(P, [place(X + 61, Y, G + 1, KUBE, [X + 60.5, Y + 0.5, G + 1])]);
		ok(r.refused?.[0]?.[3] === 'portee', 'kube annoncé à 60 kubes sans correction : refusé', r.refused);
		ok((await notes(P.id, 'portee')).length === 1, 'sans correction : noté « portée »', await notes(P.id, 'portee'));
	}
} finally {
	for (const c of [...cells, FAR, [X + 1, Y, G + 1], [X + 1, Y + 1, G + 1], [X + 61, Y, G + 1]]) await del(...c);
	for (const id of ids) {
		await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM edit_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
	}
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
