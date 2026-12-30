// Réglages modifiables dans l'admin (table settings, valeurs JSON) : règles du jeu, prix de la boutique, jetons des récompenses,
// prix des kubes. Gardés en mémoire (une minute au plus, effacés dès que l'admin les change) : la plupart des actions en lisent.
import { jdec, jenc, int, isObj } from '../core/values.mjs';
import { GAME_DEFAULTS, REWARDS, rewardKey, SHOP, SELL_DAY_CAP, RENT_OFFERS, KUBE_BUY, KUBE_RESALE, KUBE_PRICED } from './constants.mjs';

const TTL = 60000;
const cache = new Map();   // clé -> { raw (texte JSON ou null), at }

export async function setting(ctx, k, def = null) {
	let c = cache.get(k);
	if (!c || Date.now() - c.at > TTL) {
		c = { raw: await ctx.db.val('SELECT v FROM settings WHERE k = ?', [k]), at: Date.now() };
		cache.set(k, c);
	}
	return c.raw === null ? def : jdec(c.raw, def);   // relu à chaque fois : l'appelant peut modifier ce qu'il reçoit
}
export async function setSetting(ctx, k, v) {
	await ctx.db.upsert('settings', { k, v: jenc(v) }, ['k'], ['v']);
	cache.delete(k);
	delete ctx.cache.gameCfg; delete ctx.cache.shopPrices; delete ctx.cache.kubePrices;
}

// offres de location avec les loyers réglés dans l'admin (réglages rent_special, rent_week, rent_month, rent_six)
export async function rentOffers(ctx) {
	const c = await gameCfg(ctx), o = {};
	for (const [k, v] of Object.entries(RENT_OFFERS)) o[k] = { ...v, price: Math.trunc(Number(c['rent_' + k] ?? v.price)) };
	return o;
}
// règles du jeu : valeurs de l'admin (seulement les clés connues), sinon celles d'origine
export async function gameCfg(ctx) {
	if (!ctx.cache.gameCfg) {
		const set = await setting(ctx, 'game', {}), c = { ...GAME_DEFAULTS };
		if (isObj(set)) for (const k of Object.keys(GAME_DEFAULTS)) if (Object.hasOwn(set, k)) c[k] = set[k];
		ctx.cache.gameCfg = c;
	}
	return ctx.cache.gameCfg;
}

// prix des kubes à la boutique, d'origine : { kube: [achat, vente] }, tous les kubes ; 0 : pas dans cette catégorie
export const kubeDefault = () => Object.fromEntries(KUBE_PRICED.map(k => [k, [KUBE_BUY[k] ?? 0, Math.floor((KUBE_BUY[k] ?? 0) * KUBE_RESALE + 1e-9)]]));
// ceux de l'admin s'il les a enregistrés (un kube absent de son réglage garde les siens d'origine)
export async function kubePrices(ctx) {
	if (!ctx.cache.kubePrices) {
		const set = await setting(ctx, 'kube_prices', {}), m = kubeDefault();
		if (isObj(set)) for (const k of KUBE_PRICED) if (Array.isArray(set[k])) m[k] = [int(set[k][0]), int(set[k][1])];
		ctx.cache.kubePrices = m;
	}
	return ctx.cache.kubePrices;
}
export async function sellCap(ctx) { return int(await setting(ctx, 'sell_cap', SELL_DAY_CAP)); }

// prix d'achat : "objet:niveau" -> jetons (réglés dans l'admin, sinon ceux de SHOP)
export async function shopPrices(ctx) {
	if (!ctx.cache.shopPrices) {
		const set = await setting(ctx, 'shop_prices', {}), m = {};
		for (const [id, levels] of Object.entries(SHOP))
			for (const [lv, p] of Object.entries(levels)) m[`${id}:${lv}`] = isObj(set) && set[`${id}:${lv}`] !== undefined && set[`${id}:${lv}`] !== null ? int(set[`${id}:${lv}`]) : p;
		ctx.cache.shopPrices = m;
	}
	return ctx.cache.shopPrices;
}

// récompenses avec les jetons réglés dans l'admin ("stat:seuil" -> jetons)
export async function rewardsList(ctx) {
	const set = await setting(ctx, 'rewards', {});
	return REWARDS.map(r => {
		const [, , tok, label] = r, key = rewardKey(r), v = isObj(set) ? set[key] : undefined;
		return { key, label, tokens: v !== undefined && v !== null ? int(v) : tok, default: tok };
	});
}


// annonce générale de l'admin, montrée sur le site et en jeu
// { text, until (ms, 0 = sans fin), at (ms : sert à ne la montrer qu'une fois aux joueurs qui l'ont fermée) }
export async function announceGet(ctx) {
	const a = await setting(ctx, 'announce', null);
	if (!isObj(a) || !a.text || (a.until && a.until < Date.now())) return null;
	return { text: a.text, at: Number(a.at) || 0 };
}
