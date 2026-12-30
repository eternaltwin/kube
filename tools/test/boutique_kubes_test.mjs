// Essai : achat et rachat des kubes par la boutique, matrice des prix de l'admin (réglage kube_prices).
// - d'origine : achat aux prix choisis, vente à 10 % arrondie en dessous ; 0 : le kube n'est pas dans cette catégorie
// - achat : prix annoncé, jetons, place dans le sac, achats et ventes en même temps ; rien de créé ni de perdu
// - admin : seulement des nombres entiers, de 0 à 1 000 000 ; plafond de vente par jour
// Base de TEST (change le réglage de la boutique, puis le remet).
// usage (Docker) : docker compose exec app node tools/test/boutique_kubes_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { hashPassword } from '../../server/core/passwords.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const ids = [], hash = await hashPassword('motdepasse123');
const player = async (inv, tokens = 0, admin = 0) => {
	const pseudo = 'Bk' + Math.random().toString(36).slice(2, 9);
	const id = (await db.query('INSERT INTO players (pseudo, pass_hash, inv, tokens, is_admin) VALUES ($1, $2, $3, $4, $5) RETURNING id', [pseudo, hash, JSON.stringify(inv), tokens, admin])).rows[0].id;
	ids.push(id);
	let cookie = '';
	const call = async (a, b = {}) => {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) cookie = c.split(';')[0];
		return r.json();
	};
	await call('login', { pseudo, pass: 'motdepasse123' });
	return { id, call };
};
const row = async p => { const r = (await db.query('SELECT tokens, inv FROM players WHERE id = $1', [p.id])).rows[0]; return { tokens: r.tokens, inv: JSON.parse(r.inv) }; };
const old = (await db.query("SELECT k, v FROM settings WHERE k IN ('kube_prices', 'sell_cap')")).rows;
try {
	const A = await player({}, 0, 1), P = await player({ 3: 8, 67: 2, 64: 5 }, 5000);
	const D = (await A.call('admin_shop')).defaults, set = (prices, cap = 3000) => A.call('admin_shop_set', { prices, cap });
	const buy = (p, id, n, cost) => p.call('kube_buy', { id, n, cost }), sell = (p, id, n, gain) => p.call('sell', { id, n, gain, name: 'x' });

	// ---- prix d'origine
	const is = (k, a, v) => k.every(i => D[i][0] === a && D[i][1] === v);
	ok(is([71], 3500, 350) && is([66, 67, 68, 75], 130, 13) && is([77], 100, 10) && is([78], 25, 2) && is([62, 63, 64, 65, 69, 74, 76], 5, 0) && is([55, 70, 72], 1, 0), 'd\'origine : Téléport 3500 / 350, Ombre 130 / 13, Rubis 5 / 0...', D);
	ok(is([1, 2, 3, 28, 56], 0, 0) && !D[73], 'kubes communs, Béton et Dolmen : ni achat ni vente ; pas de Coffre');
	await set(D);
	let r = await P.call('kube_shop');
	ok(r.buy.length === 17 && r.buy[0].id === 71 && r.sell.length === 7 && r.sell.every(k => k.price > 0), 'achat : 17 kubes, les plus chers d\'abord ; vente : 7', [r.buy.length, r.sell.length]);
	ok(!r.sell.some(k => k.id === 64) && !!(await sell(P, 64, 1, 0)).error, 'Rubis : s\'achète, ne se vend pas');
	ok(!!(await buy(P, 3, 1, 0)).error && !!(await buy(P, 73, 1, 0)).error, 'Terre Brune, Coffre : pas en vente');

	// ---- achat
	r = await buy(P, 67, 3, 390);
	let s = await row(P);
	ok(r.ok && r.tokens === 4610 && s.tokens === 4610 && s.inv[67] === 5, '3 Ombres pour 390 jetons', [r.error, s]);
	ok((await db.query('SELECT label, n FROM wallet_history WHERE player_id = $1', [P.id])).rows.some(l => l.label === 'Kube : 3 × Ombre' && l.n === -390), 'écrit dans l\'historique des jetons');
	for (const [what, a] of [['autre prix annoncé', [67, 1, 129]], ['sans prix', [67, 1]], ['0 kube', [67, 0, 0]], ['nombre négatif', [67, -1, -130]], ['nombre à virgule', [67, 1.5, 195]], ['texte', [67, '1', 130]], ['sac de 10 plein', [67, 6, 780]], ['trop cher', [71, 2, 7000]]])
		ok(!!(await buy(P, ...a)).error, 'refusé : ' + what);
	ok(JSON.stringify(await row(P)) === JSON.stringify(s), 'rien n\'a changé après ces refus');
	ok(!!(await buy(A, 67, 1, 130)).error, 'admin (inventaire illimité) : n\'achète pas');
	ok((await sell(P, 67, 2, 26)).gain === 26, '2 Ombres vendues : 26 jetons');

	// ---- en même temps : jamais plus que le sac ni que les jetons
	const Q = await player({ 63: 7 }, 12);
	let l = await Promise.all(Array.from({ length: 6 }, () => buy(Q, 63, 1, 5)));
	s = await row(Q);
	ok(l.filter(x => x.ok).length === 2 && s.tokens === 2 && s.inv[63] === 9, '6 achats en même temps avec 12 jetons : 2 passent', s);
	const M = await player({ 68: 9 }, 1000);
	l = await Promise.all([buy(M, 68, 1, 130), sell(M, 68, 3, 39), buy(M, 68, 1, 130), sell(M, 68, 1, 13), buy(M, 68, 4, 520)]);
	s = await row(M);
	const j = -130 * (!!l[0].ok + !!l[2].ok + 4 * !!l[4].ok) + 13 * (3 * !!l[1].ok + !!l[3].ok), q = !!l[0].ok + !!l[2].ok + 4 * !!l[4].ok - 3 * !!l[1].ok - !!l[3].ok;
	ok(s.inv[68] === 9 + q && s.inv[68] <= 10 && s.tokens === 1000 + j, 'achats et ventes en même temps : comptes justes', [l.map(x => x.ok || x.error), s]);

	// ---- matrice de l'admin
	ok((await set({ 3: [2, 1], 71: [0, 0], 67: [130, 0] })).ok, 'matrice : Terre Brune en vente, Téléport retiré');
	r = await P.call('kube_shop');
	ok(r.buy.some(k => k.id === 3 && k.price === 2 && k.room === 2) && r.sell.some(k => k.id === 3 && k.sellable === 8), 'Terre Brune : achat et vente');
	ok(!r.buy.some(k => k.id === 71) && !r.sell.some(k => k.id === 71 || k.id === 67) && r.buy.some(k => k.id === 67), 'à 0 : absent de la catégorie, pas de l\'autre');
	ok((await buy(P, 3, 2, 4)).ok && (await sell(P, 3, 10, 10)).ok && !!(await buy(P, 71, 1, 0)).error, 'le serveur suit la matrice');
	for (const [what, v] of [['prix à virgule', [1.5, 0]], ['négatif', [-1, 0]], ['texte', ['5', 0]], ['une seule colonne', [5]], ['plus de 1 000 000', [1000001, 0]]]) ok(!!(await set({ 3: v })).error, 'admin, refusé : ' + what);
	ok(!!(await P.call('admin_shop_set', { prices: D, cap: 0 })).error, 'joueur : matrice non modifiable');
	// plafond du jour ; un kube qui vaut plus que le plafond se vend seul, un jour sans autre vente
	await set({ 71: [3500, 350] }, 300);
	const T = await player({ 71: 3, 66: 2 });
	l = await Promise.all([1, 2, 3].map(() => sell(T, 71, 1, 350)));
	ok(l.filter(x => x.ok).length === 1 && !!(await sell(T, 66, 1, 13)).error, 'plafond de 300 : un seul Téléport à 350, et rien d\'autre ce jour-là');
} finally {
	await db.query("DELETE FROM settings WHERE k IN ('kube_prices', 'sell_cap')");
	for (const o of old) await db.query('INSERT INTO settings (k, v) VALUES ($1, $2)', [o.k, o.v]);
	for (const id of ids) for (const t of ['wallet_history', 'admin_log', 'players']) await db.query(`DELETE FROM ${t} WHERE ${t === 'players' ? 'id' : t === 'admin_log' ? 'admin_id' : 'player_id'} = $1`, [id]).catch(() => { });
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
