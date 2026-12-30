// Jetons et boutique : bonus du jour, achats, Dématérialisateur, Garde-robe, kubes rachetés, récompenses.
import { fail } from '../core/context.mjs';
import { jdec, jenc, int, bool, empty, isObj, vals, ymd, parisDay, parisDayStart, time, ts } from '../core/values.mjs';
import { POWER, DTC_FREE, DTC_PAID, GAME_DISPLAY, shopHas, CHAT_COLORS } from '../game/constants.mjs';
import { gameCfg, shopPrices, kubePrices, sellCap, rewardsList } from '../game/settings.mjs';
import { bagSize, dayPassed, counters, energyLeft, energyCap, invGet, invPut, invOut, dtcInfo, dtcUsed, dtcPrice, dtcToday, dtcLeftZone, startedToday, setMark } from '../game/anticheat.mjs';
import { me as currentPlayer, needMe, needMeLocked, needMember, lockMe, addTokens, addTokensDaily, bonus5Next, bonusEvery, labelClean, stateOut, itemsOut, fixState, lookClean, lookOut, rewardPoints, chatColor } from '../game/players.mjs';
import { lockedOf, kubeLabel, tellGame } from '../game/marche.mjs';
import { publish } from '../realtime.mjs';

export async function bonus(ctx) {
	const me = await needMe(ctx);
	// une fois par jour, à minuit heure de Paris (comme l'énergie)
	const day = parisDay();
	if (!dayPassed(me.bonus_day, day)) fail("Bonus déjà reçu aujourd'hui.");
	// une seule fois, même avec deux requêtes en même temps
	const r = await ctx.db.q('UPDATE players SET bonus_day = ? WHERE id = ? AND (bonus_day IS NULL OR bonus_day < ?)', [day, me.id, day]);
	if (!r.rowCount) fail("Bonus déjà reçu aujourd'hui.");
	await addTokens(ctx, me.id, int((await gameCfg(ctx)).bonus), 'Bonus quotidien');
	return { ok: true };
}
// bonus en plus du bonus quotidien : une fois par créneau de X heures (réglage bonus5h), à heures fixes de Paris (00h00, 02h00…)
// historique des jetons, par pages de 10 (page Jetons : « Plus récentes » / « Plus anciennes »)
export async function historyPage(ctx) {
	const me = await needMe(ctx);
	const page = Math.max(0, Math.min(10000, ctx.int('page')));
	const rows = await ctx.db.all('SELECT * FROM wallet_history WHERE player_id = ? ORDER BY id DESC LIMIT 11 OFFSET ?', [me.id, page * 10]);
	return { list: rows.slice(0, 10).map(h => ({ date: ts(h.created_at), n: h.n, label: h.label })), more: rows.length > 10 };
}

export async function bonus5(ctx) {
	const me = await needMe(ctx);
	const cfg = await gameCfg(ctx), hours = int(cfg.bonus5h);
	if (int(cfg.bonus5) <= 0) fail('Bonus régulier désactivé.');
	const at = Number(me.bonus5_at) || 0;
	if (bonus5Next(at, hours)) fail('Bonus pas encore disponible.');
	// une seule fois, même avec deux requêtes en même temps
	const r = await ctx.db.q('UPDATE players SET bonus5_at = ? WHERE id = ? AND COALESCE(bonus5_at, 0) = ?', [time(), me.id, at]);
	if (!r.rowCount) fail('Bonus pas encore disponible.');
	await addTokens(ctx, me.id, int(cfg.bonus5), 'Bonus ' + bonusEvery(hours));
	return { ok: true };
}

// ============================================================ Garde-robe : apparence du personnage
// tenue choisie (garderobe) : seulement les couleurs et objets possédés
export async function lookSet(ctx) {
	const me = await needMeLocked(ctx);
	const items = itemsOut(me);
	items.look = lookClean(items, ctx.in.look ?? []);
	await ctx.db.q('UPDATE players SET items = ? WHERE id = ?', [jenc(items), me.id]);
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	return { ok: true, state: await stateOut(ctx, p) };
}
// apparence des joueurs croisés dans le jeu : id -> [voir lookOut]
export async function looks(ctx) {
	const ids = [...new Set(vals(ctx.in.ids).map(int).filter(i => i > 0))].slice(0, 60);
	const res = {};
	const colors = {};   // couleur du pseudo (débloquée par les points de récompenses) : le nom au-dessus du joueur
	const tags = {};     // tag de son groupe principal, devant le nom
	if (ids.length) for (const r of await ctx.db.all(`SELECT p.id, p.items, p.is_admin, p.chat_color, p.rewards_paid, gr.tag FROM players p
		LEFT JOIN groupes gr ON gr.id = p.groupe_main WHERE p.id = ANY(?::int[])`, [ids])) {
		const items = jdec(r.items, {});
		res[r.id] = lookOut(isObj(items) ? items : {});
		const c = chatColor(r); if (c) colors[r.id] = c;
		if (r.tag) tags[r.id] = r.tag;
	}
	return { ok: true, looks: res, colors, tags };
}

