// Essai : les zones dévoilées par un Dolmen se voient plus loin (réglage dolmen_view), les autres jamais. Le serveur ne croit que sa
// propre liste : tuiles lointaines, kubes posés du polling, réglage coupé, liste envoyée par le jeu ignorée.
// Base de TEST (crée un compte, change le réglage puis le remet). Serveur sans Eternaltwin (inscription par mot de passe).
// usage (Docker) : docker compose exec app node tools/test/vue_dolmens_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { tileDist, visRadius, VIS_PAD } from '../../src/js/vision.js';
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
const tuiles = async (t, p) => {   // { "tx,ty": envoyée }
	const b = Buffer.from(await (await raw('tiles', { t: t.flat(), p, d: 512, vd: 512 })).arrayBuffer()), out = {};
	for (let o = 10, i = 0, n = b.readUInt16LE(8); i < n; i++) {
		const k = b.readInt32LE(o) + ',' + b.readInt32LE(o + 4), oui = b[o + 8];
		o += 9; out[k] = !!oui;
		if (oui) { o += 4 + b.readUInt32LE(o); o += 4 + 3 * b.readUInt32LE(o); }
	}
	return out;
};
// joueur au milieu de la zone [-100][84] ; dévoilées : cette zone et tout l'est, jusqu'à 12 zones, une ligne de zones sur deux au nord
const ZX = -100, ZY = 84, P = [ZX * 32 + 16.5, ZY * 32 + 16.5], VUE = 160, liste = [];
for (let dx = 0; dx <= 12; dx++) for (let dy = -2; dy <= 2; dy++) liste.push(`${ZX + dx},${ZY + dy}`);
const devoilee = (tx, ty) => liste.includes(`${tx >> 1},${ty >> 1}`);
const avant = (await db.query("SELECT * FROM settings WHERE k = 'game'").catch(async () => ({ rows: null }))).rows;
const regle = async v => {   // comme l'admin : dans le réglage « game » ; le serveur le garde une minute au plus en mémoire
	const base = avant?.[0] ? (typeof avant[0].v === 'string' ? JSON.parse(avant[0].v) : avant[0].v) : {};
	await db.query("INSERT INTO settings (k, v) VALUES ('game', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [JSON.stringify({ ...base, viewdist: 96, dolmen_view: v })]);
	for (let i = 0; i < 140 && (await call('defaults')).dolmenView !== v; i++) await wait(500);
};
const kube = async (x, y) => {   // un kube posé par personne d'autre que l'essai, dans l'historique (comme « set »)
	await db.query('INSERT INTO edit_log (gx, gy, addr, block, player_id) VALUES ($1, $2, $3, 3, $4)', [x >> 8, y >> 8, (x & 255) | ((y & 255) << 8) | (20 << 16), id]);
};
let id = null;
try {
	await db.query("UPDATE players SET created_at = created_at - INTERVAL '2 hours'");
	const pseudo = 'Dolm' + Math.random().toString(36).slice(2, 8);
	await call('register', { pseudo, pass: 'motdepasse123' });
	id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
	const { play } = await call('play', { tz: -60 });
	const place = () => db.query(`UPDATE players SET px = $1, py = $2, pz = 1, pos_at = now() AT TIME ZONE 'utc', pos_last = now() AT TIME ZONE 'utc', vis_x = NULL, vis_y = NULL, vis_at = NULL, discovered = $4 WHERE id = $3`,
		[...P, id, JSON.stringify(liste)]);
	const R = visRadius(96), F = VUE + VIS_PAD, t0 = [Math.floor(P[0] / 16), Math.floor(P[1] / 16)], toutes = [];
	for (let dx = -14; dx <= 14; dx++) for (let dy = -4; dy <= 4; dy++) toutes.push([t0[0] + dx, t0[1] + dy]);
	const controle = async (nom, vue) => {
		await place();
		const r = { ...await tuiles(toutes.slice(0, 200), P), ...await tuiles(toutes.slice(200), P) };
		const faux = toutes.filter(([tx, ty]) => { const d = tileDist(tx, ty, ...P); return r[tx + ',' + ty] !== (d <= R || (d <= vue && devoilee(tx, ty))); });
		const loin = toutes.filter(([tx, ty]) => r[tx + ',' + ty] && tileDist(tx, ty, ...P) > R).length;
		ok(!faux.length && (vue > R ? loin > 0 : loin === 0), `${nom} (${loin} tuiles lointaines envoyées)`, faux.slice(0, 5));
	};
	await regle(VUE);
	await controle(`réglage à ${VUE} : au-delà de ${R} kubes, seulement les zones dévoilées, jusqu'à ${F}`, F);
	// polling : un kube posé au loin dans une zone dévoilée arrive, pas ceux des autres zones
	await place();
	const rev = (await call('poll', { rev: 1, play, pos: [...P, 1, 0] })).rev;
	const est = [Math.floor(P[0]) + 140, Math.floor(P[1])], ouest = [Math.floor(P[0]) - 140, Math.floor(P[1])], trop = [Math.floor(P[0]) + 200, Math.floor(P[1])];
	for (const c of [est, ouest, trop]) await kube(...c);
	const q = await call('poll', { rev, play, vd: 512, pos: [...P, 1, 0] });
	const recus = q.edits.map(e => (e[1] * 256 + (e[3] & 255)) + ',' + (e[2] * 256 + ((e[3] >> 8) & 255)));
	ok(recus.includes(est.join()), 'polling : kube posé à 140 kubes, zone dévoilée : reçu', recus);
	ok(!recus.includes(ouest.join()) && !recus.includes(trop.join()), 'polling : à 140 kubes dans une zone pas dévoilée, ou à 200 : pas reçus', recus);
	ok(q.vis?.[2] === R && q.vis?.[3] === F, `polling : rayons annoncés ${R} et ${F}`, q.vis);
	// une liste envoyée par le jeu ne compte pas
	await call('save', { play, state: { discovered: ['-105,84', '-104,84'], inv: {}, stats: {}, items: {} } });
	const l = (await db.query('SELECT discovered FROM players WHERE id = $1', [id])).rows[0].discovered;
	ok(!String(l).includes('-105,84'), 'liste de zones envoyée par le jeu : ignorée', l);
	await regle(0);
	await controle('réglage à 0 : comme partout ailleurs', 0);
} finally {
	if (avant?.[0]) await db.query("UPDATE settings SET v = $1 WHERE k = 'game'", [avant[0].v]);
	else if (avant) await db.query("DELETE FROM settings WHERE k = 'game'");
	if (id) {
		await db.query('DELETE FROM edit_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
		await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
	}
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
