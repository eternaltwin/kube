// Essai : kubes posés en l'air pendant un saut de Ressort (2026-12-18, « actions refusées sur les ressorts ») et Ressorts
// enchaînés (posés en l'air au-dessus du précédent, puis repris) sans fausse alerte « vol » ; mais flotter sans Ressort reste
// refusé, et poser plusieurs fois le même Ressort ne fait pas monter plus haut qu'un seul saut.
// Base de TEST (crée des comptes à mot de passe et des kubes loin de tout, puis les efface).
// usage : KUBE_DB_URL=... node tools/test/ressort_actions_test.mjs [http://localhost:8080/kube/]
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
const JUMP = 72, KUBE = 3;
const X = 301 * 32 + 10, Y = 300 * 32 + 10, G = 2;   // loin de tout : un sol (G) ; un pilier (X + 3) pour coller les kubes posés en l'air
const cells = [];
for (let dx = -1; dx <= 3; dx++) for (let dy = -1; dy <= 1; dy++) cells.push([X + dx, Y + dy, G]);
for (let z = G + 1; z <= 31; z++) cells.push([X + 3, Y, z]);
const ids = [];
const player = async () => {
	cookie = '';
	const pseudo = 'ResA' + Math.random().toString(36).slice(2, 7);
	const id = (await db.query(`INSERT INTO players (pseudo, pass_hash, inv) VALUES ($1, $2, $3) RETURNING id`,
		[pseudo, await hashPassword('motdepasse123'), JSON.stringify({ [JUMP]: 10, [KUBE]: 10 })])).rows[0].id;
	ids.push(id);
	await call('login', { pseudo, pass: 'motdepasse123' });
	const play = (await call('play', { tz: -60 })).play;
	// debout sur le sol, position acceptée
	await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', ac_air = 0, ac_swim = 0 WHERE id = $4`, [X + 0.5, Y + 0.5, G + 1, id]);
	await call('poll', { play, pos: [X + 0.5, Y + 0.5, G + 1, 0] });
	return { id, play };
};
// un kube posé (b) ou pris (0) en (x, y, z), le joueur annonçant être en p
const edit = (P, x, y, z, b, p) => call('set', { play: P.play, edits: [[x, y, z, b, 0, 0, ...p]] });
const why = r => r.refused?.[0]?.[3] ?? null;
const notes = async (id, kind) => (await db.query('SELECT detail FROM cheat_log WHERE player_id = $1 AND kind = $2', [id, kind])).rows.map(r => r.detail);
try {
	for (const [x, y, z] of cells) await put(x, y, z, 10);

	// 1. en plein saut au-dessus d'un Ressort : poser un kube contre le pilier
	{
		const P = await player();
		ok(!why(await edit(P, X + 1, Y, G + 1, JUMP, [X + 0.5, Y + 0.5, G + 1])), 'Ressort posé au sol');
		await wait(300);
		const r = await edit(P, X + 2, Y, G + 8, KUBE, [X + 1.5, Y + 0.5, G + 9.4]);
		ok(!why(r), "kube posé en l'air, 8 kubes au-dessus du Ressort : accepté", r.refused);
		// sans Ressort dessous : flotter reste refusé (le pilier n'est pas un appui)
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(X + 1, Y, G + 1));
		await db.query('DELETE FROM edit_log WHERE player_id = $1', [P.id]);
		const r2 = await edit(P, X + 2, Y, G + 6, KUBE, [X + 1.5, Y + 0.5, G + 7.4]);
		ok(why(r2) === 'portee', "même chose sans Ressort : refusé (portée)", r2.refused);
		// (le kube posé contre le pilier est retiré : il servirait d'appui aux essais suivants)
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(X + 2, Y, G + 8));
	}

	// 2. Ressorts enchaînés : le 2e posé en l'air au-dessus du 1er, le 3e au-dessus du 2e, tous repris ensuite
	{
		const P = await player();
		ok(!why(await edit(P, X + 1, Y, G + 1, JUMP, [X + 0.5, Y + 0.5, G + 1])), '1er Ressort posé au sol');
		await wait(300);
		const r2 = await edit(P, X + 2, Y - 1, G + 8, JUMP, [X + 1.5, Y + 0.5, G + 9.4]);
		ok(!why(r2), "2e Ressort posé en l'air", r2.refused);
		await wait(300);
		const r3 = await edit(P, X + 2, Y + 1, G + 16, JUMP, [X + 2.5, Y + 0.5, G + 17.4]);
		ok(!why(r3), "3e Ressort posé en l'air, au-dessus du 2e", r3.refused);
		// repris (comme le ferait le joueur en redescendant) : ils ne sont plus dans le monde, seulement dans l'historique
		for (const [x, y, z] of [[X + 1, Y, G + 1], [X + 2, Y - 1, G + 8], [X + 2, Y + 1, G + 16]]) await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z));
		await wait(1500);
		// (arrivée loin du pilier : sinon il passe pour un « ascenseur », onColumn)
		const q = await call('poll', { play: P.play, pos: [X + 1.5, Y + 0.5, G + 25, 0] });
		ok(!q.correct, 'arrivé 24 kubes plus haut par 3 Ressorts : pas corrigé', q.correct);
		ok((await notes(P.id, 'vol')).length === 0, 'pas de « vol »', await notes(P.id, 'vol'));
	}

	// 3. tricheur : le même Ressort posé et repris trois fois au sol, puis 24 kubes plus haut d'un coup
	{
		const P = await player();
		for (let i = 0; i < 3; i++) {
			ok(!why(await edit(P, X + 1, Y, G + 1, JUMP, [X + 0.5, Y + 0.5, G + 1])), `Ressort posé (${i + 1})`);
			await wait(200);
			ok(!why(await edit(P, X + 1, Y, G + 1, 0, [X + 0.5, Y + 0.5, G + 1])), `Ressort repris (${i + 1})`);
			await wait(200);
		}
		await wait(1000);
		const q = await call('poll', { play: P.play, pos: [X + 1.5, Y + 0.5, G + 25, 0] });
		ok(!!q.correct, 'le même Ressort posé 3 fois, 24 kubes plus haut : corrigé', q.correct);
		ok((await notes(P.id, 'vol')).length === 1, '« vol » noté', await notes(P.id, 'vol'));
	}
} finally {
	for (const [x, y, z] of [...cells, [X + 1, Y, G + 1], [X + 2, Y, G + 8], [X + 2, Y, G + 6], [X + 2, Y - 1, G + 8], [X + 2, Y + 1, G + 16]])
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z));
	for (const id of ids) {
		await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM edit_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
	}
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
