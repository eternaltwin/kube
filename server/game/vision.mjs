// Vision des joueurs (voir src/js/vision.js) : d'où un joueur voit, et jusqu'où.
//
// Le serveur n'envoie le monde (tuiles, kubes posés / pris, autres joueurs) qu'autour d'une position qu'il accepte :
//  - celle que le jeu annonce, si elle est atteignable à la vitesse du joueur depuis la dernière position acceptée (polling vérifié
//    par l'anti-triche, ou demande de tuiles précédente : players.vis_x / vis_y / vis_at). La distance prend du temps : vis_at avance
//    d'autant, sinon la marge (VIS_LAG) repartait à chaque demande et des tuiles demandées à la chaîne parcouraient le monde entier ;
//  - ou un endroit où il peut (re)commencer sa partie (startAllowed : réveil du jour, île de départ, zone où il peut dormir...) ;
//  - sinon le point le plus proche de l'annonce qu'il a pu atteindre.
// Rayon : la distance de vue réglée pour les joueurs dans l'admin (« Normale » : 96) + VIS_PAD. Un programme qui change la distance
// de vue du jeu, ou annonce une autre position, ne reçoit rien de plus : au plus ce qu'il verrait en marchant pour de vrai.
// Un admin (hors test anti-triche) voit tout, à la distance de vue qu'il a choisie.
import { float, int } from '../core/values.mjs';
import { acExempt, itemsOf, moveSpeed, startAllowed, discoveredGet } from './anticheat.mjs';
import { gameCfg } from './settings.mjs';
import { visRadius, VIS_PAD, SPY, SPY_SLACK, spyHalf, angDiff, tileDist, tileInCone } from '../../src/js/vision.js';

const VIS_DT_MAX = 3;      // secondes comptées au plus depuis la dernière position acceptée (le polling la donne toutes les 2 s)
const VIS_LAG = 0.5;       // secondes de plus : retards du réseau
const VIS_SLACK = 2;       // kubes de marge
const START_NEAR = 112;    // kubes autour du centre d'une île de départ (le jeu y cherche le sol dans sa distance de vue)
const ADMIN_MAX = 512;     // distance de vue la plus grande (réglage « Maximale »)

// rayon de vision : celui des joueurs, ou pour un admin celui qu'il demande (sa distance de vue, 512 au plus)
export async function visRange(ctx, me, asked = 0) {
	if (acExempt(me)) return visRadius(Math.max(96, Math.min(ADMIN_MAX, int(asked) || 96)));
	return visRadius(Math.max(16, int((await gameCfg(ctx)).viewdist) || 96));
}

// Zones dévoilées par un Dolmen : vues plus loin que les autres (réglage dolmen_view). null si coupé, sinon { r, has } : une tuile
// à r kubes au plus est envoyée si has(tx, ty), c'est-à-dire si elle est dans une zone de la liste du SERVEUR (players.discovered,
// que le jeu ne peut pas changer). Une zone jamais dévoilée ne s'envoie jamais plus loin que visRange.
// La liste (jusqu'à des dizaines de milliers de zones) n'est lue que si une tuile lointaine est en jeu.
export async function farView(ctx, me, range) {
	const r = int((await gameCfg(ctx)).dolmen_view) + VIS_PAD;
	if (r <= VIS_PAD || r <= range) return null;
	let set = null;
	return { r, has: (tx, ty) => acExempt(me) || (set ??= new Set(discoveredGet(me))).has(`${tx >> 1},${ty >> 1}`) };   // zone : 2 x 2 tuiles
}

