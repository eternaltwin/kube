// Marché aux kubes entre joueurs : offres, mise en vente, annulation, achat, historique public (où sont les kubes en vente, et les
// changements du réglage market_lock : game/marche.mjs). Prix libres, sans minimum ni maximum : un nombre
// entier de jetons par offre (donc 1 au moins), et autant d'offres que l'on veut.
// Les libellés de l'historique des jetons commencent par « Marché : », jamais par « Vente : » : ces jetons viennent d'un autre joueur,
// ils ne comptent ni dans le plafond de vente à la boutique ni dans la récompense « Jetons gagnés en ventes ».
import { fail } from '../core/context.mjs';
import { int, ts } from '../core/values.mjs';
import { B_SUPERJUMP } from '../game/constants.mjs';
import { kubePrices } from '../game/settings.mjs';
import { invGet, invPut, invOut, bagSize } from '../game/anticheat.mjs';
import { me as currentPlayer, needMember, lockMe, lockPlayer, addTokens } from '../game/players.mjs';
import { marketCfg, lockedOf, settle, tellGame, kubeLabel, HISTORY_DAYS } from '../game/marche.mjs';
import { notifySale } from '../game/notifs.mjs';

const PER_PAGE = 20;
const PRICE_TECH = 1000000000;   // place d'un nombre de jetons dans la base (INTEGER), pas une règle du marché
// vendeurs dont les offres comptent : ni banni, ni admin (inventaire illimité, tenu par son navigateur)
const SELLER = 'JOIN players p ON p.id = o.player_id AND p.banned = 0 AND p.is_admin = 0 AND p.is_guest = 0';
const KUBES = Array.from({ length: B_SUPERJUMP }, (_, i) => i + 1).sort((a, b) => kubeLabel(a).localeCompare(kubeLabel(b), 'fr'));   // par nom
const BY_KUBE = `array_position(ARRAY[${KUBES.join(', ')}], o.kube::int), o.price::float8 / o.qty, o.id`;
const LAST_SALES = 10;   // estimation : moyenne de ce nombre de dernières ventes
const notBan = cfg => cfg.ban.length ? `o.kube NOT IN (${cfg.ban.join(', ')})` : 'TRUE';   // (nombres vérifiés par banList)
const kubeIn = ctx => { const k = ctx.int('kube'); return k >= 1 && k <= B_SUPERJUMP ? k : 0; };
const pageOf = (ctx, total) => { const pages = Math.max(1, Math.ceil(total / PER_PAGE)); return [Math.min(pages, Math.max(1, ctx.int('page', 1))), pages]; };