export async function buy(ctx) {
	const me = await needMeLocked(ctx);
	const id = ctx.str('id', 20), level = ctx.int('level');
	if (!shopHas(id, level)) fail('Objet inconnu.');
	if (id === 'dtc') fail('Rechargez la page pour utiliser le Dématérialisateur.');   // action dtc
	const price = (await shopPrices(ctx))[`${id}:${level}`];
	const items = itemsOut(me);
	const s0 = jdec(me.state, []);
	const s = isObj(s0) && !Array.isArray(s0) ? s0 : (Array.isArray(s0) && s0.length ? Object.assign({}, s0) : null);
	if (level && int(items[id] ?? 0) !== level - 1) fail('Il faut d\'abord le niveau précédent.');
	if (!level && id !== 'water' && bool(items[id])) fail('Vous possédez déjà cet objet.');
	// après minuit, sans nouveau départ : pas d'Eau Vital (l'énergie du nouveau jour vient avec le départ du jour)
	if (id === 'water' && !me.is_admin && !startedToday(me) && me.start_day != null)
		fail('Une nouvelle journée a commencé : relancez le jeu et choisissez votre point de départ du jour pour retrouver votre énergie.');
	if (id === 'water') await counters(ctx, me);
	if (id === 'water' && (await energyLeft(ctx, me)) > (await energyCap(ctx, me)) / 2) fail('L\'Eau Minérale Vital ne peut se boire que lorsqu\'il vous reste 50 % d\'énergie ou moins.');
	if (me.tokens < price) fail('Pas assez de jetons.');
	let state = s;
	if (id === 'water') {
		state = s ?? {};
		state.power = POWER;
		const st = isObj(state.stats) && !Array.isArray(state.stats) ? state.stats : (state.stats = {});
		st.waters = int(st.waters ?? 0) + 1;
		await ctx.db.q('UPDATE players SET energy_used = 0 WHERE id = ?', [me.id]);
	} else items[id] = level || true;
	await ctx.db.q('UPDATE players SET items = ?, state = ?, power = ? WHERE id = ?',
		[jenc(items), state ? jenc(fixState(state)) : me.state, int(state?.power ?? me.power), me.id]);
	// Eau Vitale : une seule ligne par jour dans l'historique, « (×N) », comme les Dolmens
	if (price && id === 'water') await addTokensDaily(ctx, me.id, -price, 'Kube : Eau Minérale Vital');
	else if (price) await addTokens(ctx, me.id, -price, 'Kube : ' + labelClean(ctx.str('name', 80)));
	if (id === 'beton') {   // béton du jour, tout de suite
		await ctx.db.q('UPDATE players SET beton_day = NULL WHERE id = ?', [me.id]);
		await invGet(ctx, await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]));
	}
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	return { ok: true, state: await stateOut(ctx, p), tokens: p.tokens };
}

