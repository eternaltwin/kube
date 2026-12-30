// Marché aux kubes : offres des joueurs (tables market_offers et market_sales, actions dans controllers/marche.mjs).
// Où sont les kubes d'une offre (market_offers.held) :
//   1 : hors du sac, gardés par l'offre. Récupérer l'offre les rend, un achat les donne sans toucher au sac du vendeur ;
//   0 : dans le sac (players.inv), verrouillés : ni posés, ni vendus à la boutique, ni mis dans une autre offre. Le verrou n'est pas
//       noté à part : c'est la somme de ces offres (lockedOf), relue sous le verrou du joueur partout où un kube sort du sac.
//       Toujours vrai : sac >= verrouillé.
// Le réglage market_lock choisit pour les nouvelles offres : décoché (d'origine) 1, coché 0. Quand un admin le change :
//   - décoché -> coché : les offres gardées (1) restent visibles mais ne s'achètent plus, et leur vendeur ne met rien en vente tant
//     qu'il ne les a pas récupérées ;
//   - coché -> décoché : les kubes des offres « dans le sac » en sont retirés (settle), et toutes les offres s'achètent.
// Toute écriture dans market_offers se fait sous le verrou du vendeur (un achat : verrous des deux joueurs, numéros croissants).
// Joueur banni ou devenu administrateur : ses offres sont cachées et ne s'achètent plus, mais gardées avec leurs kubes : débanni, il
// les retrouve.
import { Ctx, fail } from '../core/context.mjs';
import { int, bool, jdec, isObj, vals } from '../core/values.mjs';
import { publish } from '../realtime.mjs';
import { NAMES, LABELS } from '../../src/js/blocks.js';
import { GAME_DEFAULTS, B_SUPERJUMP } from './constants.mjs';
import { invGet, invPut, invOut } from './anticheat.mjs';

export const HISTORY_DAYS = 90;   // historique public des ventes (effacé ensuite par le ménage, maintenance.mjs)
export const kubeLabel = k => LABELS[NAMES[k]] || NAMES[k] || 'n° ' + k;

// kubes interdits au Marché, choisis par l'admin (market_ban ; d'origine : le Dolmen). Leurs offres déjà ouvertes ne s'achètent plus et
// ne sont plus montrées ; leur vendeur les récupère
export const banList = v => [...new Set(vals(v).map(int).filter(k => k >= 1 && k <= B_SUPERJUMP))].sort((a, b) => a - b);
// réglages du Marché lus dans la base, pas dans la mémoire de gameCfg : une vente décidée sur un réglage périmé mettrait ses kubes
// au mauvais endroit
export async function marketCfg(ctx) {
	const v = jdec(await ctx.db.val("SELECT v FROM settings WHERE k = 'game'"), {}), get = k => isObj(v) && Object.hasOwn(v, k) ? v[k] : GAME_DEFAULTS[k];
	return { on: bool(get('market_on')), lock: bool(get('market_lock')), ban: banList(get('market_ban')) };
}
// kubes verrouillés dans le sac du joueur : { kube: nombre }
export async function lockedOf(ctx, pid) {
	const o = {};
	for (const [k, n] of await ctx.db.rows('SELECT kube, SUM(qty) FROM market_offers WHERE player_id = ? AND held = 0 GROUP BY kube', [pid])) o[k] = int(n);
	return o;
}
// le jeu ouvert du joueur suit tout de suite (sinon à sa prochaine sauvegarde, qui renvoie la même chose)
export const tellGame = (pid, inv, locked) => publish({ t: 'inv', pid, inv: invOut(inv), locked });

// inventaire baissé par un admin sous le nombre verrouillé : les offres les plus récentes de ce kube sont annulées
export async function offersTrim(ctx, pid, kube, have) {
	let sum = 0;
	for (const [id, qty] of await ctx.db.rows('SELECT id, qty FROM market_offers WHERE player_id = ? AND kube = ? AND held = 0 ORDER BY id', [pid, kube])) {
		if (sum + qty <= have) sum += qty;
		else await ctx.db.q('DELETE FROM market_offers WHERE id = ?', [id]);
	}
}
// kube en vente hors du sac, ou vendu depuis moins de deux minutes : le jeu ouvert peut le poser avant d'avoir appris la mise en vente
// (refusé, mais ce n'est pas une triche)
export const leftBag = (ctx, pid, kube) => ctx.db.val(`SELECT 1 FROM market_offers WHERE player_id = ? AND kube = ? AND held = 1
	UNION ALL SELECT 1 FROM market_sales WHERE seller_id = ? AND kube = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '2' MINUTE LIMIT 1`, [pid, kube, pid, kube]);

// réglage décoché : les kubes des offres « dans le sac » du joueur p en sortent. Dans une transaction, sous son verrou. Rend le nouvel
// inventaire, ou null s'il n'y avait rien à faire
export async function settle(ctx, p) {
	const offers = await ctx.db.all('SELECT id, kube, qty FROM market_offers WHERE player_id = ? AND held = 0 ORDER BY id', [p.id]);
	if (!offers.length) return null;
	const inv = await invGet(ctx, p);
	for (const o of offers) {
		// (sac plus petit que l'offre : jamais, ces kubes étant verrouillés ; l'offre tomberait plutôt que d'inventer des kubes)
		if ((inv[o.kube] ?? 0) < o.qty) { await ctx.db.q('DELETE FROM market_offers WHERE id = ?', [o.id]); continue; }
		inv[o.kube] -= o.qty;
		await ctx.db.q('UPDATE market_offers SET held = 1 WHERE id = ?', [o.id]);
	}
	await invPut(ctx, p, inv);
	return inv;
}
// un seul changement du réglage à la fois, conversion comprise ; pris avant les verrous des joueurs
export async function lockMode(ctx) { if (!(await ctx.lock('kube_market_mode'))) fail('Le Marché est en train de changer de réglage : réessayez dans un instant.', 503); }
// après le passage à « décoché » : tous les vendeurs, un par un, chacun sous son verrou et dans sa transaction. Un vendeur manqué
// (serveur arrêté au milieu, joueur trop occupé) n'est pas perdu : converti à l'achat de son offre, ou au prochain ménage
export async function settleAll(ctx) {
	await lockMode(ctx);
	if ((await marketCfg(ctx)).lock) return;
	const ids = (await ctx.db.rows('SELECT DISTINCT player_id FROM market_offers WHERE held = 0 ORDER BY player_id')).map(r => r[0]);
	await ctx.db.release();
	for (const id of ids) {
		const c = new Ctx({}, null);   // ses propres verrous, rendus après chaque vendeur
		try {
			if (!(await c.lock('kube_p' + id))) continue;
			const inv = await c.transaction(async () => {
				const p = await c.db.one('SELECT * FROM players WHERE id = ? FOR UPDATE', [id]);
				const r = p && await settle(c, p);
				return p?.is_admin ? null : r;   // admin : son jeu tient son propre inventaire
			});
			if (inv) tellGame(id, inv, {});
		} catch (e) { console.error(`Kube Marché : offres du joueur ${id} :`, e?.message || e); } finally { await c.close(); }
	}
}