// prix observés, par kube : ventes des 90 derniers jours (n ventes, kubes vendus, dernier prix d'un kube), offre la moins chère, et est,
// l'estimation du prix d'un kube : moyenne des dernières ventes (from 'ventes', sur nb), sinon prix de la boutique s'il y en a un
async function prices(ctx, cfg) {
	const o = {};
	for (const [k, [buy, sell]] of Object.entries(await kubePrices(ctx))) if (buy || sell) o[k] = { est: buy || sell, from: 'boutique' };
	for (const r of await ctx.db.all(`SELECT kube, COUNT(*) AS n, SUM(qty) AS qty, AVG(unit) FILTER (WHERE rk <= ${LAST_SALES}) AS est, MAX(unit) FILTER (WHERE rk = 1) AS last
		FROM (SELECT kube, qty, price::float8 / qty AS unit, ROW_NUMBER() OVER (PARTITION BY kube ORDER BY id DESC) AS rk FROM market_sales
			WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '${HISTORY_DAYS}' DAY) s GROUP BY kube`))
		o[r.kube] = { n: int(r.n), qty: int(r.qty), last: Number(r.last), est: Number(r.est), from: 'ventes', nb: Math.min(LAST_SALES, int(r.n)) };
	for (const r of await ctx.db.all(`SELECT o.kube, COUNT(*) AS offers, MIN(o.price::float8 / o.qty) AS low FROM market_offers o ${SELLER} WHERE ${notBan(cfg)}${cfg.lock ? ' AND o.held = 0' : ''} GROUP BY o.kube`))
		o[r.kube] = { ...o[r.kube], offers: int(r.offers), low: Number(r.low) };
	return o;
}
// offre verrouillée : ses kubes sont sortis du sac avant que le réglage ne demande de les y garder ; personne ne l'achète
const offerOut = (o, cfg) => ({ id: o.id, kube: o.kube, qty: o.qty, price: o.price, held: !!o.held, blocked: cfg.lock && !!o.held, ban: cfg.ban.includes(o.kube), date: ts(o.created_at) });
// offres ouvertes, visibles sans compte : par sorte de kube, de la moins chère à la plus chère (prix d'un kube)
export async function market(ctx) {
	const me = await currentPlayer(ctx), cfg = await marketCfg(ctx), kube = kubeIn(ctx);
	const where = `WHERE ${notBan(cfg)}${kube ? ' AND o.kube = ?' : ''}`, args = kube ? [kube] : [];
	const total = int(await ctx.db.val(`SELECT COUNT(*) FROM market_offers o ${SELLER} ${where}`, args)), [page, pages] = pageOf(ctx, total);
	const list = await ctx.db.all(`SELECT o.*, p.pseudo FROM market_offers o ${SELLER} ${where}
		ORDER BY ${BY_KUBE} LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`, args);
	return {
		on: cfg.on, lock: cfg.lock, ban: cfg.ban, total, page, pages, prices: await prices(ctx, cfg),
		list: list.map(o => ({ ...offerOut(o, cfg), seller: o.pseudo, sellerId: o.player_id, mine: o.player_id === me?.id })),
	};
}
// ce que le joueur a : sac, kubes verrouillés, ses offres par pages, rangées comme celles de tous (blocked : combien, toutes pages comprises)
async function mineOut(ctx, me, cfg) {
	const [total, held] = (await ctx.db.rows('SELECT COUNT(*), COALESCE(SUM(held), 0) FROM market_offers WHERE player_id = ?', [me.id]))[0].map(int), [page, pages] = pageOf(ctx, total);
	const offers = await ctx.db.all(`SELECT o.* FROM market_offers o WHERE o.player_id = ? ORDER BY ${BY_KUBE} LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`, [me.id]);
	return { inv: invOut(await invGet(ctx, me)), locked: await lockedOf(ctx, me.id), bag: bagSize(me), tokens: me.tokens, total, page, pages, blocked: cfg.lock ? held : 0, offers: offers.map(o => offerOut(o, cfg)) };
}
export async function marketMine(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'utiliser le Marché.'));
	return me.is_admin ? { admin: true, inv: {}, locked: {}, offers: [] } : mineOut(ctx, me, await marketCfg(ctx));
}
const noAdmin = me => { if (me.is_admin) fail('Les administrateurs ne vendent ni n\'achètent au Marché.', 403); };
const needOpen = cfg => { if (!cfg.on) fail('Le Marché est fermé pour le moment.', 403); };

