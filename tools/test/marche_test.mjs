// Essai : Marché aux kubes (server/controllers/marche.mjs), concurrence comprise.
// Première partie avec le réglage market_lock coché (kubes en vente gardés dans le sac, verrouillés) :
// - mise en vente : prix entier, 1 jeton au moins, plancher (réglé à 1 jeton les 8), pas de maximum, jamais plus que l'inventaire libre
// - kubes verrouillés : ni posés (refus « verrou », pas noté en triche), ni remis dans le monde par U, ni vendus à la boutique, et une
//   sauvegarde ne les libère pas ; l'annulation les libère
// - boutique : rachat par lots parmi les seuls kubes libres
// - achats en même temps : un seul acheteur ; le même acheteur qui dépense deux fois ; achats croisés ; pose et achat ; annulation et
//   achat ; mise en vente double. À la fin, ni kube ni jeton créé ou perdu
// - sac plein, jetons manquants, sa propre offre, visiteur, admin, marché fermé, banni, compte supprimé, inventaire baissé par un admin
// - jeu ouvert prévenu par le temps réel ; historique public, filtres, 90 jours, ménage ; rien dans les ventes à la boutique
// Seconde partie, kubes hors du sac (réglage d'origine) et changements de réglage :
// - vente, achat, récupération (une, toutes), sac plein ; coché : offres gardées verrouillées, vente refusée ; décoché : kubes retirés
//   des sacs, offres verrouillées rouvertes ; vendeur banni puis débanni, devenu admin, conversion interrompue ; 250 offres, par pages
// - ventes, achats, poses, récupérations et changements de réglage en même temps : le total des kubes et des jetons ne bouge pas
// - kubes interdits au Marché : le Dolmen d'origine, au choix de l'admin (market_ban)
// Base de TEST, serveur local (KUBE_DEV_LOGIN=1) : crée des joueurs et des kubes loin de tout, puis les efface.
// usage (Docker) : docker compose exec app node tools/test/marche_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { WebSocket } from 'ws';
import { hashPassword } from '../../server/core/passwords.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const hash = await hashPassword('motdepasse123'), ids = [];
const caller = () => {
	const jar = {};
	return async (a, b = {}) => {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: Object.entries(jar).map(c => c.join('=')).join('; ') }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
		return r.json();
	};
};
const player = async (inv, tokens = 1000, col = {}) => {
	const pseudo = 'Mk' + Math.random().toString(36).slice(2, 9);
	const c = { pseudo, pass_hash: hash, inv: JSON.stringify(inv), tokens, items: '{"bag":2,"camera":0}', ...col }, k = Object.keys(c);   // sac de 30
	const id = (await db.query(`INSERT INTO players (${k.join(', ')}) VALUES (${k.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, Object.values(c))).rows[0].id;
	ids.push(id);
	const call = caller();
	await call('login', { pseudo, pass: 'motdepasse123' });
	return { id, pseudo, call };
};
const row = async p => { const r = (await db.query('SELECT tokens, inv FROM players WHERE id = $1', [p.id])).rows[0]; return { tokens: r.tokens, inv: JSON.parse(r.inv) }; };
const reset = (p, inv, tokens) => db.query('UPDATE players SET inv = $1, tokens = COALESCE($2, tokens) WHERE id = $3', [JSON.stringify(inv), tokens ?? null, p.id]);
const lockedDb = async (p, k) => +(await db.query('SELECT COALESCE(SUM(qty), 0) n FROM market_offers WHERE player_id = $1 AND kube = $2', [p.id, k])).rows[0].n;
const sell = async (p, kube, qty, price) => { const r = await p.call('market_sell', { kube, qty, price }); return r.ok ? { kube, qty, price, id: r.id } : r; };
const buy = (p, o) => p.call('market_buy', o);
const good = l => l.filter(r => r.ok).length;
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const put = (x, y, z, b) => db.query(`INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, $4) ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block`, [...addr(x, y, z), b]);
const X = 320 * 32 + 10, Y = 320 * 32 + 10, G = 20, POS = [X + 0.5, Y + 0.5, G + 1];
const CELLS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([a, b]) => [X + a, Y + b, G + 1]);
const oldCfg = (await db.query("SELECT v FROM settings WHERE k = 'game'")).rows[0]?.v, oldShop = (await db.query("SELECT v FROM settings WHERE k = 'kube_prices'")).rows[0]?.v,
	oldCap = (await db.query("SELECT v FROM settings WHERE k = 'sell_cap'")).rows[0]?.v;
let ws, undoCfg = null;
try {
	const S = await player({ 10: 20, 66: 5 }), A = await player({}), B = await player({}), C = await player({}), D = await player({}), adm = await player({}, 0, { is_admin: 1 });

	const g0 = await adm.call('admin_game'), base = { ...g0.cfg, market_on: true };
	undoCfg = () => adm.call('admin_game_set', { cfg: g0.cfg });   // par le serveur : il garde les réglages en mémoire
	ok(g0.defaults.market_lock === false && g0.defaults.market_floor === undefined, 'réglages d\'origine : kubes hors du sac, prix libres');
	ok((await adm.call('admin_game_set', { cfg: { ...base, market_lock: true } })).ok, 'réglage : verrou dans le sac');

	// ---- mise en vente
	for (const [d, what] of [[{ kube: 10, qty: 1, price: 0 }, 'prix 0'], [{ kube: 10, qty: 8, price: 1.5 }, 'prix à virgule'], [{ kube: 10, qty: 1, price: -5 }, 'prix négatif'],
		[{ kube: 10, qty: 21, price: 50 }, 'plus que l\'inventaire'], [{ kube: 10, qty: -3, price: 5 }, 'nombre négatif'], [{ kube: 999, qty: 1, price: 5 }, 'kube inconnu'], [{ kube: 10, qty: '8', price: 5 }, 'nombre en texte']])
		ok(!!(await S.call('market_sell', d)).error, 'refusé : ' + what);
	const o1 = await sell(S, 10, 8, 1), o2 = await sell(S, 66, 1, 900000000);
	ok(o1.id && o2.id, '8 kubes pour 1 jeton, et un kube à 900 millions (pas de maximum) : acceptés');
	ok((await S.call('market_sell', { kube: 10, qty: 13, price: 50 })).error, '12 kubes libres : 13 refusés');
	const two = await Promise.all(Array.from({ length: 5 }, () => S.call('market_sell', { kube: 10, qty: 12, price: 12 })));
	ok(good(two) === 1 && await lockedDb(S, 10) === 20 && (await row(S)).inv[10] === 20, '5 mises en vente en même temps des 12 mêmes kubes : une seule ; les kubes restent dans l\'inventaire', good(two));
	const pub = await caller()('market', { kube: 10 });
	ok(pub.list.some(o => o.id === o1.id && o.seller === S.pseudo) && pub.prices[10].low <= 0.125, 'offres visibles sans compte');

	// ---- kubes verrouillés pendant la partie
	await put(X, Y, G, 3);
	for (const [x, y] of CELLS) { await put(x, y, G, 3); await put(x, y, G + 1, 0); }
	const start = async p => {
		const r = await p.call('play', { tz: -60 });
		await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc' WHERE id = $4`, [...POS, p.id]);
		return r;
	};
	const P = await start(S), play = P.play;
	const set = (p, tok, i, b, old) => p.call('set', { play: tok, edits: [[...CELLS[i], b, old, 0, ...POS]] });
	let r = await set(S, play, 0, 10, 0);
	ok(r.refused?.[0]?.[3] === 'verrou' && r.inv[10] === 20 && r.locked[10] === 20, 'pose d\'un kube verrouillé : refusée (« verrou »)', r.refused);
	ok(P.state === null || P.state.locked?.[10] === 20, 'ouverture du jeu : kubes verrouillés envoyés');
	r = await S.call('save', { play, state: { version: 2, inv: { 10: 200 }, locked: {} } });
	ok(r.ok && r.inv[10] === 20 && r.locked[10] === 20, 'une sauvegarde trafiquée ne libère rien', r.error);
	ok((await S.call('me')).state.locked[10] === 20, 'compte relu : kubes verrouillés envoyés');
	ok(+(await db.query("SELECT COUNT(*) n FROM cheat_log WHERE player_id = $1", [S.id])).rows[0].n === 0, 'aucune note de triche');
	// kube pris (21 : un libre), mis en vente aussitôt, puis U
	await put(...CELLS[1], 10);
	r = await set(S, play, 1, 0, 10);
	ok(r.inv?.[10] === 21, 'kube pris : 21', r.error ?? r.refused);
	const o3 = await sell(S, 10, 1, 1);
	r = await set(S, play, 1, 10, 0);
	ok(r.refused?.[0]?.[3] === 'verrou' && r.inv[10] === 21, 'annuler (U) la prise d\'un kube mis en vente depuis : refusé', r.error ?? r.refused);
	// boutique
	await adm.call('admin_shop_set', { prices: { 10: [0, 1] }, cap: 3000 });
	r = await S.call('kube_shop');
	ok(r.sell.find(k => k.id === 10).sellable === 0 && !!(await S.call('sell', { id: 10, n: 1, name: 'x' })).error, 'boutique : kubes verrouillés pas rachetés');
	r = await S.call('market_cancel', { id: o3.id });
	ok(r.ok && r.locked[10] === 20, 'offre annulée : kube libéré');
	r = await set(S, play, 2, 10, 0);
	ok(!r.refused?.length && r.inv[10] === 20, 'le kube libéré se pose', r.refused);
	// rachat de kubes en partie verrouillés : 50 kubes dont 8 en vente -> 42 vendables
	const L = await player({ 11: 50 }, 0);
	await adm.call('admin_shop_set', { prices: { 11: [0, 1] }, cap: 3000 });
	const l1 = await sell(L, 11, 8, 1), shopSell = n => L.call('sell', { id: 11, n, gain: n, name: 'x' });
	r = (await L.call('kube_shop')).sell.find(k => k.id === 11);
	ok(r.have === 50 && r.locked === 8 && r.sellable === 42, 'boutique : 50 kubes dont 8 en vente, 42 vendables', r);
	ok(/Marché/.test((await shopSell(45)).error || ''), 'boutique : pas les kubes verrouillés');
	// en même temps : 42 kubes libres, trois fois 15 à la boutique et 30 kubes au Marché
	const mix = await Promise.all([shopSell(15), L.call('market_sell', { kube: 11, qty: 30, price: 5 }), shopSell(15), shopSell(15)]);
	const lr = await row(L), shopN = [mix[0], mix[2], mix[3]].filter(x => x.ok).length, lk = await lockedDb(L, 11);
	ok(lr.inv[11] === 50 - 15 * shopN && lr.tokens === 15 * shopN && lk === (mix[1].ok ? 38 : 8) && lr.inv[11] >= lk, 'ventes à la boutique et mise en vente en même temps : jamais plus de kubes en vente que dans le sac', { boutique: shopN, marche: !!mix[1].ok, sac: lr.inv[11], verrou: lk });
	await db.query('UPDATE players SET inv = $1 WHERE id = $2', [JSON.stringify({ 11: 20 }), L.id]);
	await db.query('DELETE FROM market_offers WHERE player_id = $1 AND id <> $2', [L.id, l1.id]);
	ok((await L.call('kube_shop')).sell.find(k => k.id === 11).sellable === 12 && !!(await shopSell(15)).error, '20 kubes dont 8 en vente : en vendre 15 est refusé');
	ok((await L.call('market_cancel', { id: l1.id })).ok && (await shopSell(15)).ok && (await row(L)).inv[11] === 5, 'offre annulée : ils se vendent');
	ok(!!(await A.call('market_cancel', { id: o1.id })).error, 'annuler l\'offre d\'un autre : refusé');

	// ---- achats
	ok(!!(await buy(S, o1)).error, 'sa propre offre : refusée');
	ok(!!(await buy(A, { ...o1, price: 5 })).error, 'autre prix que celui affiché : refusé');
	ok(!!(await buy(A, o2)).error, 'pas assez de jetons : refusé');
	await reset(A, { 10: 25 });
	ok(/place/.test((await buy(A, o1)).error || ''), 'sac plein (25 + 8 > 30) : refusé');
	ok(await lockedDb(S, 10) === 20, 'achats refusés : l\'offre est toujours là');
	await reset(A, {});
	// temps réel : le jeu ouvert du vendeur
	const got = [];
	const url = SITE.replace(/^http/, 'ws') + 'ws';
	ws = new WebSocket(url, { headers: { Origin: new URL(SITE).origin } });
	ws.on('message', m => { const d = JSON.parse(m); if (d.t === 'inv') got.push(d); });
	ws.on('error', e => console.log('ws', e.message));
	await new Promise(f => { ws.on('open', f); setTimeout(f, 3000); });
	ws.send(JSON.stringify({ t: 'hello', token: P.rt }));
	await new Promise(f => setTimeout(f, 500));
	const s0 = await row(S), all = [A, B, C, D], race = await Promise.all(all.map(p => buy(p, o1)));
	const after = [await row(A), await row(B), await row(C), await row(D)], s1 = await row(S);
	ok(good(race) === 1 && s1.tokens === s0.tokens + 1 && s1.inv[10] === 12 && after.reduce((n, a) => n + (a.inv[10] || 0), 0) === 8 && after.reduce((n, a) => n + a.tokens, 0) === 3999, '4 acheteurs en même temps : un seul', race.map(x => x.error || 'ok'));
	await new Promise(f => setTimeout(f, 300));
	ok(got.length === 1 && got[0].inv[10] === 12 && got[0].locked[10] === 12, 'temps réel : le jeu ouvert du vendeur reçoit son inventaire', got);

	// le même acheteur achète deux offres avec les jetons d'une seule
	await reset(S, { 10: 20 }); await db.query('DELETE FROM market_offers WHERE player_id = $1', [S.id]);
	const p1 = await sell(S, 10, 1, 70), p2 = await sell(S, 10, 1, 70);
	await reset(A, {}, 100);
	const dbl = await Promise.all([buy(A, p1), buy(A, p2)]);
	ok(good(dbl) === 1 && (await row(A)).tokens === 30, 'deux achats de 70 jetons avec 100 : un seul', (await row(A)).tokens);
	// place du sac : 2 x 20 kubes dans un sac de 30
	const V = await player({ 12: 20 }), W = await player({ 12: 20 });
	const v1 = await sell(V, 12, 20, 5), w1 = await sell(W, 12, 20, 5);
	await reset(B, {}, 1000);
	const bagRace = await Promise.all([buy(B, v1), buy(B, w1)]);
	ok(good(bagRace) === 1 && (await row(B)).inv[12] === 20, 'deux achats de 20 kubes en même temps, sac de 30 : un seul');

	// ---- beaucoup de tout en même temps : achats croisés, poses, annulations. Le total des kubes (sacs + posés) et des jetons ne bouge pas
	const E = await player({ 20: 15 }), F = await player({ 20: 15 });
	const pe = (await start(E)).play, pf = (await start(F)).play;
	await db.query('DELETE FROM market_offers WHERE player_id = ANY($1)', [[E.id, F.id]]);
	let placed = 0, sold = 0, cancelled = 0, bad = [];
	const t0 = Date.now();
	for (let turn = 0; turn < 12; turn++) {
		for (const c of CELLS) await put(...c, 0);
		await reset(E, { 20: 15 }, 1000); await reset(F, { 20: 15 }, 1000);
		const a = await sell(E, 20, 12, 9), b = await sell(F, 20, 12, 7);
		const res = await Promise.all([buy(F, a), buy(E, b), buy(F, a), ...[0, 1, 2, 3].map(i => set(E, pe, i, 20, 0)), ...[4, 5, 6, 7].map(i => set(F, pf, i, 20, 0)),
			E.call('market_cancel', { id: a.id }), F.call('market_cancel', { id: b.id })]);
		if (res.some(x => /Erreur|occupé/.test(x.error || ''))) bad.push(res.map(x => x.error));
		const e = await row(E), f = await row(F), pl = res.slice(3, 11).filter(x => x.ok && !x.refused.length).length;
		const buys = res.slice(0, 3).filter(x => x.ok);
		placed += pl; sold += buys.length; cancelled += good(res.slice(11));
		if ((e.inv[20] || 0) + (f.inv[20] || 0) + pl !== 30 || e.tokens + f.tokens !== 2000) bad.push({ e, f, pl });
		if (await lockedDb(E, 20) > (e.inv[20] || 0) || await lockedDb(F, 20) > (f.inv[20] || 0)) bad.push('verrou > inventaire');
		await db.query('DELETE FROM market_offers WHERE player_id = ANY($1)', [[E.id, F.id]]);
		await db.query("UPDATE players SET energy_used = 0 WHERE id = ANY($1)", [[E.id, F.id]]);
	}
	ok(!bad.length && sold > 0 && placed > 0, `12 tours d'achats croisés, de poses et d'annulations en même temps : rien créé ni perdu`, { vendus: sold, poses: placed, annules: cancelled, ms: Date.now() - t0, ...(bad.length ? { bad } : {}) });

	// ---- qui ne peut pas
	await reset(E, { 20: 15 }); await reset(A, {}, 1000);
	await sell(E, 20, 1, 1);
	const off = (await E.call('market_mine')).offers[0], g = caller();
	await g('guest');
	const gid = (await g('me')).player?.id;
	if (gid) ids.push(gid);
	ok(!!off && !!gid && !!(await g('market_buy', { ...off })).error && !!(await g('market_mine')).error, 'visiteur : ni achat ni vente');
	ok(!!(await adm.call('market_buy', off)).error && !!(await adm.call('market_sell', { kube: 10, qty: 1, price: 1 })).error, 'admin : ni achat ni vente');
	const cfg = (await adm.call('admin_game')).cfg;
	await adm.call('admin_game_set', { cfg: { ...cfg, market_on: false } });
	ok(!!(await buy(A, off)).error && !!(await E.call('market_sell', { kube: 20, qty: 1, price: 1 })).error && (await A.call('market')).on === false, 'marché fermé : ni achat ni mise en vente');
	ok((await E.call('market_cancel', { id: off.id })).ok && (await caller()('market_history')).total > 0, 'marché fermé : annulation et historique restent');
	await adm.call('admin_game_set', { cfg: { ...cfg, market_on: true } });
	await reset(E, { 20: 15 });
	ok((await E.call('market_sell', { kube: 20, qty: 4, price: 1 })).ok, '4 kubes pour 1 jeton : acceptés');
	await sell(E, 20, 8, 8);

	// ---- admin et comptes
	await adm.call('admin_act', { id: E.id, do: 'inv', kube: 20, n: 6 });
	ok(await lockedDb(E, 20) === 4 && (await row(E)).inv[20] === 6, 'inventaire baissé à 6 par un admin : l\'offre de 8 tombe, celle de 4 reste');
	const e4 = (await E.call('market_mine')).offers[0];
	await adm.call('admin_act', { id: E.id, do: 'ban', on: 1 });
	ok(!!(await buy(A, e4)).error && !(await A.call('market', { kube: 20 })).list.some(o => o.sellerId === E.id), 'joueur banni : ses offres ne se voient ni ne s\'achètent plus');
	await adm.call('admin_act', { id: E.id, do: 'ban', on: 0 });
	await E.call('login', { pseudo: E.pseudo, pass: 'motdepasse123' });
	ok(await lockedDb(E, 20) === 4 && (await A.call('market', { kube: 20 })).list.some(o => o.id === e4.id), 'débanni : ses offres reviennent');
	await reset(F, { 20: 15 });
	await sell(F, 20, 2, 2);
	await adm.call('admin_act', { id: F.id, do: 'delete' });
	const h = await caller()('market_history', { who: B.pseudo });
	ok(await lockedDb(F, 20) === 0 && h.total === 1 && [V.pseudo, W.pseudo].includes(h.list[0].seller) && h.list[0].buyer === B.pseudo, 'compte supprimé : offres effacées ; historique filtré par joueur', h.total);
	const hk = await caller()('market_history', { kube: 20 });
	ok(hk.total === sold && hk.list.every(s => s.kube === 20 && (s.seller === null || s.buyer === null)), 'compte supprimé : ses ventes restent, sans son nom', hk.total);

	// ==== kubes hors du sac, et changements de réglage
	const mode = lock => adm.call('admin_game_set', { cfg: { ...base, market_lock: lock } });
	const held = async p => (await db.query('SELECT id, kube, qty, held FROM market_offers WHERE player_id = $1 ORDER BY id', [p.id])).rows;
	const wipe = l => db.query('DELETE FROM market_offers WHERE player_id = ANY($1)', [l.map(p => p.id)]);
	await wipe([S, A, B, C, D, E, V, W, L]);
	ok((await mode(false)).ok, 'réglage décoché');
	const H = await player({ 30: 20, 31: 10 }), K = await player({}), ph = (await start(H)).play;
	const h1 = await sell(H, 30, 8, 2);
	ok(h1.id && (await row(H)).inv[30] === 12 && (await held(H))[0].held === 1, 'hors du sac : 8 kubes sur 20 mis en vente, 12 restent dans le sac');
	ok(!!(await H.call('market_sell', { kube: 30, qty: 13, price: 9 })).error, 'plus que le sac : refusé');
	const h2 = await sell(H, 31, 10, 5);
	r = await set(H, ph, 3, 31, 0);
	ok(r.refused?.[0]?.[3] === 'verrou' && +(await db.query('SELECT COUNT(*) n FROM cheat_log WHERE player_id = $1', [H.id])).rows[0].n === 0, 'pose d\'un kube juste sorti du sac : refusée, pas notée', r.refused);
	ok((await buy(K, h2)).ok && (await row(K)).inv[31] === 10 && !(await row(H)).inv[31] && (await row(H)).tokens === 1005, 'achat : les kubes gardés par l\'offre, le sac du vendeur ne bouge pas');
	await reset(H, { 30: 25 });
	r = await H.call('market_cancel', { id: h1.id });
	ok(/place/.test(r.error || '') && (await row(H)).inv[30] === 25 && (await held(H)).length === 1, 'récupérer avec un sac trop plein : refusé, l\'offre reste', r.error);
	await adm.call('admin_act', { id: H.id, do: 'inv', kube: 30, n: 5 });
	ok((await held(H)).length === 1, 'inventaire baissé par un admin : une offre hors du sac n\'est pas touchée');
	ok((await H.call('market_cancel', { id: h1.id })).inv?.[30] === 13 && !(await held(H)).length, 'récupérée : 5 + 8 kubes');

	// décoché -> coché
	await reset(H, { 30: 20, 31: 10 });
	const k1 = await sell(H, 30, 10, 5), k2 = await sell(H, 30, 10, 5), k3 = await sell(H, 31, 4, 1);
	await reset(H, { 30: 15 });
	await mode(true);
	let mk = await A.call('market', { kube: 30 });
	ok(mk.lock === true && mk.list.find(o => o.id === k1.id)?.blocked === true && mk.prices[30]?.low === undefined, 'coché : offres encore visibles, verrouillées, absentes des prix');
	ok(/verrouillée/.test((await buy(A, k1)).error || '') && (await held(H)).length === 3, 'coché : personne ne les achète');
	r = await H.call('market_sell', { kube: 30, qty: 1, price: 1 });
	ok(r.code === 'blocked' && (await H.call('market_mine')).blocked === 3, 'coché : leur vendeur ne vend rien tant qu\'il ne les a pas récupérées', r.error);
	r = await H.call('market_cancel', { all: 1 });
	ok(r.back === 2 && r.left === 1 && r.inv[30] === 25 && r.inv[31] === 4 && r.blocked === 1, 'tout récupérer, sac presque plein : ce qui tient, le reste attend', r);
	ok(!!(await H.call('market_sell', { kube: 31, qty: 1, price: 1 })).error, 'une offre verrouillée reste : vente toujours refusée');
	ok(/place/.test((await H.call('market_cancel', { all: 1 })).error || ''), 'tout récupérer sans place : refus clair');
	await reset(H, { 30: 5, 31: 4 });
	ok((await H.call('market_cancel', { all: 1 })).inv?.[30] === 15 && (await H.call('market_sell', { kube: 30, qty: 4, price: 2 })).ok && (await row(H)).inv[30] === 15, 'tout récupéré : il vend de nouveau, kubes dans le sac');
	await wipe([H]);

	// décoché, coché, décoché ; deux vendeurs, l'un banni ; jeu ouvert prévenu
	await mode(false);
	await reset(S, { 30: 6 }); await reset(H, { 30: 20 }); await reset(E, { 30: 9 });
	const c1 = await sell(H, 30, 5, 5);
	await mode(true);
	const c2 = await sell(S, 30, 6, 6), c3 = await sell(E, 30, 4, 4);
	ok((await row(S)).inv[30] === 6 && c2.id && c3.id, 'coché : les nouvelles offres laissent les kubes dans le sac');
	await adm.call('admin_act', { id: E.id, do: 'ban', on: 1 });
	got.length = 0;
	await mode(false);
	await new Promise(f => setTimeout(f, 300));
	ok(!(await row(S)).inv[30] && (await row(E)).inv[30] === 5 && (await row(H)).inv[30] === 15 && [...await held(S), ...await held(E), ...await held(H)].every(o => o.held === 1), 'décoché : kubes retirés des sacs (vendeur banni aussi), une seule fois');
	ok(got.length === 1 && !got[0].inv[30] && !got[0].locked[30], 'décoché : le jeu ouvert du vendeur est prévenu', got);
	await reset(K, {}, 1000);
	ok((await buy(K, c1)).ok && (await buy(K, c2)).ok && (await row(K)).inv[30] === 11 && (await row(H)).inv[30] === 15, 'décoché : l\'offre verrouillée se rachète, comme la convertie');
	await adm.call('admin_act', { id: E.id, do: 'ban', on: 0 });
	await E.call('login', { pseudo: E.pseudo, pass: 'motdepasse123' });
	r = await E.call('market_cancel', { id: c3.id });
	ok(r.ok && r.inv[30] === 9, 'débanni : il récupère ses kubes', r.error);
	// devenu admin puis plus : rien de perdu
	await reset(D, { 30: 10 });
	const d1 = await sell(D, 30, 10, 10);
	await adm.call('admin_act', { id: D.id, do: 'admin', on: 1 });
	const hidden = !(await A.call('market', { kube: 30 })).list.some(o => o.id === d1.id) && !!(await buy(A, d1)).error;
	await adm.call('admin_act', { id: D.id, do: 'admin', on: 0 });
	await D.call('login', { pseudo: D.pseudo, pass: 'motdepasse123' });
	r = await D.call('market_cancel', { id: d1.id });
	ok(hidden && r.ok && r.inv[30] === 10, 'devenu admin : offre cachée ; redevenu joueur : récupérée', r.error);
	// conversion interrompue : une offre restée « dans le sac » alors que le réglage est décoché
	await reset(H, { 30: 9 }); await reset(K, {}, 1000);
	const left = (await db.query('INSERT INTO market_offers (player_id, kube, qty, price, held) VALUES ($1, 30, 4, 3, 0) RETURNING id', [H.id])).rows[0].id;
	ok((await buy(K, { id: left, kube: 30, qty: 4, price: 3 })).ok && (await row(H)).inv[30] === 5 && (await row(K)).inv[30] === 4, 'conversion interrompue : l\'achat retire bien les kubes du sac du vendeur');
	await db.query('INSERT INTO market_offers (player_id, kube, qty, price, held) VALUES ($1, 30, 5, 3, 0)', [H.id]);
	await (await import('../../server/maintenance.mjs')).maintenance();
	ok(!(await row(H)).inv[30] && (await held(H))[0].held === 1, 'conversion interrompue : finie par le ménage');

	// beaucoup d'offres
	await wipe([H]); await reset(H, { 30: 30 });
	await db.query('INSERT INTO market_offers (player_id, kube, qty, price, held) SELECT $1, 31, 1, 1, 1 FROM generate_series(1, 250)', [H.id]);
	ok((await H.call('market_sell', { kube: 30, qty: 1, price: 1 })).total === 251, '251e offre : acceptée, plus de limite');
	r = await H.call('market_mine', { page: 13 });
	ok(r.pages === 13 && r.page === 13 && r.offers.length === 11 && r.total === 251, 'mes offres : 13 pages', { page: r.page, n: r.offers.length });
	const many = Date.now(); await mode(true);
	ok((await H.call('market_cancel', { all: 1 })).back === 31 && (await row(H)).inv[31] === 30, 'tout récupérer, 251 offres : 30 kubes de la sorte 31 et celui de la sorte 30', Date.now() - many + ' ms');
	await wipe([H]);

	// tout en même temps, réglage compris
	const Q = await player({}), R = await player({}), T = await player({}), trio = [Q, R, T], toks = [];
	for (const p of trio) toks.push((await start(p)).play);
	const heldSum = async () => +(await db.query('SELECT COALESCE(SUM(qty), 0) n FROM market_offers WHERE player_id = ANY($1) AND held = 1', [trio.map(p => p.id)])).rows[0].n;
	const st = { vendus: 0, mis: 0, recuperes: 0, poses: 0, reglages: 0 }, wrong = [], t1 = Date.now();
	for (let turn = 0; turn < 25; turn++) {
		await wipe(trio);
		for (const c of CELLS) await put(...c, 0);
		await mode(turn % 2 === 0);
		for (const p of trio) await reset(p, { 40: 20 }, 1000);
		await db.query('UPDATE players SET energy_used = 0 WHERE id = ANY($1)', [trio.map(p => p.id)]);
		const o = [];
		for (const p of trio) o.push(await sell(p, 40, 6, 3));
		const jobs = [() => mode(turn % 2 === 1), () => mode(turn % 2 === 0), () => buy(Q, o[1]), () => buy(R, o[2]), () => buy(T, o[0]), () => buy(T, o[1]),
			...trio.map(p => () => p.call('market_sell', { kube: 40, qty: 5, price: 2 })), ...trio.map((p, i) => () => p.call('market_cancel', { id: o[i].id })), () => Q.call('market_cancel', { all: 1 }),
			...[0, 1, 2, 3, 4, 5].map(i => () => set(trio[i % 3], toks[i % 3], i, 40, 0))].map(f => [Math.random(), f]).sort((a, b) => a[0] - b[0]);
		const kind = new Map(jobs.map(([, f]) => [f, String(f)]));
		const res = await Promise.all(jobs.map(async ([, f]) => [kind.get(f), await f()]));
		if (res.some(([, x]) => /Erreur|occupé|serveur/i.test(x.error || ''))) wrong.push(res.map(([, x]) => x.error).filter(Boolean));
		const n = (w, t = x => x.ok) => res.filter(([k, x]) => k.includes(w) && t(x)).length, pl = n('set(trio', x => x.ok && !x.refused.length);
		st.vendus += n('buy('); st.mis += n('market_sell'); st.recuperes += n('market_cancel'); st.poses += pl; st.reglages += n('mode(');
		const rows = [];
		for (const p of trio) rows.push(await row(p));
		const cur = (await db.query("SELECT v FROM settings WHERE k = 'game'")).rows[0].v, total = rows.reduce((a, x) => a + (x.inv[40] || 0), 0) + await heldSum() + pl;
		if (total !== 60 || rows.reduce((a, x) => a + x.tokens, 0) !== 3000 || rows.some(x => (x.inv[40] || 0) > 30)) wrong.push({ turn, total, rows });
		for (const [i, p] of trio.entries()) {
			const inBag = (await held(p)).filter(x => !x.held).reduce((a, x) => a + x.qty, 0);
			if (inBag > (rows[i].inv[40] || 0)) wrong.push({ turn, verrou: inBag });
			if (inBag && !JSON.parse(cur).market_lock) wrong.push({ turn, reste: 'offre dans le sac, réglage décoché' });
		}
	}
	ok(!wrong.length && st.vendus && st.mis && st.recuperes && st.poses && st.reglages === 50, '25 tours de ventes, achats, récupérations, poses et réglage changé en même temps : rien créé ni perdu', { ...st, ms: Date.now() - t1, ...(wrong.length ? { wrong: wrong.slice(0, 3) } : {}) });
	ok(+(await db.query('SELECT COUNT(*) n FROM cheat_log WHERE player_id = ANY($1)', [trio.map(p => p.id)])).rows[0].n === 0, 'aucune note de triche dans ces courses');
	const z = await sell(H, 30, 1, 1);
	await adm.call('admin_act', { id: H.id, do: 'delete' });
	ok(z.id && !(await held(H)).length, 'compte supprimé : ses offres aussi');

	// ---- jetons : libellés, rien dans les ventes à la boutique ; notification du vendeur
	const lab = (await db.query('SELECT label, n FROM wallet_history WHERE player_id = ANY($1)', [[S.id, V.id, W.id, B.id]])).rows;
	ok(lab.length > 2 && lab.every(l => l.label.startsWith('Marché : ')) && (await S.call('kube_shop')).today === 0, 'libellés « Marché : », plafond de vente à la boutique intact', lab.slice(0, 3));
	const nt = (await S.call('notifs')).list?.find(n => n.kind === 'sale');
	ok(!!nt && nt.unread && nt.sale.price > 0, 'le vendeur est prévenu', nt);

	// ---- estimation et ordre des offres (kubes 45 et 46 : sans prix à la boutique ; 67, Ombre : achat à 130)
	{
		await adm.call('admin_game_set', { cfg: { ...base, market_lock: false } });
		await db.query("DELETE FROM market_sales WHERE kube IN (45, 46, 67)");
		const sale = (kube, qty, price) => db.query('INSERT INTO market_sales (kube, qty, price) VALUES ($1, $2, $3)', [kube, qty, price]), est = async k => (await caller()('market', { kube: k })).prices[k];
		ok(await est(45) === undefined, 'ni vente ni prix à la boutique : pas d\'estimation');
		let e = await est(67);
		ok(e.est === 130 && e.from === 'boutique', 'sans vente : prix de la boutique', e);
		await sale(67, 1, 5); await sale(67, 2, 20);
		e = await est(67);
		ok(e.est === 7.5 && e.from === 'ventes' && e.nb === 2 && e.last === 10, 'vendus 5 puis 10 le kube : estimation 7,5, la boutique ne compte plus', e);
		await sale(45, 1, 1000); for (let i = 0; i < 10; i++) await sale(45, 10, 20);
		e = await est(45);
		ok(e.est === 2 && e.nb === 10 && e.n === 11, 'seulement les 10 dernières ventes', e);
		const Z = await player({ 45: 20, 46: 20 });
		for (const [k, q, p] of [[46, 1, 9], [45, 2, 10], [46, 20 - 1, 1], [45, 1, 3], [45, 10, 40]]) await sell(Z, k, q, p);
		const l = (await caller()('market', {})).list, all = l.map(o => o.kube), seen = all.filter((k, i) => k !== all[i - 1]);
		ok(new Set(seen).size === seen.length && l.every((o, i) => !i || o.kube !== l[i - 1].kube || o.price / o.qty >= l[i - 1].price / l[i - 1].qty), 'offres groupées par kube, prix d\'un kube croissant', l.map(o => [o.kube, o.price / o.qty]));
		ok((await caller()('market', { kube: 46 })).list.some(o => o.qty === 19 && o.price === 1), '19 kubes pour 1 jeton : accepté (aucun minimum)');
		await db.query("DELETE FROM market_sales WHERE kube IN (45, 67) AND seller_id IS NULL");
	}

	// ---- kubes interdits au Marché : le Dolmen d'origine, au choix de l'admin
	{
		const now = (await adm.call('admin_game')).cfg, ban = l => adm.call('admin_game_set', { cfg: { ...now, market_ban: l } });
		for (const lock of [false, true]) {
			now.market_lock = lock; await ban(g0.defaults.market_ban);
			const V = await player({ 56: 3, 10: 20 }), W = await player({});
			ok(/ne se vend pas/.test((await sell(V, 56, 1, 50)).error || ''), `Dolmen${lock ? ' (verrou dans le sac)' : ''} : refusé`);
			const o = await sell(V, 10, 8, 5);
			ok(o.id && (await ban([56, 10, 999, 10, 'x'])).ok, 'un kube en vente est interdit par l\'admin');
			ok(JSON.stringify((await adm.call('admin_game')).cfg.market_ban) === '[10,56]', 'liste enregistrée sans doublon ni kube inconnu');
			const l = await caller()('market', { kube: 10 }), m = await V.call('market_mine');
			ok(!l.list.length && !l.prices[10]?.offers && l.ban.includes(10) && m.offers[0].ban, 'son offre n\'est plus montrée, sauf à son vendeur');
			ok(/ne se vend plus/.test((await buy(W, o)).error || '') && !!(await sell(V, 10, 4, 5)).error, 'ni achat, ni nouvelle vente');
			if (!lock) { await ban([]); ok((await sell(V, 56, 1, 50)).id && (await caller()('market', {})).ok !== false, 'liste vidée : le Dolmen aussi se vend'); ok((await buy(W, o)).ok, 'remis en vente par l\'admin : l\'offre s\'achète de nouveau'); }
			else ok((await V.call('market_cancel', { id: o.id })).ok && (await row(V)).inv[10] === 20 && !(await V.call('market_mine')).locked[10], 'offre récupérée : 20 kubes libres');
		}
	}

	// ---- 90 jours
	await db.query("INSERT INTO market_sales (kube, qty, price, seller_id, buyer_id, created_at) VALUES (77, 1, 1, $1, $2, now() AT TIME ZONE 'utc' - INTERVAL '91 days'), (77, 1, 2, $1, $2, now() AT TIME ZONE 'utc' - INTERVAL '89 days')", [S.id, A.id]);
	const h77 = await caller()('market_history', { kube: 77, who: A.pseudo });
	ok(h77.total === 1 && h77.list[0].price === 2, 'historique : 90 jours');
	const { maintenance } = await import('../../server/maintenance.mjs');
	await maintenance();
	ok(+(await db.query('SELECT COUNT(*) n FROM market_sales WHERE kube = 77 AND seller_id = $1', [S.id])).rows[0].n === 1, 'ménage : la vente de 91 jours est effacée');
} catch (e) { console.error(e); fails++; } finally {
	ws?.close();
	await undoCfg?.();
	for (const [k, v] of [['game', oldCfg], ['kube_prices', oldShop], ['sell_cap', oldCap]]) {
		await db.query('DELETE FROM settings WHERE k = $1', [k]);
		if (v !== undefined) await db.query('INSERT INTO settings (k, v) VALUES ($1, $2)', [k, v]);
	}
	for (const [x, y, z] of [[X, Y, G], ...CELLS, ...CELLS.map(([x, y, z]) => [x, y, z - 1])]) await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z));
	await db.query('DELETE FROM market_sales WHERE seller_id = ANY($1) OR buyer_id = ANY($1)', [ids]);
	for (const t of ['market_offers', 'wallet_history', 'cheat_log', 'edit_log', 'notifs']) await db.query(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [ids]);
	await db.query('DELETE FROM admin_log WHERE admin_id = ANY($1)', [ids]);
	await db.query('DELETE FROM players WHERE id = ANY($1)', [ids]);
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