// Dématérialisateur Tri-Chromé : { info: 1 } -> utilisations du jour ; sinon l'utilise (price = prix affiché)
export async function dtc(ctx) {
	const me = await needMeLocked(ctx);
	if (!empty(ctx.in.info)) return dtcInfo(me);
	const used = dtcUsed(me), price = dtcPrice(used);
	if (price === null) fail(`Vous avez déjà utilisé ${DTC_FREE + DTC_PAID.length} fois le Dématérialisateur Tri-Chromé aujourd'hui. Revenez demain !`);
	if (ctx.int('price', -1) !== price) fail('Le prix du Dématérialisateur a changé : rechargez la page.');
	if (me.tokens < price) fail('Pas assez de jetons.');
	const today = dtcToday(me), day = (me.dtc_day ?? '') > today ? me.dtc_day : today;
	const r = me.dtc_day === null
		? await ctx.db.q('UPDATE players SET dtc_day = ?, dtc_n = ? WHERE id = ? AND dtc_n = ? AND dtc_day IS NULL', [day, used + 1, me.id, me.dtc_n])
		: await ctx.db.q('UPDATE players SET dtc_day = ?, dtc_n = ? WHERE id = ? AND dtc_n = ? AND dtc_day = ?', [day, used + 1, me.id, me.dtc_n, me.dtc_day]);
	if (!r.rowCount) fail('Réessayez.');   // deux clics en même temps
	if (price) await addTokens(ctx, me.id, -price, 'Kube : Dématérialisateur Tri-Chromé');
	// nouveau départ d'une zone de départ autorisé, une fois, pendant 1 h ; le DTC est définitif : la zone quittée (dtc_from) ne
	// peut plus servir de départ, et la dernière position ne peut plus être reprise, jusqu'au nouveau départ
	// repère de la carte : la dernière position avant ce Dématérialisateur
	if (me.px !== null) await setMark(ctx, me, 'dtc', { x: Math.round(me.px * 10) / 10, y: Math.round(me.py * 10) / 10, z: Math.round(me.pz ?? 0), w: 'dtc', t: Date.now() });
	let from = me.px === null ? null : `${Math.floor(me.px / 32)},${Math.floor(me.py / 32)}`;
	from = dtcLeftZone(me) ?? from;   // deux DTC de suite le même jour : la première zone quittée reste interdite
	// la partie en cours s'arrête (jeton effacé) : une fenêtre de jeu encore ouverte affiche « relancez le jeu »
	await ctx.db.q('UPDATE players SET dtc_until = ?, dtc_from = ?, play_token = NULL WHERE id = ?', [Math.floor(Date.now() / 1000) + 3600, from, me.id]);
	publish({ t: 'kick', pid: me.id, why: 'dtc' });   // tout de suite par le temps réel
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	return { ...dtcInfo(p), ok: true, tokens: p.tokens, from: p.dtc_from };
}

// affichage par défaut des joueurs et bonus du jour (réglés dans l'admin)
export async function defaults(ctx) {
	const c = await gameCfg(ctx);
	return { display: Object.fromEntries(GAME_DISPLAY.map(k => [k, c[k]])), bonus: int(c.bonus), bonus5: int(c.bonus5), bonus5h: int(c.bonus5h), hideSelf: !!c.hide_self };
}
export async function shopPricesAction(ctx) { return { prices: await shopPrices(ctx) }; }
// jetons de chaque récompense (affichés sur Ma page) et, connecté, celles déjà obtenues
export async function rewards(ctx) {
	const p = await currentPlayer(ctx);
	return { list: await rewardsList(ctx), paid: p ? vals(jdec(p.rewards_paid ?? null, [])) : [], ...(p ? chatColorsOut(p) : {}) };
}
// couleurs du pseudo dans le chat : points du joueur, couleur choisie, toutes les couleurs (débloquées ou non)
const chatColorsOut = p => ({ points: rewardPoints(p), chatColor: p.chat_color || '',
	colors: CHAT_COLORS.map(([k, pts, hex, name]) => ({ k, pts, hex, name, ok: rewardPoints(p) >= pts })) });
export async function chatColorSet(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'choisir la couleur de votre pseudo.'));
	const k = ctx.str('c', 16);
	if (k !== '') {
		const c = CHAT_COLORS.find(x => x[0] === k);
		if (!c) fail('Couleur inconnue.');
		if (rewardPoints(me) < c[1]) fail(`Il vous faut ${c[1]} points de récompenses pour cette couleur.`);
	}
	await ctx.db.q('UPDATE players SET chat_color = ? WHERE id = ?', [k || null, me.id]);
	return { ok: true, ...chatColorsOut({ ...me, chat_color: k }) };
}