export async function marketSell(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'vendre au Marché.'));
	noAdmin(me);
	const cfg = await marketCfg(ctx);   // lu sous le verrou du joueur
	needOpen(cfg);
	const kube = kubeIn(ctx), qty = ctx.in.qty, price = ctx.in.price;
	if (!kube) fail('Quel kube voulez-vous vendre ?');
	if (cfg.ban.includes(kube)) fail(`${kubeLabel(kube)} : ce kube ne se vend pas au Marché.`);
	if (!Number.isInteger(qty) || qty < 1) fail('Nombre de kubes invalide.');
	if (!Number.isInteger(price) || price < 1) fail('Le prix est un nombre entier de jetons : 1 au moins.');
	if (price > PRICE_TECH) fail('Prix trop grand pour être enregistré.');
	if (cfg.lock && await ctx.db.val('SELECT 1 FROM market_offers WHERE player_id = ? AND held = 1 LIMIT 1', [me.id]))
		fail('Récupérez d\'abord vos offres verrouillées : ensuite, vous pourrez de nouveau vendre.', 400, { code: 'blocked' });
	const inv = await invGet(ctx, me), locked = await lockedOf(ctx, me.id);
	if ((inv[kube] ?? 0) - (locked[kube] ?? 0) < qty) fail('Vous n\'avez pas assez de ces kubes (ceux déjà en vente ne comptent pas).');
	let id = 0;
	await ctx.transaction(async () => {
		id = await ctx.db.insertId('INSERT INTO market_offers (player_id, kube, qty, price, held) VALUES (?, ?, ?, ?, ?)', [me.id, kube, qty, price, cfg.lock ? 0 : 1]);
		if (!cfg.lock) { inv[kube] -= qty; await invPut(ctx, me, inv); }
	});
	// réglage décoché pendant cette vente : la conversion des offres a pu passer avant elle
	const now = await marketCfg(ctx);
	if (cfg.lock && !now.lock) await ctx.transaction(() => settle(ctx, me));
	const out = await mineOut(ctx, me, now);
	tellGame(me.id, out.inv, out.locked);
	return { ok: true, id, ...out };
}
// récupérer une offre (id), ou toutes celles dont les kubes sont hors du sac (all). Possible aussi quand le Marché est fermé : un kube
// ne reste jamais bloqué. Sac trop plein : l'offre reste, avec ses kubes
export async function marketCancel(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'utiliser le Marché.'));
	noAdmin(me);
	const all = ctx.int('all') > 0, inv = await invGet(ctx, me), bag = bagSize(me), back = [];
	const offers = all ? await ctx.db.all('SELECT * FROM market_offers WHERE player_id = ? AND held = 1 ORDER BY qty, id', [me.id])
		: await ctx.db.all('SELECT * FROM market_offers WHERE id = ? AND player_id = ?', [ctx.int('id'), me.id]);
	if (!offers.length) fail(all ? 'Aucune offre à récupérer.' : 'Cette offre n\'existe plus : elle vient peut-être d\'être achetée.', 404);
	for (const o of offers) {
		if (o.held) {
			const have = inv[o.kube] ?? 0;
			if (have + o.qty > bag) {
				if (all) continue;
				fail(`Pas assez de place dans votre sac pour récupérer ${o.qty} × ${kubeLabel(o.kube)} : ${bag} kubes de chaque sorte au plus, vous en avez déjà ${have}. L'offre reste au Marché.`);
			}
			inv[o.kube] = have + o.qty;
		}
		back.push(o.id);
	}
	if (!back.length) fail(`Pas assez de place dans votre sac : ${bag} kubes de chaque sorte au plus. Vos offres restent au Marché.`);
	await ctx.transaction(async () => {
		await ctx.db.q('DELETE FROM market_offers WHERE id = ANY(?::int[])', [back]);
		await invPut(ctx, me, inv);
	});
	const out = await mineOut(ctx, me, await marketCfg(ctx));
	tellGame(me.id, out.inv, out.locked);
	return { ok: true, back: back.length, left: offers.length - back.length, ...out };
}