// Longue-vue : plus loin, mais seulement dans un cône autour du regard annoncé (ask, radians ; absent : rangée). null sans l'objet,
// sinon { r, a, half, has, take } : has(tx, ty), tuile dans le cône accepté ; take(tx, ty), la même en la comptant.
// Le regard annoncé ne prouve rien : un programme pourrait balayer tout l'horizon d'un coup et s'en faire un radar. Le cône accepté
// tourne donc vers lui à SPY_TURN au plus (le temps écoulé compte jusqu'à un demi-tour), et le nombre de tuiles lointaines est
// compté (SPY_TILES d'avance, puis SPY_RATE par seconde). Faire le tour prend ainsi au moins 8 s, comme en tournant pour de vrai.
// Gardé en mémoire : perdu à un redémarrage, sans conséquence.
const SPY_TURN = Math.PI / 4, SPY_TURN_S = 4, SPY_TILES = 192, SPY_RATE = 80;
const spies = new Map();   // joueur -> { a, at (ms), n : tuiles encore permises }
export function spyView(me, range, ask, c) {
	const lv = int(itemsOf(me).spyglass ?? 0), S = SPY[lv];
	if (!S || !c || typeof ask !== 'number' || !Number.isFinite(ask)) return null;
	const r = visRadius(S.d), half = spyHalf(lv) + SPY_SLACK, now = Date.now(), free = acExempt(me);
	if (r <= range) return null;
	let s = spies.get(me.id);
	if (!s) {
		if (spies.size > 500) for (const [k, v] of spies) if (now - v.at > 60000) spies.delete(k);
		spies.set(me.id, s = { a: ask % (2 * Math.PI), at: now, n: SPY_TILES });
	}
	const dt = Math.max(0, now - s.at) / 1000, turn = SPY_TURN * Math.min(SPY_TURN_S, dt), d = angDiff(ask, s.a);
	s.a = free || Math.abs(d) <= turn ? ask % (2 * Math.PI) : s.a + Math.sign(d) * turn;
	s.n = Math.min(SPY_TILES, s.n + dt * SPY_RATE);
	s.at = now;
	const a = s.a, has = (tx, ty) => tileDist(tx, ty, c[0], c[1]) <= r && tileInCone(tx, ty, c[0], c[1], a, half);
	return { r, a, half, has, take: (tx, ty) => has(tx, ty) && (free || (s.n >= 1 && (s.n--, true))) };
}

// position (x, y) d'où le joueur voit, d'après celle qu'il annonce (claim : [x, y] ou null) ; null s'il n'en a aucune.
// Retient la position acceptée (vis_x, vis_y, vis_at) : la suivante sera mesurée depuis elle.
export async function visCenter(ctx, me, claim) {
	const t = await ctx.db.one(`SELECT px, py, vis_x, vis_y, EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP(3) - pos_at)) AS pa,
		EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP(3) - vis_at)) AS va FROM players WHERE id = ?`, [me.id]);
	let base = null;   // [x, y, secondes depuis]
	if (t.vis_x !== null && t.va !== null && (t.pa === null || float(t.va) < float(t.pa))) base = [float(t.vis_x), float(t.vis_y), float(t.va)];
	else if (t.px !== null && t.pa !== null) base = [float(t.px), float(t.py), float(t.pa)];
	let c = null, at = 0;   // at : secondes depuis lesquelles la position est comptée (négatif : marge déjà utilisée)
	if (claim) {
		const v = moveSpeed(me), age = base ? Math.min(VIS_DT_MAX, base[2]) : 0;
		const reach = base ? Math.max(0, v * (age + VIS_LAG) + VIS_SLACK) : 0;
		const d = base ? Math.hypot(claim[0] - base[0], claim[1] - base[1]) : Infinity;
		if (d <= reach) { c = claim; at = age - d / v; }
		else if (await startAllowed(ctx, me, claim[0], claim[1], START_NEAR)) { c = claim; at = -VIS_LAG; }
		else if (base) { c = [base[0] + (claim[0] - base[0]) * reach / d, base[1] + (claim[1] - base[1]) * reach / d]; at = age - reach / v; }
	} else if (base) c = [base[0], base[1]];
	if (c && (!base || Math.hypot(c[0] - base[0], c[1] - base[1]) > 0.5))
		await ctx.db.q('UPDATE players SET vis_x = ?, vis_y = ?, vis_at = CURRENT_TIMESTAMP(3) - ?::float * INTERVAL \'1\' SECOND WHERE id = ?', [c[0], c[1], at, me.id]);
	return c;
}

// position annoncée par le jeu : [x, y] valide, ou null
export function claimOf(v) {
	if (!Array.isArray(v) || v.length < 2) return null;
	const x = float(v[0]), y = float(v[1]);
	return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e6 && Math.abs(y) < 1e6 ? [x, y] : null;
}
