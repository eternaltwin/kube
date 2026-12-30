// Essai : la Longue-vue (boutique) montre plus loin, mais seulement dans le cône visé. Côté serveur : l'objet acheté compte seul, le cône
// et la distance de chaque niveau, pas de radar (rotation et débit bornés), regard invalide, kubes posés au loin (polling).
// Base de TEST (crée un compte). Serveur sans Eternaltwin (inscription par mot de passe).
// usage (Docker) : docker compose exec app node tools/test/longue_vue_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { tileDist, visRadius, SPY, SPY_SLACK, spyHalf, tileInCone, angDiff } from '../../src/js/vision.js';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0, cookie = '';
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const raw = async (a, b = {}) => {
	const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
	for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
	return r;
};
const call = async (a, b) => (await raw(a, b)).json();
const tuiles = async (t, p, z) => {   // { "tx,ty": envoyée } ; z : direction du regard, Longue-vue ouverte
	const b = Buffer.from(await (await raw('tiles', { t: t.flat(), p, vd: 512, ...(z === undefined ? {} : { z }) })).arrayBuffer()), out = {};
	for (let o = 10, i = 0, n = b.readUInt16LE(8); i < n; i++) {
		const k = b.readInt32LE(o) + ',' + b.readInt32LE(o + 4), oui = b[o + 8];
		o += 9; out[k] = !!oui;
		if (oui) { o += 4 + b.readUInt32LE(o); o += 4 + 3 * b.readUInt32LE(o); }
	}
	return out;
};
const ZX = -140, ZY = 84, P = [ZX * 32 + 16.5, ZY * 32 + 16.5], R = visRadius(96), TAU = 2 * Math.PI;
const t0 = [Math.floor(P[0] / 16), Math.floor(P[1] / 16)], loin = [];   // toutes les tuiles au-delà de la vue normale, jusqu'à 20 tuiles
for (let dx = -20; dx <= 20; dx++) for (let dy = -20; dy <= 20; dy++) { const t = [t0[0] + dx, t0[1] + dy]; if (tileDist(...t, ...P) > R) loin.push(t); }
const dir = t => Math.atan2((t[1] + 0.5) * 16 - P[1], (t[0] + 0.5) * 16 - P[0]);
const vers = (a, max = 30) => loin.filter(t => Math.abs(angDiff(dir(t), a)) < max * Math.PI / 180);
const recues = r => Object.entries(r).filter(e => e[1]).map(e => e[0].split(',').map(Number));
let id = null;
try {
	await db.query("UPDATE players SET created_at = created_at - INTERVAL '2 hours'");
	const pseudo = 'Vigie' + Math.random().toString(36).slice(2, 8);
	await call('register', { pseudo, pass: 'motdepasse123' });
	id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
	const { play } = await call('play', { tz: -60 });
	const place = () => db.query(`UPDATE players SET px = $1, py = $2, pz = 1, pos_at = now() AT TIME ZONE 'utc', pos_last = now() AT TIME ZONE 'utc', vis_x = NULL, vis_y = NULL, vis_at = NULL WHERE id = $3`, [...P, id]);
	const niveau = n => db.query('UPDATE players SET items = $1 WHERE id = $2', [JSON.stringify(n ? { spyglass: n } : {}), id]);
	const jetons = n => db.query('UPDATE players SET tokens = $1 WHERE id = $2', [n, id]);
	await place();

	// sans l'objet : rien de plus qu'avant, quoi que le jeu annonce
	ok(!recues(await tuiles(vers(0), P, 0)).length, `sans Longue-vue : aucune tuile au-delà de ${R} kubes`);
	await call('save', { play, state: { items: { spyglass: 3 }, inv: {}, stats: {}, discovered: [] } });
	ok(!recues(await tuiles(vers(0), P, 0)).length, 'objet annoncé par le jeu (save), pas acheté : rien de plus');

	// boutique : dans l'ordre, au prix du serveur
	await jetons(5000);
	ok(!(await call('buy', { id: 'spyglass', level: 2 })).ok, 'achat du niveau 2 sans le 1 : refusé');
	for (const n of [1, 2, 3]) {
		await call('buy', { id: 'spyglass', level: n });
		const p = (await db.query('SELECT items, tokens FROM players WHERE id = $1', [id])).rows[0], it = typeof p.items === 'string' ? JSON.parse(p.items) : p.items;
		ok(it.spyglass === n, `achat du niveau ${n}`, p);
	}

	// chaque niveau : exactement le cône, jusqu'à sa distance
	let a = 0;
	for (const n of [1, 2, 3]) {
		await niveau(n); await place(); await wait(4200);   // (le temps d'un demi-tour et des tuiles permises)
		const F = visRadius(SPY[n].d), h = spyHalf(n) + SPY_SLACK, t = vers(a).filter(q => tileDist(...q, ...P) < F + 20).slice(0, 256), r = await tuiles(t, P, a);   // 256 par demande au plus
		const faux = t.filter(q => r[q.join()] !== (tileDist(...q, ...P) <= F && tileInCone(...q, ...P, a, h)));
		ok(!faux.length && recues(r).length > 5, `niveau ${n} : ${recues(r).length} tuiles, dans le cône de ${Math.round(h * 360 / Math.PI)}° et jusqu'à ${F} kubes`, faux.slice(0, 5));
		a += 2;
	}
	ok(!recues(await tuiles(vers(a - 2), P)).length, 'Longue-vue rangée (pas de regard annoncé) : rien de plus');
	for (const z of ['0', null, 1e999, [0], {}]) ok(!recues(await tuiles(vers(a - 2), P, z)).length, 'regard invalide ' + JSON.stringify(z) + ' : rien de plus');

	// radar : tout l'horizon demandé d'un coup, dans 36 directions
	await place(); await wait(4200);
	const vues = new Set(), d0 = Date.now();
	for (let i = 0; i < 36; i++) { const z = i * TAU / 36; for (const q of recues(await tuiles(vers(z, 12), P, z))) vues.add(q.join()); }
	const s = (Date.now() - d0) / 1000, dispo = loin.filter(q => tileDist(...q, ...P) <= visRadius(256)).length;
	ok(vues.size < dispo * 0.45 && vues.size <= 192 + 80 * (s + 0.5), `radar : ${vues.size} tuiles sur ${dispo} en ${s.toFixed(1)} s`);
	// demi-tour aussitôt : le cône accepté suit à 45° par seconde
	await wait(4200); await place();
	await tuiles([t0], P, 0);
	ok(!recues(await tuiles(vers(Math.PI, 20), P, Math.PI)).length, 'demi-tour instantané : pas encore de tuiles derrière');
	await wait(4500);
	ok(recues(await tuiles(vers(Math.PI, 20), P, Math.PI)).length > 5, 'quatre secondes plus tard : elles arrivent');
	// un joueur qui balaie doucement l'horizon (30° par seconde) reçoit tout ce qu'il vise
	let manque = 0, total = 0; const eu = new Set();
	for (let i = 1; i <= 12; i++) {
		await wait(500); const z = Math.PI + i * Math.PI / 12;
		const t = loin.filter(q => !eu.has(q.join()) && tileDist(...q, ...P) <= visRadius(256) && tileInCone(...q, ...P, z, spyHalf(3)));
		const r = await tuiles(t, P, z); total += t.length;
		for (const q of t) if (r[q.join()]) eu.add(q.join()); else manque++;
	}
	ok(manque === 0, `en tournant de 30° par seconde : ${total} tuiles demandées, aucune refusée`, manque);

	// polling : kubes posés au loin
	const devant = [Math.floor(P[0]) + 220, Math.floor(P[1])], cote = [Math.floor(P[0]), Math.floor(P[1]) + 220];
	const rev = (await call('poll', { rev: 1, play, pos: [...P, 1, 0] })).rev;
	for (const [x, y] of [devant, cote]) await db.query('INSERT INTO edit_log (gx, gy, addr, block, player_id) VALUES ($1, $2, $3, 3, $4)', [x >> 8, y >> 8, (x & 255) | ((y & 255) << 8) | (20 << 16), id]);
	await wait(4200); await place();
	const lus = q => q.edits.map(e => (e[1] * 256 + (e[3] & 255)) + ',' + (e[2] * 256 + ((e[3] >> 8) & 255)));
	const q0 = await call('poll', { rev, play, pos: [...P, 1, 0] }), q1 = await call('poll', { rev, play, pos: [...P, 1, 0], z: 0 });
	ok(!lus(q0).length && !q0.vis[4], 'polling, Longue-vue rangée : rien du lointain', q0.edits);
	ok(lus(q1).join() === devant.join(), 'polling, ouverte : le kube posé à 220 kubes devant, pas celui de côté', q1.edits);
	ok(q1.vis[4]?.[0] === visRadius(256), 'polling : le cône accepté est annoncé au jeu', q1.vis);
	// loin du joueur : le cône part de la position acceptée, pas de celle qu'annonce le jeu
	const L = [P[0] + 3000, P[1]], tl = []; for (let i = 8; i < 14; i++) tl.push([Math.floor(L[0] / 16) + i, t0[1]]);
	ok(!recues(await tuiles(tl, L, 0)).length, 'position annoncée à 3000 kubes de là : rien');
} finally {
	if (id) {
		await db.query('DELETE FROM edit_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
	}
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