const GONE = 'Cette offre n\'est plus disponible.';
// achat d'une offre entière. Les deux joueurs sont verrouillés, toujours dans l'ordre de leurs numéros (deux joueurs qui s'achètent
// l'un à l'autre au même instant ne s'attendent pas sans fin) : une pose du vendeur en cours finit d'abord, la suivante verra la vente.
export async function marketBuy(ctx) {
	const me0 = await needMember(ctx, 'acheter au Marché.');
	noAdmin(me0);
	const id = ctx.int('id'), seller0 = await ctx.db.val('SELECT player_id FROM market_offers WHERE id = ?', [id]);
	if (!seller0) fail(GONE, 404);
	if (seller0 === me0.id) fail('C\'est votre propre offre.');
	for (const pid of [me0.id, seller0].sort((a, b) => a - b)) await lockPlayer(ctx, pid);
	const r = await ctx.transaction(async () => {
		// relus sous leurs verrous ; FOR UPDATE : les écritures faites sans eux (bonus du jour...) attendent aussi
		const rows = await ctx.db.all('SELECT * FROM players WHERE id = ANY(?::int[]) ORDER BY id FOR UPDATE', [[me0.id, seller0]]);
		const me = rows.find(p => p.id === me0.id), seller = rows.find(p => p.id === seller0);
		// réglage relu sous les verrous ; décoché : les offres du vendeur pas encore converties le sont ici
		const cfg = await marketCfg(ctx);
		needOpen(cfg);
		if (seller && !cfg.lock) await settle(ctx, seller);
		const o = (await ctx.db.all('DELETE FROM market_offers WHERE id = ? AND player_id = ? RETURNING *', [id, seller0]))[0];
		if (!o || !me || me.banned || !seller || seller.banned || seller.is_admin || seller.is_guest) fail(GONE, 404);
		noAdmin(me);
		if (cfg.ban.includes(o.kube)) fail(`${kubeLabel(o.kube)} : ce kube ne se vend plus au Marché.`);
		if (cfg.lock && o.held) fail('Cette offre est verrouillée : son vendeur doit d\'abord la récupérer.');
		// ce que le joueur a vu et confirmé (une offre ne change jamais : ceci protège d'un numéro faux)
		if (ctx.int('price') !== o.price || ctx.int('qty') !== o.qty || ctx.int('kube') !== o.kube) fail('Cette offre a changé : rechargez la page.');
		if (me.tokens < o.price) fail('Vous n\'avez pas assez de jetons.');
		const inv = await invGet(ctx, me), sinv = await invGet(ctx, seller), bag = bagSize(me), have = inv[o.kube] ?? 0;
		if (have + o.qty > bag) fail(`Pas assez de place dans votre sac : ${bag} kubes de chaque sorte au plus, vous en avez déjà ${have}.`);
		inv[o.kube] = have + o.qty;
		await invPut(ctx, me, inv);
		if (!o.held) {   // kubes dans le sac du vendeur ; sinon l'offre les gardait
			if ((sinv[o.kube] ?? 0) < o.qty) fail(GONE, 404);   // jamais, ces kubes étant verrouillés
			sinv[o.kube] -= o.qty;
			await invPut(ctx, seller, sinv);
		}
		const what = `${o.qty} × ${kubeLabel(o.kube)}`;
		await addTokens(ctx, me.id, -o.price, `Marché : achat de ${what} à ${seller.pseudo}`);
		await addTokens(ctx, seller.id, o.price, `Marché : ${what} pour ${me.pseudo}`);
		const sale = await ctx.db.insertId('INSERT INTO market_sales (kube, qty, price, seller_id, buyer_id) VALUES (?, ?, ?, ?, ?)', [o.kube, o.qty, o.price, seller.id, me.id]);
		await notifySale(ctx, seller.id, me.id, sale);
		return { me, seller, inv, sinv, locked: await lockedOf(ctx, me.id), slocked: await lockedOf(ctx, seller.id), tokens: me.tokens - o.price };
	});
	tellGame(r.me.id, r.inv, r.locked);
	tellGame(r.seller.id, r.sinv, r.slocked);
	return { ok: true, inv: invOut(r.inv), locked: r.locked, tokens: r.tokens };
}

// toutes les ventes des 90 derniers jours, visibles de tous : filtre par kube et par joueur (vendeur ou acheteur)
export async function marketHistory(ctx) {
	const kube = kubeIn(ctx), who = ctx.str('who', 20), args = [];
	let where = `WHERE s.created_at > CURRENT_TIMESTAMP - INTERVAL '${HISTORY_DAYS}' DAY`;
	if (kube) { where += ' AND s.kube = ?'; args.push(kube); }
	if (who) {
		const pid = int(await ctx.db.val('SELECT id FROM players WHERE LOWER(pseudo) = LOWER(?) AND is_guest = 0', [who]));
		where += ' AND (s.seller_id = ? OR s.buyer_id = ?)'; args.push(pid, pid);
	}
	const total = int(await ctx.db.val(`SELECT COUNT(*) FROM market_sales s ${where}`, args)), [page, pages] = pageOf(ctx, total);
	const list = await ctx.db.all(`SELECT s.*, a.pseudo AS seller, b.pseudo AS buyer FROM market_sales s LEFT JOIN players a ON a.id = s.seller_id LEFT JOIN players b ON b.id = s.buyer_id
		${where} ORDER BY s.id DESC LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`, args);
	return { total, page, pages, days: HISTORY_DAYS, list: list.map(s => ({ id: s.id, kube: s.kube, qty: s.qty, price: s.price, seller: s.seller, sellerId: s.seller_id, buyer: s.buyer, buyerId: s.buyer_id, date: ts(s.created_at) })) };
}