// boutique des kubes : ceux en vente (buy) et ceux rachetés (sell, tout kube de l'inventaire, d'où qu'il vienne), aux prix de l'admin
// (jetons gagnés en vente depuis minuit heure de Paris, comme les autres limites du jour)
const soldToday = (ctx, pid) => ctx.db.val("SELECT COALESCE(SUM(n), 0) FROM wallet_history WHERE player_id = ? AND label LIKE 'Vente :%' AND created_at >= ?", [pid, parisDayStart()]);
const adminInv = p => { const s = jdec(p.state, {}); return isObj(s) && isObj(s.inv) ? s.inv : {}; };
export async function kubeShop(ctx) {
	const me = await needMe(ctx), P = await kubePrices(ctx);
	const inv = me.is_admin ? adminInv(me) : await invGet(ctx, me), max = bagSize(me);
	const locked = me.is_admin ? {} : await lockedOf(ctx, me.id);   // en vente au Marché : pas vendables ici
	const buy = [], sell = [];
	for (const id of Object.keys(P).map(Number)) {
		const [b, s] = P[id], have = int(inv[id] ?? 0), lock = Math.min(have, locked[id] ?? 0);
		if (b) buy.push({ id, price: b, have, room: Math.max(0, max - have) });
		if (s) sell.push({ id, price: s, have, locked: lock, sellable: have - lock });
	}
	for (const l of [buy, sell]) l.sort((x, y) => y.price - x.price || x.id - y.id);   // les plus chers d'abord
	return { buy: me.is_admin ? [] : buy, sell, cap: await sellCap(ctx), today: int(await soldToday(ctx, me.id)) };
}
// acheter n kubes à la boutique ; cost : prix total montré au joueur
export async function kubeBuy(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'acheter des kubes.'));
	if (me.is_admin) fail('Les administrateurs ont déjà tous les kubes.');
	const id = ctx.int('id'), n = ctx.in.n, price = (await kubePrices(ctx))[id]?.[0];
	if (!price) fail('Ce kube n\'est pas en vente à la boutique.');
	if (!Number.isInteger(n) || n < 1) fail('Nombre de kubes invalide.');
	const cost = n * price;
	if (ctx.in.cost !== cost) fail('Le prix de ce kube a changé : rechargez la page.');
	const inv = await invGet(ctx, me), have = int(inv[id] ?? 0), max = bagSize(me);
	if (have + n > max) fail(`Pas assez de place dans votre sac : ${max} ${kubeLabel(id)} au plus, vous en avez déjà ${have}.`);
	if (me.tokens < cost) fail('Pas assez de jetons.');
	inv[id] = have + n;
	await ctx.transaction(async () => {
		await invPut(ctx, me, inv);
		await addTokens(ctx, me.id, -cost, `Kube : ${n} × ${kubeLabel(id)}`);
	});
	tellGame(me.id, inv, await lockedOf(ctx, me.id));   // un jeu ouvert le voit tout de suite
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	return { ok: true, state: await stateOut(ctx, p), tokens: p.tokens, cost };
}
// vendre des kubes à la boutique contre des jetons
export async function sell(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'vendre des kubes.'));
	const id = ctx.int('id'), n = ctx.int('n');
	const price = (await kubePrices(ctx))[id]?.[1], cap = await sellCap(ctx);
	if (!price || n < 1 || n > 1000) fail('Ce kube n\'est pas racheté par la boutique.');
	const s0 = jdec(me.state, {}), s = isObj(s0) && !Array.isArray(s0) ? s0 : {};
	const inv = me.is_admin ? { ...adminInv(me) } : await invGet(ctx, me);
	const have = int(inv[id] ?? 0);
	if (have < n) fail('Vous n\'avez pas assez de ces kubes dans votre inventaire.');
	if (!me.is_admin && have - ((await lockedOf(ctx, me.id))[id] ?? 0) < n) fail('Ces kubes sont en vente au Marché : récupérez-les d\'abord.');
	const gain = n * price;
	// prix changé dans l'admin depuis que la page est ouverte : rien n'est vendu à un prix que le joueur n'a pas vu
	if (ctx.in.gain !== undefined && ctx.int('gain') !== gain) fail('Le prix de ce kube a changé : rechargez la page.');
	const done = int(await soldToday(ctx, me.id));
	// un kube qui vaut à lui seul plus que le plafond (Téléport) : un par jour, si rien d'autre n'a été vendu ce jour-là
	const alone = price > cap && n === 1 && !done;
	if (cap > 0 && done + gain > cap && !alone) fail(price > cap ? `Ce kube vaut plus que le plafond de ${cap} jetons par jour : il ne se vend que seul, un jour où vous n'avez rien vendu d'autre.` : `Vous ne pouvez pas gagner plus de ${cap} jetons par jour en vendant des kubes (encore ${Math.max(0, cap - done)} aujourd'hui).`);
	inv[id] = have - n;
	if (!me.is_admin) await invPut(ctx, me, inv);
	s.inv = invOut(inv);
	await ctx.db.q('UPDATE players SET state = ? WHERE id = ?', [jenc(fixState(s)), me.id]);
	await addTokens(ctx, me.id, gain, `Vente : ${n} × ${labelClean(ctx.str('name', 40))}`);
	const p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [me.id]);
	return { ok: true, state: await stateOut(ctx, p), tokens: p.tokens, gain };
}

