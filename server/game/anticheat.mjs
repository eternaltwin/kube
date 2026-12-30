// Anti-triche : le serveur ne croit pas le navigateur sur parole pour ce qu'il peut vérifier lui-même.
// - une seule partie ouverte par compte (jeton de partie) ;
// - énergie comptée par le serveur (125 actions par jour, + une recharge par Eau Vital), Coffres et mégakubes plafonnés ;
// - portée de la main, cadence des clics ;
// - déplacements : vitesse maximale selon l'équipement, montée verticale, hauteur jamais atteinte en jeu ; les grands sauts ne sont
//   acceptés que vers un kube Téléport (posé par un joueur, donc connu du serveur), le point de réveil du jour,
//   une zone où l'administration a téléporté le joueur, ou au début d'une partie près d'un lieu autorisé.
// Chaque tentative est notée dans cheat_log (onglet Anti-triche de l'administration) et augmente le score du joueur.
// Les administrateurs ne sont pas contrôlés.
import { maintenanceGet } from './maintenance-mode.mjs';
import crypto from 'node:crypto';
import { cfg } from '../config.mjs';
import { fail, Ctx } from '../core/context.mjs';
import { publish } from '../realtime.mjs';
import { jdec, jenc, jencDb, int, float, bool, empty, isObj, vals, mbSubstr, round, tsSec, tsExact, time, ymd, parisDay } from '../core/values.mjs';
import { visRadius, GLASS_BONUS } from '../../src/js/vision.js';
import { BETON_AROUND, betonAround } from '../../src/js/blocks.js';
import {
	B_FIXED, B_WATER, B_TELEPORT, B_JUMP, B_SUPERJUMP, POWER, CHEST_LOOT, TP_CHAIN, MOVE_CARRY, ENERGY_SLACK, GLOVES_BONUS, BETON_DAILY,
	WALK, RUN, MOVE_BANK, MOVE_DEBT, SWIM_MAX, AIR_POLLS, AIR_LEAP, CHEAT_WEIGHT, NOT_COLLECTABLE, START_ZONES, DTC_FREE, DTC_PAID,
} from './constants.mjs';
import { gameCfg } from './settings.mjs';
import { rentalsAll, rentalRight, invited, myGroups } from './zones.mjs';
import { worldBlocks, blockNear, blockNearWide } from './world.mjs';

export { ENERGY_SLACK };
const SQRT2 = Math.SQRT2;
const fmt = (v, d) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);   // nombres des notes de l'anti-triche

// objets du joueur (JSON de players.items), lus une fois tant que la colonne ne change pas — à ne pas modifier
export function itemsOf(me) {
	if (me._itemsSrc !== me.items || !me._items) { me._items = jdec(me.items, {}); if (!isObj(me._items)) me._items = {}; me._itemsSrc = me.items; }
	return me._items;
}
const stateOf = me => { const s = jdec(me.state, {}); return isObj(s) ? s : {}; };
// Réveil du jour (dayStart de la sauvegarde) : lu à chaque position reçue (poll, toutes les 2 s), alors que la sauvegarde ne change
// qu'avec save. Gardé par joueur avec le texte de la sauvegarde d'où il vient : même texte, même réveil, sans réanalyser toute la
// sauvegarde (11 Ko en moyenne, plus de 60 Ko pour certains). Les joueurs les plus récents seulement. Objet à ne pas modifier.
const DAY_STARTS_MAX = 1000;
const dayStarts = new Map();   // id -> [texte de players.state, réveil ou null]
const dayStartOf = me => {
	const c = dayStarts.get(me.id);
	if (c && c[0] === me.state) return c[1];
	const d = stateOf(me).dayStart, ds = bool(d) && isObj(d) ? d : null;
	dayStarts.delete(me.id);
	dayStarts.set(me.id, [me.state, ds]);
	if (dayStarts.size > DAY_STARTS_MAX) dayStarts.delete(dayStarts.keys().next().value);
	return ds;
};
// Réveil du jour : noté par le serveur au vrai départ (checkMove), avec le jour (d). Avant, il venait de la sauvegarde du jeu, à
// n'importe quel moment : un jeu modifié le posait où il était, pour y revenir d'un coup ou y commencer la journée du lendemain.
// Pas de sauvegarde encore (compte tout neuf) : c'est la première qui le donnera (action save).
async function setWake(ctx, me, x, y, z) {
	if (!isObj(jdec(me.state, null))) return;
	const s = stateOf(me);
	s.dayStart = { x: round(x, 2), y: round(y, 2), z: round(z, 2), d: parisDay() };
	me.state = jencDb(s);
	await ctx.db.q('UPDATE players SET state = ? WHERE id = ?', [me.state, me.id]);
}
// réveil d'aujourd'hui (sans jour noté : ancienne sauvegarde, il vaut pour la journée commencée)
const wakeToday = (me, ds) => (ds.d ?? null) !== null ? ds.d === parisDay() : playedToday(me);
// entre le départ et la première position reçue (2 s au plus), le joueur a pu marcher ou courir un peu
const startSlack = me => 8 + moveSpeed(me) * 2.5;

// contenu d'un Coffre, tiré par le serveur (jamais par le jeu, sinon un tricheur prendrait toujours le plus rare)
export function chestRoll() {
	let r = crypto.randomInt(0, CHEST_LOOT.reduce((s, [, w]) => s + w, 0));
	for (const [id, w] of CHEST_LOOT) { if (r < w) return id; r -= w; }
	return 69;
}

// Position annoncée par le jeu avec un kube posé / pris : plausible si elle est accessible depuis la dernière position connue du
// serveur (marche, course avec les Baskets, marge de MOVE_CARRY), à l'arrivée d'un kube Téléport, au réveil du jour, ou — tant que
// la partie n'a pas de position — à un lieu de départ autorisé. Sinon on pourrait prendre des kubes n'importe où.
// de combien de kubes la position annoncée dépasse ce qui est accessible (0 : plausible ; Infinity : impossible quoi qu'il arrive).
// Sert à distinguer un décalage du réseau (quelques kubes) d'une vraie triche (bien plus loin).
// admin dispensé des contrôles, sauf en test de l'anti-triche (me._acTest, voir acTestOn dans players.mjs)
export const acExempt = me => !!me.is_admin && !me._acTest;
export async function claimGap(ctx, me, x, y, z) {
	if (acExempt(me)) return 0;
	if (z < 0 || z > SKY_MAX) return Infinity;
	if (me.pos_at === null || me.px === null) return (await startAllowed(ctx, me, x, y)) ? 0 : Infinity;
	const g = await claimFlat(ctx, me, x, y, z);
	// hauteur : plus haut que ses derniers pieds connus, il doit avoir de quoi se tenir dessous (sinon un jeu modifié annonçait
	// qu'il flottait juste à côté d'une case haut perchée, et la prenait sans bouger), ou être en plein saut de Ressort : un kube
	// posé ou pris en l'air au-dessus d'un Ressort était refusé, le jeu le retirait aussitôt et le joueur retombait (« actions
	// refusées sur les ressorts », 2026-12-18). Refus sans note.
	if (g <= 0 && me.pz !== null && z > float(me.pz) + CLAIM_UP && !(await footing(ctx, x, y, z)) && !(await springUnder(ctx, me, x, y, z))) return 1;
	return g;
}
// un saut de Ressort monte d'environ 8,2 kubes au-dessus du Ressort (jeu : élan -0,7, gravité 0,03 par image), pieds compris ;
// un Super Ressort (mégakube de Ressorts, élan x √2) deux fois plus : environ 16,3
const SPRING_UP = 10, SUPER_UP = 18;
// pieds au plus haut : pas de plafond dans le jeu, mais on ne pose rien au-dessus de la couche 31. Le plus haut possible est donc un
// saut de Super Ressort depuis le haut du monde (pieds à 32, ~48,3 au sommet). Au-delà, impossible sans voler
export const SKY_MAX = 32 + SUPER_UP;
// Ressort ou Super Ressort sous (x, y, z), à portée d'un saut : un Ressort au plus `down` niveaux plus bas, un Super Ressort
// SUPER_UP - SPRING_UP niveaux de plus (il lance deux fois plus haut)
async function springBelow(ctx, me, x, y, z, down) {
	return await blockNearWide(ctx, B_JUMP, x, y, z, springReach(me), down, 0)
		|| await blockNearWide(ctx, B_SUPERJUMP, x, y, z, superReach(me), down + SUPER_UP - SPRING_UP, 0);
}
// en plein saut de Ressort en (x, y, z) : un Ressort à portée d'un saut, au plus SPRING_UP niveaux plus bas (SUPER_UP pour un Super
// Ressort), dans le monde ou posé par le joueur ces 20 dernières secondes (déjà repris)
async function springUnder(ctx, me, x, y, z) {
	if (await springBelow(ctx, me, x, y, z, SPRING_UP)) return true;
	return (await springsPlaced(ctx, me, x, y, 0)).some(s => s.z < z && s.z >= z - s.up - 1);
}
// Ressorts et Super Ressorts posés par le joueur ces 20 dernières secondes, qu'ils y soient encore ou non : { z, up } pour ceux à
// portée d'un saut de (x, y), plus `more` kubes
async function springsPlaced(ctx, me, x, y, more) {
	const rows = await ctx.db.rows(`SELECT gx, gy, addr, block FROM edit_log WHERE player_id = ? AND block IN (?, ?) AND created_at > CURRENT_TIMESTAMP - INTERVAL '20' SECOND
		ORDER BY id DESC LIMIT 50`, [me.id, B_JUMP, B_SUPERJUMP]);
	const out = [];
	for (const [gx, gy, a, b] of rows) {
		const sup = int(b) === B_SUPERJUMP, r = (sup ? superReach(me) : springReach(me)) + more;
		const bx = gx * 256 + (a & 255), by = gy * 256 + ((a >> 8) & 255);
		if (Math.abs(bx + 0.5 - x) <= r + 0.5 && Math.abs(by + 0.5 - y) <= r + 0.5) out.push({ z: a >> 16, up: sup ? SUPER_UP : SPRING_UP });
	}
	return out;
}
// marge au-dessus des derniers pieds connus : un saut (environ 1,25 kube)
const CLAIM_UP = 1.6;
// de quoi se tenir sous des pieds en (x, y, z) : un kube (eau comprise : on nage) sous la largeur du joueur, à 2 kubes au plus
// (en plein saut). Les murs à côté ne comptent pas : on ne tient pas contre un mur.
async function footing(ctx, x, y, z) {
	const W = 0.35, cells = [];
	const k1 = Math.floor(z - 0.01), k0 = Math.max(0, k1 - 2);
	for (const cx of new Set([Math.floor(x - W), Math.floor(x + W)])) for (const cy of new Set([Math.floor(y - W), Math.floor(y + W)]))
		for (let k = k0; k <= k1; k++) cells.push([cx, cy, k]);
	for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== 0) return true;
	return false;
}
// secondes depuis la dernière position, CLAIM_AGE au plus (aux millisecondes : arrondie à la seconde, chaque envoi en offrait presque une)
const claimAge = me => Math.max(0, Math.min(CLAIM_AGE, Date.now() / 1000 - tsExact(me.pos_at)));
async function claimFlat(ctx, me, x, y, z) {
	const age = claimAge(me), carry = acGet(me, 'carry');
	// la marge (CLAIM_SLACK) est un crédit : utilisée, la réserve devient négative et il faut la rembourser avant de s'en resservir.
	// Suite d'un même envoi (me._claims) : des kubes posés en marchant pendant que le réseau bloquait, toute la réserve peut servir
	const max = Math.max(0, moveSpeed(me) * age + CLAIM_SLACK + (me._claims ? carry : Math.min(MOVE_CARRY, carry)));
	const d = Math.hypot(x - me.px, y - me.py);
	me._jump = false;
	if (d <= max) return 0;
	// vient d'arriver par un kube Téléport, ou de se réveiller : pas une distance parcourue
	me._jump = true;
	if (await tpReach(ctx, me, x, y, z, age)) return 0;
	const ds = dayStartOf(me);
	if (ds && Math.hypot(x - float(ds.x), y - float(ds.y)) <= max + startSlack(me)) return 0;
	me._jump = false;
	return d - max;
}
// Arrivée sur un kube Téléport : y en a-t-il un assez près de la dernière position pour y être monté, et une suite de Téléports de
// l'un à l'autre ? Mêmes règles que le jeu (doTeleport) : sur la même ligne, dans une des 6 directions, à moins de TP_STEP kubes.
// Avant, un Téléport à l'arrivée suffisait : un jeu modifié sautait sur n'importe quel Téléport à 600 kubes de lui.
const TP_STEP = 96, TP_HOPS = 8;
async function tpReach(ctx, me, x, y, z, dt) {
	if (me.px === null || Math.hypot(x - me.px, y - me.py) > TP_CHAIN || !(await blockNear(ctx, B_TELEPORT, x, y, z, 1, 2, 1))) return false;
	const rows = await ctx.db.rows('SELECT gx, gy, addr FROM world_edits WHERE gx BETWEEN ? AND ? AND gy BETWEEN ? AND ? AND block = ? LIMIT 5000',
		[...[me.px - TP_CHAIN, me.px + TP_CHAIN, me.py - TP_CHAIN, me.py + TP_CHAIN].map(v => Math.floor(v / 256)), B_TELEPORT]);
	const tps = rows.map(([gx, gy, a]) => ({ p: [gx * 256 + (a & 255), gy * 256 + ((a >> 8) & 255), a >> 16], n: -1 }));
	const lines = new Map(), keys = p => [`x${p[1]},${p[2]}`, `y${p[0]},${p[2]}`, `z${p[0]},${p[1]}`];
	for (const t of tps) for (const k of keys(t.p)) { if (!lines.has(k)) lines.set(k, []); lines.get(k).push(t); }
	const walk = moveSpeed(me) * dt + CLAIM_SLACK + Math.max(0, acGet(me, 'carry'));   // à pied jusqu'au premier
	const there = p => Math.abs(p[0] - Math.floor(x)) <= 1 && Math.abs(p[1] - Math.floor(y)) <= 1 && p[2] >= Math.floor(z) - 2 && p[2] <= Math.floor(z) + 1;
	const todo = tps.filter(t => Math.hypot(t.p[0] + 0.5 - me.px, t.p[1] + 0.5 - me.py) <= walk);
	for (const t of todo) t.n = 0;
	for (let i = 0; i < todo.length; i++) {
		const t = todo[i];
		if (t.n && there(t.p)) return true;
		if (t.n < TP_HOPS) for (const k of keys(t.p)) for (const o of lines.get(k)) {
			if (o === t || (o.n >= 0 && !(o.n === 0 && there(o.p)))) continue;
			if (Math.abs(o.p[0] - t.p[0]) + Math.abs(o.p[1] - t.p[1]) + Math.abs(o.p[2] - t.p[2]) >= TP_STEP) continue;
			if (there(o.p)) return true;
			o.n = t.n + 1; todo.push(o);
		}
	}
	return false;
}
// temps de marche accordé depuis la dernière position reçue (polling toutes les 2 s) : au-delà, le jeu n'a qu'à attendre le suivant
const CLAIM_AGE = 10;
const CLAIM_SLACK = 8;   // kubes d'avance au plus : retards du réseau
// Position annoncée avec un kube posé ou pris, acceptée (claimGap) : le serveur y place le joueur et compte le trajet comme un
// déplacement. Sans ça, la dernière position connue ne bougeait pas : un jeu modifié annonçait à chaque kube une position
// « atteignable » près de la case visée sans jamais y aller, et prenait des kubes loin de lui. Maintenant il y est déplacé : sa
// position suivante (polling, temps réel) part de là, et s'il n'y était pas, c'est un excès de vitesse.
// Dans l'ordre, chacune depuis la précédente : jugées toutes depuis la même, elles pouvaient partir dans toutes les directions.
// Renvoie claimGap (0 ou moins : acceptée). claimSave écrit le résultat à la fin de la requête.
export async function claimTake(ctx, me, c) {
	const [x, y, z] = c, gap = await claimGap(ctx, me, x, y, z);
	if (gap > 0 || acExempt(me)) return gap;
	if (me.pos_at === null || me.px === null) {
		// avant le premier envoi de position : c'est le départ de la partie, avec les mêmes contrôles
		if (await checkPosition(ctx, me, x, y, z)) return 1;
		me._from = { start: true };
		[me.px, me.py, me.pz] = c;
	} else {
		const dt = claimAge(me);
		me._from ??= { p: [me.px, me.py, me.pz], dt, jump: false };
		if (me._jump) me._from.jump = true;
		// le trajet est pris sur la réserve de vitesse (un peu négative au pire : voir claimFlat)
		const v = moveSpeed(me), bank = Math.min(v * MOVE_BANK, acGet(me, 'carry') + v * dt);
		acSet(me, 'carry', me._jump ? bank : Math.max(-CLAIM_SLACK, bank - Math.hypot(x - me.px, y - me.py)));
		// plus haut que ses derniers pieds connus, sans rien dessous (en plein saut) : la hauteur connue reste, sinon il montait dans
		// les airs d'un demi-saut à chaque envoi
		if (me.pz === null || z <= float(me.pz) || await footing(ctx, x, y, z)) me.pz = z;
		me.px = x; me.py = y;
	}
	me._claims = true;
	me.pos_at = new Date().toISOString().slice(0, 23).replace('T', ' ');
	return gap;
}
// Fin d'une requête avec des positions annoncées : la distance loin de la terre (nage) est comptée comme au polling, puis la position
// est écrite. dry : un kube posé ou pris à portée de main, il y a de quoi s'appuyer tout près (la nage repart de zéro).
export async function claimSave(ctx, me, dry = false) {
	const f = me._from;
	if (!f) return;
	me._from = null;
	if (dry) acSet(me, 'swim', 0);
	else if (!f.start) {
		const c = [me.px, me.py, me.pz];
		[me.px, me.py, me.pz] = f.p; me._dt = f.dt;
		[me.px, me.py, me.pz] = (await checkOffland(ctx, me, ...c, f.jump, false)) ?? c;
	}
	// temps de jeu compté jusqu'ici, comme au polling : pos_at repart de maintenant
	const [acSql, acArgs] = acCols(me);
	await ctx.db.q(`UPDATE players SET st_play = st_play + CASE WHEN pos_at IS NULL THEN 0 ELSE LEAST(30, GREATEST(0, EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP(3) - pos_at)))) END,
		px = ?, py = ?, pz = ?, pos_at = CURRENT_TIMESTAMP(3), pos_last = CURRENT_TIMESTAMP(3), ${acSql} WHERE id = ?`, [me.px, me.py, me.pz, ...acArgs, me.id]);
}
// Position du joueur pour une action (Dolmen, mégakube, exil) : celle que le jeu envoie avec l'action (pos), si elle est plausible
// (claimTake), sinon la dernière reçue par le serveur, qui peut dater de quelques secondes. null : aucune position connue.
export async function actPos(ctx, me, input) {
	const p = isObj(input.pos) ? vals(input.pos) : null;
	const c = p && p.length >= 3 ? p.slice(0, 3).map(float) : null;
	if (c && c.every(Number.isFinite) && (await claimTake(ctx, me, c)) <= 0) {
		await claimSave(ctx, me);   // il y est : sinon on agissait de loin dans toutes les directions, sans bouger
		return c;
	}
	return me.px === null ? null : [me.px, me.py, me.pz];
}

// Règles de pose du jeu (Game.click, hasBlockAround) : le kube posé touche un kube (dessus, dessous ou une des 8 cases autour au
// même niveau) ; rien sur un kube béton (2 niveaux au-dessus) ; un kube béton se pose seulement contre un autre kube béton,
// diagonales comprises (betonAround, src/js/blocks.js).
// Comme Kube.hx : dans une zone louée, on peut poser sur l'eau sans kube autour (pont). Les admins : aucune de ces règles.
export async function placeRule(ctx, x, y, z, b, { rented = false, admin = false } = {}) {
	if (admin) return null;   // les admins posent partout : sans kube autour, sur l'eau hors zone louée, sur le béton
	const cells = [[x, y, z + 1], [x, y, z - 1], [x, y, z - 2]];
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) cells.push([x + dx, y + dy, z]);
	if (b === B_FIXED) for (const [dx, dy, dz] of BETON_AROUND) if (dz && (dx || dy)) cells.push([x + dx, y + dy, z + dz]);
	const w = await worldBlocks(ctx, cells), at = (x, y, z) => w.get(`${x},${y},${z}`);
	const up = z < 31 ? at(x, y, z + 1) : 0, down = z > 1 ? at(x, y, z - 1) : 0, down2 = z > 2 ? at(x, y, z - 2) : 0;
	let around = !!(up || down);
	for (let dx = -1; dx <= 1 && !around; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && at(x + dx, y + dy, z)) { around = true; break; }
	if (!around && !(rented && z === 1)) return 'flottant';
	if (b !== B_FIXED) return down === B_FIXED || down2 === B_FIXED ? 'beton' : null;
	return betonAround(at, x, y, z) ? null : 'beton';
}

// required : le jeton de partie doit être présent (actions du jeu : set, mk, save, poll avec position, exile), pour qu'un
// programme ne puisse pas jouer à côté de la vraie partie
export function playCheck(me, input, required = false) {
	if (required && empty(input.play) && !me.is_admin) fail('Partie non ouverte : rechargez la page.', 409);
	if (!empty(input.play) && input.play !== (me.play_token ?? '')) {
		// partie arrêtée par le Dématérialisateur (jeton effacé par l'action dtc) ou ouverte ailleurs
		if (me.play_token === null && int(me.dtc_until) > time())
			fail('Vous avez utilisé le Dématérialisateur Tri-Chromé : relancez le jeu pour choisir votre zone de départ.', 409, { code: 'dtc' });
		fail('Kube a été ouvert dans une autre fenêtre ou sur un autre appareil.', 409, { code: 'other_game' });
	}
}

// sev : gravité (1 = normale). Le poids de l'infraction est multiplié par la gravité, de 1/3 à 3 : dépasser la vitesse de 10 %
// (retard du réseau probable) compte peu, la dépasser 8 fois compte lourd.
// Le score baisse de moitié par semaine sans nouvelle infraction : un vieux décalage ne colle pas à un joueur.
const CHEAT_HALF_DAYS = 7;
export async function cheat(ctx, me, kind, detail, sev = 1) {
	const base = CHEAT_WEIGHT[kind] ?? 1, w = Math.max(1, Math.round(base * Math.max(1 / 3, Math.min(3, sev))));
	const age = await ctx.db.val('SELECT EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - MAX(created_at))) FROM cheat_log WHERE player_id = ?', [me.id]);
	const old = int(await ctx.db.val('SELECT cheat_score FROM players WHERE id = ?', [me.id]));
	const score = Math.round(old * (age === null ? 1 : 0.5 ** (Math.max(0, float(age)) / 86400 / CHEAT_HALF_DAYS))) + w;
	await ctx.db.q('INSERT INTO cheat_log (player_id, kind, detail, x, y, z) VALUES (?, ?, ?, ?, ?, ?)',
		[me.id, kind, mbSubstr(detail + (w !== base ? ` [poids ${w}]` : ''), 0, 200), me.px, me.py, me.pz]);
	await ctx.db.q('UPDATE players SET cheat_score = ? WHERE id = ?', [score, me.id]);
	const limit = int(cfg('anticheat_autoban', 0));
	if (limit > 0 && score >= limit) {
		await ctx.db.q('UPDATE players SET banned = 1 WHERE id = ?', [me.id]);
		await ctx.db.q('INSERT INTO cheat_log (player_id, kind, detail) VALUES (?, ?, ?)', [me.id, 'banni', `Bannissement automatique (score ${score})`]);
		publish({ t: 'kick', pid: me.id });   // temps réel coupé aussi, comme un bannissement par un admin
	}
}

// ------------------------------------------------------------------ jour du joueur et compteurs du jour
// jour du jeu : minuit heure de Paris, pour tout le monde (parisDay)
export const playerDay = () => parisDay();
// Les compteurs ne repartent que si le jour AVANCE : en alternant deux fuseaux éloignés, on ne change pas de « jour » à volonté.
export const dayPassed = (last, day) => last === null || last === undefined || last === '' || day > last;
export async function counters(ctx, me) {
	const day = playerDay(me);
	if (dayPassed(me.energy_day, day) && (startedToday(me) || me.start_day == null)) {
		me.energy_day = day; me.energy_used = 0; me.chests_day = 0; me.mk_day = 0;
		await ctx.db.q('UPDATE players SET energy_day = ?, energy_used = 0, chests_day = 0, mk_day = 0 WHERE id = ?', [day, me.id]);
	}
}
// Gants de terrassier : 25 actions de plus par jour et par niveau (1 à 3)
export async function energyCap(ctx, me) { return int((await gameCfg(ctx)).energy) + GLOVES_BONUS * int(itemsOf(me).gloves ?? 0); }
export async function energyLeft(ctx, me) { return Math.max(0, (await energyCap(ctx, me)) - int(me.energy_used)); }
// jauge du jeu (0 à POWER) d'après le compte du serveur ; un nouveau jour pas encore entamé est plein
// nouvelle partie lancée (jeu relancé, pas une reprise) d'une journée pas encore commencée : sa première position commence la
// journée (newStart, énergie remise à neuf) ; d'ici là, le jeu affiche déjà l'énergie du jour (affichage seulement : le compte du
// serveur, lui, n'est remis à neuf qu'au départ)
export const startPending = me => !me.is_admin && !startedToday(me) && me.start_day != null && !bool(me.resume_ok) && me.pos_at == null;
export async function energyShown(ctx, me) { return startPending(me) ? await energyCap(ctx, me) : await energyLeft(ctx, me); }
export async function energyPower(ctx, me) {
	if (startPending(me)) return POWER;
	if (dayPassed(me.energy_day, playerDay(me)) && (startedToday(me) || me.start_day == null)) return POWER;
	return Math.round((await energyLeft(ctx, me)) * POWER / (await energyCap(ctx, me)));
}

// ------------------------------------------------------------------ inventaire tenu par le serveur (players.inv : kube -> nombre)
// Prendre un kube ajoute le kube qui était vraiment dans la case, poser en retire un : un inventaire trafiqué dans le navigateur ne
// sert à rien. Les administrateurs gardent l'inventaire de leur navigateur. Inventaire : objet { kube: nombre }.
export const bagSize = me => [10, 20, 30, 50, 100, 150, 200][int(itemsOf(me).bag ?? 0)] ?? 10;
export async function invGet(ctx, me) {
	const inv = {};
	if (me.inv === null) {   // premier passage : on part de la sauvegarde
		const bag = bagSize(me), src = stateOf(me).inv;
		if (isObj(src)) for (const [k, n] of Object.entries(src)) if (int(k) > 0 && int(n) > 0) inv[int(k)] = Math.min(int(n), bag);
	} else {
		const src = jdec(me.inv, {});
		if (isObj(src)) for (const [k, n] of Object.entries(src)) if (int(n) > 0) inv[int(k)] = int(n);
	}
	// Bétonneuse Boch : chaque jour, le stock de kubes béton remonte à 3, 6, 10, 15 ou 25 selon le niveau
	const lv = itemsOf(me).beton ?? 0, day = playerDay(me);
	if (bool(lv) && dayPassed(me.beton_day, day)) {
		const n = BETON_DAILY[int(lv)] ?? 3;
		if ((inv[B_FIXED] ?? 0) < n) inv[B_FIXED] = n;
		me.beton_day = day;
		await ctx.db.q('UPDATE players SET beton_day = ? WHERE id = ?', [day, me.id]);
		await invPut(ctx, me, inv);
	} else if (me.inv === null) await invPut(ctx, me, inv);
	return inv;
}
export async function invPut(ctx, me, inv) {
	const clean = invOut(inv);
	me.inv = jenc(clean);
	await ctx.db.q('UPDATE players SET inv = ? WHERE id = ?', [me.inv, me.id]);
	await foundAdd(ctx, me, Object.keys(clean).map(Number));   // tout kube entré dans l'inventaire du serveur est « découvert »
}
// inventaire envoyé au jeu : seulement les kubes présents
export function invOut(inv) {
	const o = {};
	for (const [k, n] of Object.entries(inv)) if (n > 0) o[k] = n;
	return o;
}

// Kubes découverts (collection, récompenses, accès à Shinsekai) : tenus par le serveur. Première fois (NULL) : reconstitués à partir
// de ce que le serveur sait vraiment (inventaire + kubes que le joueur a posés). Le Coffre et le Dolmen ne comptent pas.
const collectable = k => Number.isInteger(k) && k > 0 && k <= B_SUPERJUMP && !NOT_COLLECTABLE.includes(k);
export async function foundGet(ctx, me) {
	if ((me.found ?? null) !== null) return vals(jdec(me.found, [])).map(int).filter(k => !NOT_COLLECTABLE.includes(k));
	const f = new Set();
	const inv = jdec(me.inv, {});
	if (isObj(inv)) for (const k of Object.keys(inv)) f.add(int(k));
	for (const [b] of await ctx.db.rows('SELECT DISTINCT block FROM edit_log WHERE player_id = ? AND block > 0', [me.id])) f.add(b);
	const list = [...f].filter(collectable).sort((a, b) => a - b);
	me.found = jenc(list);
	await ctx.db.q('UPDATE players SET found = ? WHERE id = ?', [me.found, me.id]);
	return list;
}
export async function foundAdd(ctx, me, kubes) {
	const list = await foundGet(ctx, me), have = new Set(list);
	const add = kubes.map(int).filter(k => collectable(k) && !have.has(k));
	if (!add.length) return;
	const all = [...new Set([...list, ...add])].sort((a, b) => a - b);
	me.found = jenc(all);
	await ctx.db.q('UPDATE players SET found = ?, kubes_found = ? WHERE id = ?', [me.found, all.length, me.id]);
}
// Zones découvertes (révélées en touchant un Dolmen, 5 x 5 zones autour) : tenues par le serveur (action « dolmen »).
export const discoveredGet = me => vals(jdec(me.discovered ?? null, [])).map(v => typeof v === 'string' ? v : String(v ?? ''));
export async function discoveredAdd(ctx, me, zx, zy) {
	const set = new Set(discoveredGet(me)), n = set.size;
	for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) set.add(`${zx + dx},${zy + dy}`);
	me.discovered = jenc([...set]);
	await ctx.db.q('UPDATE players SET discovered = ? WHERE id = ?', [me.discovered, me.id]);
	return set.size - n;
}
// zones que la carte du site montre à ce joueur : découvertes + la zone où il est (comme dans Flash, pas celles d'à côté) + zones de départ + zones louées
// par lui ou où il est invité
export async function mapZones(ctx, me) {
	const set = new Set(discoveredGet(me));
	if (me.px !== null) {
		// sa zone et les 8 autour (3 x 3)
		const zx = Math.floor(me.px / 32), zy = Math.floor(me.py / 32);
		for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) set.add(`${zx + dx},${zy + dy}`);
	}
	for (const [zx, zy] of START_ZONES) set.add(`${zx},${zy}`);
	const all = await rentalsAll(ctx);
	await myGroups(ctx, me, all);   // zones ouvertes à un de ses groupes
	for (const r of all)
		if (r.ownerId === me.id || invited(r, me)) set.add(`${r.zx},${r.zy}`);
	return set;
}

// ------------------------------------------------------------------ Dématérialisateur Tri-Chromé
export const dtcToday = () => parisDay();
// utilisations du jour : un jour enregistré égal ou « en avance » (fuseau changé) compte encore
export const dtcUsed = me => { const d = me.dtc_day ?? null; return d !== null && d >= dtcToday(me) ? int(me.dtc_n) : 0; };
export const dtcPrice = used => used < DTC_FREE ? 0 : (DTC_PAID[used - DTC_FREE] ?? null);   // null : plus aujourd'hui
export function dtcInfo(me) {
	const u = dtcUsed(me);
	return { used: u, free: DTC_FREE, max: DTC_FREE + DTC_PAID.length, price: dtcPrice(u) };
}
// zone quittée avec le Dématérialisateur : interdite comme départ, seulement le jour même (jour du joueur)
export const dtcLeftZone = me => (me.dtc_from ?? null) !== null && (me.dtc_day ?? null) === dtcToday(me) ? me.dtc_from : null;

// ------------------------------------------------------------------ lieux de départ
// reprise là où il s'était arrêté, le même jour, sans Dématérialisateur entre-temps (la première position arrive jusqu'à 2 s après
// le début de la partie : il a pu marcher ou courir un peu)
export function resumeNear(me, x, y) {
	return dtcLeftZone(me) === null && me.px !== null && bool(me.resume_ok) && Math.hypot(x - me.px, y - me.py) <= 8 + moveSpeed(me) * 2.5;
}
// lieux où une partie peut commencer : dernière position (le même jour), réveil du jour, zones de départ, zones louées (droit de dormir)
// startNear : distance au centre d'une île de départ (la vision des joueurs, game/vision.mjs, est plus stricte que le départ). Par défaut,
// là où le jeu cherche le sol (findStart) : les tuiles à sa distance de vue, et le début de sa marche. Avant : 600 kubes.
// le joueur a-t-il déjà joué aujourd'hui (jour du jeu, minuit heure de Paris) ? Une position reçue aujourd'hui : oui
// journée commencée : un vrai départ a eu lieu aujourd'hui (start_day). Une partie commencée la veille qui continue après minuit
// n'a pas encore commencé la journée : elle garde l'énergie de la veille, sans Eau Vital, jusqu'à un nouveau départ (jeu relancé)
export const startedToday = me => (me.start_day ?? null) === parisDay();
// déjà joué aujourd'hui (départ du jour fait) ; ancien compte sans start_day : d'après la dernière position reçue
export const playedToday = me => me.start_day != null ? startedToday(me) : me.pos_last != null && parisDay(tsSec(String(me.pos_last).slice(0, 19))) === parisDay();
// peut-il choisir un nouveau départ (menu « choisir ») ? Nouveau jour (pas encore joué), ou Dématérialisateur Tri-Chromé utilisé
export const canRestart = me => !!me.is_admin || me.px === null || !playedToday(me) || int(me.dtc_until) > time() || dtcLeftZone(me) !== null;
// repères de la carte (players.marks) : { death: {x, y, z, r, t}, night: {x, y, z, w, t}, dtc: {x, y, z, w, t} }
// (left : ancien repère unique, minuit ou DTC, encore lu par la carte)
export const marksOf = me => { const m = jdec(me.marks ?? null, {}); return isObj(m) ? m : {}; };
export async function setMark(ctx, me, k, v) {
	const m = marksOf(me); m[k] = v; me.marks = jenc(m);
	await ctx.db.q('UPDATE players SET marks = ? WHERE id = ?', [me.marks, me.id]);
}
// vrai départ d'une partie (pas une reprise) : le premier du jour commence la journée (énergie, Eau Vital) ; la dernière position
// de la veille devient le repère « avant minuit » de la carte
export async function newStart(ctx, me) {
	if (startedToday(me)) return;
	if (me.px !== null && me.pos_last != null && me.start_day != null)
		await setMark(ctx, me, 'night', { x: Math.round(me.px * 10) / 10, y: Math.round(me.py * 10) / 10, z: Math.round(float(me.pz)), w: 'minuit', t: tsSec(String(me.pos_last).slice(0, 19)) * 1000 });
	me.start_day = parisDay();
	await ctx.db.q('UPDATE players SET start_day = ? WHERE id = ?', [me.start_day, me.id]);
	await counters(ctx, me);
}
export async function startAllowed(ctx, me, x, y, startNear = null) {
	// zone louée : à 24 kubes de son centre, et pour un départ (pas la vision, plus stricte), la marche avant la première position
	// (le jeu pose le joueur sur la terre la plus proche dans la zone quand son centre est dans l'eau)
	const rentNear = 24 + (startNear === null ? startSlack(me) : 0);
	startNear ??= visRadius(Math.max(16, int((await gameCfg(ctx)).viewdist) || 96)) - GLASS_BONUS + 24 + startSlack(me);
	const near = (ax, ay, d) => Math.hypot(x - ax, y - ay) <= d;
	const g = jdec(me.tp_grant, null);   // téléportation accordée par l'administration : toujours permise
	if (Array.isArray(g) && bool(g) && near(float(g[0]) * 32 + 16, float(g[1]) * 32 + 16, 40)) return true;
	if (resumeNear(me, x, y)) return true;
	const from = dtcLeftZone(me);   // zone quittée avec le Dématérialisateur, tant que le nouveau départ n'est pas choisi
	const ds = dayStartOf(me);
	if (from === null && ds && wakeToday(me, ds) && near(float(ds.x), float(ds.y), startSlack(me))) return true;
	let nfound = null;
	// zones de départ : nouvelle partie (pas encore de position, ou nouveau jour), sinon seulement après un Dématérialisateur
	const fresh = !!me.is_admin || me.px === null || !playedToday(me);
	const dtc = !fresh && (int(me.dtc_until) > time() || from !== null);
	for (const [zx, zy, need] of START_ZONES) {
		if (!near(zx * 32 + 16, zy * 32 + 16, startNear)) continue;
		if (!fresh && !dtc) { ctx.flags.start_needs_dtc = true; continue; }   // checkMove : retour à la dernière position, sans note
		if (need && !me.is_admin) { nfound ??= (await foundGet(ctx, me)).length; if (nfound < need) continue; }   // Shinsekai : 40 kubes découverts
		if (dtc) ctx.flags.dtc_spent = true;   // checkMove retire l'autorisation quand la partie commence vraiment
		return true;
	}
	const all = await rentalsAll(ctx);
	await myGroups(ctx, me, all);
	for (const r of all) {
		const ok = r.ownerId === me.id || rentalRight(r, me, 'sleep');   // droit de dormir : donné à lui, à un de ses groupes, ou à « Mes amis »
		if (!ok || !near(r.zx * 32 + 16, r.zy * 32 + 16, rentNear)) continue;
		if (!fresh && !dtc) { ctx.flags.start_needs_dtc = true; continue; }   // journée commencée, sans Dématérialisateur
		if (dtc || from !== null) ctx.flags.dtc_spent = true;
		return true;
	}
	return false;
}

// ------------------------------------------------------------------ déplacements
// Compteurs des déplacements : dans la ligne du joueur (colonnes ac_*, safe_*), pas dans la session. acSet ne change que me :
// « poll » les écrit tous avec la position, en une seule requête (acCols).
export const acGet = (me, k) => float(me['ac_' + k] ?? 0);
export const acSet = (me, k, v) => { me['ac_' + k] = v; };
export function acCols(me) {
	return ['ac_air = ?, ac_swim = ?, ac_carry = ?, ac_in = ?, ac_wb = ?, safe_x = ?, safe_y = ?, safe_z = ?',
		[Math.trunc(Math.min(100, acGet(me, 'air'))), acGet(me, 'swim'), acGet(me, 'carry'), Math.trunc(acGet(me, 'in')), acGet(me, 'wb'), me.safe_x ?? null, me.safe_y ?? null, me.safe_z ?? null]];
}
// Vitesse : une réserve de kubes (ac_carry) se remplit à la vitesse maximale du joueur et se vide de la distance parcourue. Elle vaut
// au plus MOVE_BANK secondes de déplacement : un retard du réseau se rattrape, mais personne ne va plus vite que le jeu ne le permet.
export const moveSpeed = me => WALK * (RUN[int(itemsOf(me).baskets ?? 0)] ?? 4) * SQRT2 * 1.03;
// distance à laquelle chercher le kube Ressort d'un saut : on avance en l'air pendant la montée (0,6 s, + marge) ; à 3 kubes
// seulement, un escalier de Ressorts monté en courant était pris pour un vol (2026-12-13, signalé par un joueur)
const springReach = me => Math.ceil(3 + moveSpeed(me) * 0.7);
// Super Ressort : montée de 0,83 s
const superReach = me => Math.ceil(3 + moveSpeed(me) * 0.95);
// Pris trop vite (vraie triche, pas un Téléport ni un Ressort) : la réserve tombe à MOVE_CAUGHT secondes. Sans ça, remis en arrière
// mais réserve pleine, un jeu modifié repartait aussitôt en accéléré : en enchaînant, il allait aussi vite que le plafond du serveur.
// Une seconde reste pour qu'un retard du réseau juste après ne compte pas comme une nouvelle triche ; un joueur normal n'est jamais pris.
const MOVE_CAUGHT = 1.0;
// nage : WALK x 0,3 x (1 + Palmes, 3 au plus), en diagonale, + 15 % de marge
const SWIM_BANK = 3.0, SWIM_DEBT = 5.0, WB_NONE = -1000;
export const swimSpeed = me => WALK * 0.3 * (1 + Math.min(3, int(itemsOf(me).fins ?? 0))) * SQRT2 * 1.03 * 1.15;
// Connexion au temps réel avec un jeton signé (d : son contenu) : vaut-il encore ? Pas s'il a été banni depuis, n'est plus admin alors que
// le jeton le dit, ou a ouvert une autre partie (le musée a son propre jeton, sans partie)
export async function rtAllowed(d) {
	const ctx = new Ctx({}, null);
	try {
		const p = await ctx.db.one('SELECT banned, is_admin, play_token FROM players WHERE id = ?', [int(d.pid)]);
		if (p && !bool(p.is_admin) && await maintenanceGet(ctx)) return false;
		return !!p && !bool(p.banned) && (!(d.inv || d.admin) || bool(p.is_admin)) && (d.w === 'museum' || (p.play_token ?? '') === String(d.play ?? ''));
	} finally {
		await ctx.close();
	}
}
// Le temps réel (realtime.mjs, speedOk) fait le même calcul sur chaque position reçue (~10 par seconde), avec une réserve de 2 s
// seulement : il signale ici un joueur trop rapide (r : { pid, play, x, y, d, t, max, v }), remis en arrière en 1 à 2 s.
export async function rtTooFast(r) {
	const ctx = new Ctx({}, null);
	try {
		if (!(await ctx.db.val('SELECT 1 FROM players WHERE id = ?', [r.pid]))) return;
		if (!(await ctx.lock('kube_p' + r.pid))) return;
		const me = await ctx.db.one('SELECT * FROM players WHERE id = ?', [r.pid]);
		// partie encore ouverte (même jeton de partie) ; vitesse du temps réel à jour (sinon : Baskets achetées depuis la dernière
		// position, il l'apprendra à la suivante). Un admin n'est contrôlé qu'en test de l'anti-triche (jeton sans « admin »).
		if (!me || bool(me.banned) || me.pos_at === null || (me.play_token ?? '') !== String(r.play ?? '')) return;
		if (r.k === 'nage') {   // loin de la terre : sd kubes depuis l'eau, plus que la nage du jeu
			const { x, y, z } = r, max = SWIM_MAX * (bool(itemsOf(me).swimsuit) ? 2 : 1) * 1.15 + 5;
			if (!(r.sd > max)) return;   // Slip acheté depuis la dernière position : le temps réel ne le savait pas encore
			// de la terre tout près (à côté, jusqu'à 3 niveaux plus bas) : le temps réel s'est trompé
			const cells = [];
			for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let k = Math.max(0, Math.floor(z) - 3); k <= Math.min(31, Math.floor(z) + 1); k++)
				cells.push([Math.floor(x) + dx, Math.floor(y) + dy, k]);
			for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== 0 && b !== B_WATER) return;
			// un Ressort à portée : un rebond (le jeu rend alors le souffle)
			if (await springBelow(ctx, me, x, y, z, 14)) return;
			await cheat(ctx, me, 'nage', `Temps réel : ${fmt(r.sd, 1)} kubes loin de la terre, maximum ${fmt(max, 1)} (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`, (r.sd / max - 1) * 4);
			const [fx, fy, fz] = safePos(me);   // dernier sol touché
			publish({ t: 'fix', pid: me.id, x: fx, y: fy, z: fz });
			return;
		}
		if (r.k === 'vol') {   // en l'air trop longtemps (air, s), trop haut (rise, kubes) ou trop loin de la terre (ad, kubes)
			const { x, y, z } = r;
			// pas un vol : Ressort en dessous (rebonds, escalier de Ressorts), sol juste sous les pieds. (L'eau n'excuse rien : un
			// nageur est à la surface, pieds sur une hauteur entière, et ses sauts hors de l'eau sont courts.)
			if (await springBelow(ctx, me, x, y, z, 14)) return;
			const cells = [];
			for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let k = Math.floor(z - 1.1); k <= Math.floor(z - 0.01); k++)
				if (k >= 0 && k <= 31) cells.push([Math.floor(x) + dx, Math.floor(y) + dy, k]);
			for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== 0 && b !== B_WATER) return;
			await cheat(ctx, me, 'vol', r.ad > 0
				? `Temps réel : ${fmt(r.ad, 0)} kubes en l'air depuis la terre, maximum ${fmt(r.admax ?? 0, 0)} (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`
				: r.fall < r.need - 0.5
				? `Temps réel : ne retombe pas (${fmt(r.fall, 1)} kube de chute au lieu de ${fmt(r.need, 0)} au moins, ${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`
				: r.up > 1.35
				? `Temps réel : monte depuis ${fmt(r.up, 1)} s sans appui (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`
				: r.rise > 10
				? `Temps réel : monté de ${fmt(r.rise, 0)} kubes sans appui (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`
				: `Temps réel : en l'air sans appui depuis ${fmt(r.air, 1)} s (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`);
			const [fx, fy, fz] = safePos(me);   // dernier sol touché
			publish({ t: 'fix', pid: me.id, x: fx, y: fy, z: fz });
			return;
		}
		const v = moveSpeed(me);
		if (r.v < v - 0.01 || r.d <= r.max) return;
		// gravité : la vitesse sur la mesure, rapportée à la vitesse maximale (2 fois trop vite : poids normal)
		await cheat(ctx, me, 'vitesse', `Temps réel : ${fmt(r.d, 0)} kubes en ${fmt(r.t, 1)} s (maximum ${fmt(r.max, 0)})`, r.d / Math.max(0.05, r.t) / v - 1);
		// comme une position prise trop vite : peu de réserve pour la suite, retour à la dernière position acceptée
		await ctx.db.q('UPDATE players SET ac_carry = LEAST(ac_carry, ?) WHERE id = ?', [v * MOVE_CAUGHT, me.id]);
		publish({ t: 'fix', pid: me.id, x: float(me.px), y: float(me.py), z: float(me.pz) });
	} finally {
		await ctx.close();
	}
}
function movePay(me, d, dt) {
	const v = moveSpeed(me);
	const bank = Math.min(v * MOVE_BANK, acGet(me, 'carry') + v * dt);
	const ok = bank - d >= -Math.max(MOVE_DEBT, -acGet(me, 'carry'));   // réserve déjà négative (claimTake) : elle ne descend pas plus bas
	acSet(me, 'carry', ok ? bank - d : bank);
	return ok;
}
const solid = b => b !== 0 && b !== B_WATER;

// Loin de la terre : nage et vol comptés ensemble, depuis le dernier vrai sol (un kube qui n'est pas de l'eau, à côté ou jusqu'à
// 3 niveaux plus bas). Trop : retour au dernier sol touché (safe_*), jamais à l'endroit atteint.
// arrived : arrivée par un Téléport, un réveil... : la distance depuis la position d'avant ne compte pas
// polled : position du polling (toutes les 2 s) ; avec un kube posé ou pris, bien plus souvent, le temps en l'air n'est pas compté
async function checkOffland(ctx, me, x, y, z, arrived, polled = true) {
	const cx = Math.floor(x), cy = Math.floor(y), zf = Math.floor(z + 0.01);
	const cells = [];
	for (let k = Math.max(0, zf - 3); k <= Math.min(31, zf + 1); k++) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) cells.push([cx + dx, cy + dy, k]);
	let land = false, ground = false, water = zf <= 3;
	for (const [key, b] of await worldBlocks(ctx, cells)) {
		if (solid(b)) { land = true; if (+key.slice(key.lastIndexOf(',') + 1) === zf - 1) ground = true; }
		else if (b === B_WATER) water = true;
	}
	if (land) {
		acSet(me, 'air', 0); acSet(me, 'swim', 0);
		if (ground || me.safe_x === null) { me.safe_x = x; me.safe_y = y; me.safe_z = z; }
		return null;
	}
	// Ressort en dessous (rebonds sans fin, même sans jouer ; escalier de Ressorts) : un appui, comme pour le relais. Un rebond
	// monte bien plus haut que les 3 niveaux regardés sous les pieds. Et comme tout kube qui n'est pas de l'eau, il rend le souffle
	// dans le jeu : la nage repart de zéro (sinon, un rebond depuis l'eau, en vol à la vitesse de course au-dessus de la mer, était
	// compté comme de la nage : « Trop vite dans l'eau », 2026-12-18)
	if (await springBelow(ctx, me, x, y, z, 14)) { acSet(me, 'air', 0); acSet(me, 'swim', 0); return null; }
	if (arrived || me.px === null) return null;
	// terre touchée en chemin, entre les deux positions (case du trajet ou ses 4 voisines) : le compte repart de zéro
	const px = me.px, py = me.py, pz = me.pz;
	const d = Math.hypot(x - px, y - py);
	if (d < 0.05 && Math.abs(z - pz) < 0.05) return null;
	const n = Math.min(48, Math.ceil(d)), lo = Math.max(0, Math.floor(Math.min(z, pz) + 0.01) - 3), hi = Math.min(31, Math.floor(Math.max(z, pz) + 0.01) + 1);
	const path = new Map();
	for (let i = 0; i <= n; i++) {
		const sx = Math.floor(px + (x - px) * (n ? i / n : 1)), sy = Math.floor(py + (y - py) * (n ? i / n : 1));
		for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]])
			for (let k = lo; k <= hi; k++) path.set(`${sx + dx},${sy + dy},${k}`, [sx + dx, sy + dy, k]);
	}
	for (const b of (await worldBlocks(ctx, [...path.values()])).values()) if (solid(b)) { acSet(me, 'air', 0); acSet(me, 'swim', 0); return null; }
	// vitesse dans l'eau : le jeu fait nager à 30 % de la marche (x2 à x4 avec les Palmes), même pendant un saut hors de l'eau, et
	// sans course. Réserve (ac_wb) comme sur la terre : SWIM_BANK secondes de nage, pour les retards du réseau. Le premier passage dans
	// l'eau après la terre est libre (saut ou chute depuis la côte, à la vitesse de course) ; WB_NONE = pas encore dans l'eau (la
	// réserve elle-même peut être un peu négative : petite dette permise)
	let wb = acGet(me, 'swim') <= 0 ? WB_NONE : acGet(me, 'wb');
	if (water) {
		const vs = swimSpeed(me);
		if (wb <= WB_NONE) {
			// plongeon (premier passage dans l'eau après la terre) : à la vitesse de course au plus, sans la réserve de la terre.
			// Une seconde de plus pour les retards du réseau
			const wdt = me._dt ?? 2, dmax = moveSpeed(me) * (wdt + 1) + MOVE_DEBT;
			if (d > dmax) {
				acSet(me, 'swim', 0); acSet(me, 'air', 0); acSet(me, 'wb', WB_NONE);
				acSet(me, 'carry', Math.min(acGet(me, 'carry'), moveSpeed(me) * MOVE_CAUGHT));
				await cheat(ctx, me, 'nage', `Plongeon trop rapide : ${fmt(d, 0)} kubes en ${fmt(wdt, 1)} s, maximum ${fmt(dmax, 0)} (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`, (d / dmax - 1) * 2);
				return safePos(me);
			}
			wb = vs * SWIM_BANK;
		}
		else {
			wb = Math.min(vs * SWIM_BANK, wb + vs * (me._dt ?? 2)) - d;
			if (wb < -SWIM_DEBT) {
				acSet(me, 'swim', 0); acSet(me, 'air', 0); acSet(me, 'wb', WB_NONE);
				acSet(me, 'carry', Math.min(acGet(me, 'carry'), moveSpeed(me) * MOVE_CAUGHT));
				await cheat(ctx, me, 'nage', `Trop vite dans l'eau : ${fmt(d, 0)} kubes en ${fmt(me._dt ?? 2, 1)} s, ${fmt(vs, 1)} kubes/s au plus (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`, (d / Math.max(1, vs * (me._dt ?? 2) + SWIM_DEBT) - 1) * 2);
				return safePos(me);
			}
		}
	}
	acSet(me, 'wb', wb);
	const swim = acGet(me, 'swim') + d;
	const air = acGet(me, 'air') + (polled && !water && (d > 1 || z - pz > 0.5) ? 1 : 0);
	const max = SWIM_MAX * (bool(itemsOf(me).swimsuit) ? 2 : 1) * 1.15 + 5 + (air ? moveSpeed(me) / SQRT2 * AIR_LEAP : 0);
	acSet(me, 'swim', swim); acSet(me, 'air', air);
	// la distance se mesure entre deux positions, mal près des côtes (terre cherchée seulement dans les 3 x 3 cases autour) :
	// 15 % de marge avant de remettre le joueur sur la terre
	if (swim <= max * 1.15 && air < AIR_POLLS) return null;
	acSet(me, 'swim', 0); acSet(me, 'air', 0);
	if (air >= AIR_POLLS) await cheat(ctx, me, 'vol', `En l'air sans appui depuis plus de ${AIR_POLLS * 2 - 2} s (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`);
	else await cheat(ctx, me, 'nage', `${fmt(swim, 0)} kubes loin de la terre, maximum ${fmt(max, 0)} (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`, (swim / max - 1) * 4);
	return safePos(me);
}
// dernier sol touché, sinon le réveil du jour, sinon la dernière position
function safePos(me) {
	if ((me.safe_x ?? null) !== null) return [float(me.safe_x), float(me.safe_y), float(me.safe_z)];
	const d = dayStartOf(me);
	return d ? [float(d.x), float(d.y), float(d.z)] : [float(me.px), float(me.py), float(me.pz)];
}

// Traverser les murs : un joueur dont la case des pieds ET celle de la tête sont occupées est dans la matière. Deux positions de suite
// (4 s) : remis au-dessus, sur la colonne. Une seule ne suffit pas (un kube posé par un autre juste sur lui, un décalage d'affichage).
async function checkInside(ctx, me, x, y, z) {
	if (acExempt(me) || me.pz === null) return null;
	const cx = Math.floor(x), cy = Math.floor(y), f = Math.floor(z + 0.01);
	if (f < 1 || f > 30) { acSet(me, 'in', 0); return null; }
	const w = await worldBlocks(ctx, [[cx, cy, f], [cx, cy, f + 1]]);
	if (!solid(w.get(`${cx},${cy},${f}`)) || !solid(w.get(`${cx},${cy},${f + 1}`))) { acSet(me, 'in', 0); return null; }
	if (acGet(me, 'in') < 1) { acSet(me, 'in', 1); return null; }
	acSet(me, 'in', 0);
	await cheat(ctx, me, 'mur', `Dans les kubes (pieds et tête) deux fois de suite (${Math.trunc(x)}, ${Math.trunc(y)}, z = ${fmt(z, 1)})`);
	// remis au-dessus : première place libre (2 cases vides) dans la colonne
	const col = [];
	for (let k = f; k <= 31; k++) col.push([cx, cy, k]);
	const c = await worldBlocks(ctx, col);
	for (let k = f + 1; k <= 31; k++) if (!solid(c.get(`${cx},${cy},${k}`)) && (k === 31 || !solid(c.get(`${cx},${cy},${k + 1}`)))) return [x, y, k];
	return [x, y, 32];   // colonne pleine jusqu'en haut : debout dessus
}

// le joueur (pieds à z) est debout sur une colonne pleine qui va de sa hauteur d'avant (from) jusqu'à ses pieds, dans sa case ou une
// des 8 autour (« ascenseur » : poser un kube sur soi pousse le joueur au-dessus de la colonne, comme dans l'original)
async function onColumn(ctx, x, y, from, z) {
	const top = Math.floor(z + 0.01) - 1, bot = Math.max(1, Math.floor(from + 0.01));
	if (top < bot || top - bot > 31) return false;
	const cells = [];
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let k = bot; k <= top; k++) cells.push([Math.floor(x) + dx, Math.floor(y) + dy, k]);
	const w = await worldBlocks(ctx, cells);
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
		const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy;
		let full = true;
		for (let k = bot; k <= top && full; k++) { const b = w.get(`${cx},${cy},${k}`); if (b === 0 || b === B_WATER) full = false; }
		if (full) return true;
	}
	return false;
}

// un kube (eau comprise) entre les anciens pieds et les nouveaux, dans la case du joueur ou une des 8 autour : il est passé
// À TRAVERS le terrain (remis en haut de la colonne par le jeu), pas dans l'air. L'eau compte : dans le jeu on se tient sur l'eau
// comme sur un kube, et un joueur qui creuse au fond d'un lac profond est posé d'un coup à la surface (des faux « vol »)
async function throughGround(ctx, x, y, from, z) {
	const bot = Math.floor(from + 0.01) + 1, top = Math.floor(z + 0.01) - 1;
	if (top < bot) return false;
	const cells = [];
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let k = Math.max(1, bot); k <= Math.min(31, top); k++) cells.push([Math.floor(x) + dx, Math.floor(y) + dy, k]);
	for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== 0 && b !== B_WATER) return true;
	return false;
}

// position reçue en direct (toutes les 2 s) : null si acceptée, sinon la position où remettre le joueur
// tp : dernier point d'arrivée d'un kube Téléport depuis la position précédente (envoyé par le jeu), ou null
export async function checkPosition(ctx, me, x, y, z, tp = null) {
	if (acExempt(me)) return null;
	// admin en test : sa première position est acceptée où qu'elle soit (un admin commence où il veut)
	if (me.is_admin && me.pos_at === null) {
		acSet(me, 'carry', moveSpeed(me) * MOVE_BANK); acSet(me, 'swim', 0); acSet(me, 'air', 0); acSet(me, 'in', 0);
		me.safe_x = me.safe_y = me.safe_z = null;
		return null;
	}
	const first = me.pos_at === null;
	const { fix, arrived } = await checkMove(ctx, me, x, y, z, tp);
	if (fix) return fix;
	if (first && arrived) { acSet(me, 'in', 0); return checkOffland(ctx, me, x, y, z, true); }   // nouveau départ
	return (await checkOffland(ctx, me, x, y, z, arrived)) ?? checkInside(ctx, me, x, y, z);
}
const FOREST = [-1 * 32 + 16.5, -3 * 32 + 16.5, 31];   // Forêt d'Automne
// arrived : la position ne vient pas d'un déplacement normal (départ, Téléport, réveil...)
async function checkMove(ctx, me, x, y, z, tp) {
	const done = (fix, arrived = false) => ({ fix, arrived });
	if (z > SKY_MAX) {
		await cheat(ctx, me, 'plafond', `Plus haut qu'aucun saut (z = ${fmt(z, 1)}, maximum ${SKY_MAX})`);
		return done(me.px === null ? [...FOREST] : [me.px, me.py, Math.min(SKY_MAX, me.pz)]);
	}
	const last = me.pos_at ?? me.pos_last ?? null;
	// (sans minimum : 0,05 s offertes à chaque position, un jeu modifié en envoyait 100 par seconde et allait 5 fois trop vite)
	const dt = last === null ? 60 : Math.max(0, Math.min(60, Date.now() / 1000 - tsExact(last)));
	me._dt = dt;   // pour la vitesse dans l'eau (checkOffland)
	// début de partie : seulement depuis un lieu autorisé
	if (me.pos_at === null) {
		// même jour, là où il s'était arrêté : la suite du même déplacement (recharger la page ne redonne ni distance ni souffle)
		if (resumeNear(me, x, y)) {
			const ok = movePay(me, Math.hypot(x - me.px, y - me.py), dt);
			// sans réveil noté : Dématérialisateur vers une zone louée le même jour (le menu « choisir » a effacé le réveil et placé le
			// joueur au centre de la zone, sa première position passe donc pour une reprise). Noté ici, sinon le jeu réveillait le noyé
			// au point choisi et le serveur prenait ce saut pour de la vitesse : renvoyé où il s'était noyé, souffle plein (2026-12-15)
			if (!dayStartOf(me)) await setWake(ctx, me, ...(ok ? [x, y, z] : [me.px, me.py, me.pz]));
			return done(ok ? null : [me.px, me.py, me.pz]);
		}
		// départ accepté : l'autorisation du Dématérialisateur et la zone quittée sont consommées
		if (await startAllowed(ctx, me, x, y)) {
			if (ctx.flags.dtc_spent || me.dtc_from !== null) await ctx.db.q('UPDATE players SET dtc_until = 0, dtc_from = NULL WHERE id = ?', [me.id]);
			acSet(me, 'carry', moveSpeed(me) * MOVE_BANK); acSet(me, 'swim', 0); acSet(me, 'air', 0);
			me.safe_x = me.safe_y = me.safe_z = null;
			const anew = !startedToday(me) || ctx.flags.dtc_spent || !dayStartOf(me);   // pas une suite de la journée
			await newStart(ctx, me);
			if (anew) await setWake(ctx, me, x, y, z);
			return done(null, true);
		}
		// Dématérialisateur pas encore suivi d'un nouveau départ : on arrive sur une île de départ
		if (dtcLeftZone(me) !== null) { await newStart(ctx, me); const [zx, zy] = START_ZONES[0], p = [zx * 32 + 16.5, zy * 32 + 16.5, 31]; await setWake(ctx, me, ...p); return done(p); }
		// zone de départ le même jour sans DTC : on reprend simplement à la dernière position
		if (ctx.flags.start_needs_dtc) {
			const back = [float(me.px), float(me.py), float(me.pz)];
			if (!dayStartOf(me)) await setWake(ctx, me, ...back);   // zone louée choisie dans le menu, quittée trop vite : réveil quand même
			return done(back);
		}
		// nouveau jour, mais le jeu a repris la position de la veille (page rechargée juste après le choix de la zone) : pas une
		// triche, il va à la zone qu'il vient de choisir (réveil du jour)
		const ds = dayStartOf(me);
		const old = me.px !== null && !bool(me.resume_ok) && Math.hypot(x - me.px, y - me.py) <= 8 + moveSpeed(me) * 2.5;
		if (old) { const back = ds && await startAllowed(ctx, me, float(ds.x), float(ds.y)) ? [float(ds.x), float(ds.y), float(ds.z)] : [...FOREST]; await newStart(ctx, me); await setWake(ctx, me, ...back); return done(back); }
		await cheat(ctx, me, 'depart', `Partie commencée à un endroit non autorisé (${Math.trunc(x)}, ${Math.trunc(y)})`);
		// la dernière position si on peut la reprendre (même jour), sinon la Forêt d'Automne
		if (me.px === null || !bool(me.resume_ok)) { await newStart(ctx, me); await setWake(ctx, me, ...FOREST); return done([...FOREST]); }
		return done([me.px, me.py, me.pz]);
	}
	const px = me.px, py = me.py, pz = me.pz;
	const dh = Math.hypot(x - px, y - py), dz = z - pz;
	const max = moveSpeed(me) * dt + MOVE_DEBT + Math.max(0, acGet(me, 'carry'));   // au plus, pour les cas particuliers et la note
	// réveil après noyade / lave : le joueur a pu marcher depuis
	const step = moveSpeed(me) * dt + MOVE_DEBT;
	const wake = dayStartOf(me);
	if (wake && dh > step && Math.hypot(x - float(wake.x), y - float(wake.y)) <= step + startSlack(me)) {
		await ctx.db.q('UPDATE players SET st_drown = st_drown + 1 WHERE id = ?', [me.id]);   // réveil : noyade (ou lave) comptée par le serveur
		// le jeu a rendu tout le souffle : la nage comptée avant la noyade ne compte plus (réveil au bord de l'eau, ou dans l'eau d'une
		// zone louée : sinon, renvoyé au dernier sol après quelques kubes de nage)
		acSet(me, 'swim', 0); acSet(me, 'air', 0); acSet(me, 'wb', WB_NONE);
		return done(null, true);
	}
	const fast = !movePay(me, dh, dt);
	if (!fast && dz <= dh + 8) return done(null);
	// raisons légitimes d'un grand déplacement
	if (await tpReach(ctx, me, x, y, z, dt)) return done(null, true);   // arrivée sur un kube Téléport
	// téléport pris entre deux positions : un kube Téléport au point d'arrivée annoncé, à portée de téléports, puis un chemin normal
	if (tp && tp.length >= 3) {
		const [tx, ty, tz] = tp;
		if (Math.hypot(x - tx, y - ty) <= max && z - tz <= Math.hypot(x - tx, y - ty) + 8 && await tpReach(ctx, me, tx, ty, tz, dt)) return done(null, true);
	}
	if (dz > 0 && !fast && (await blockNear(ctx, B_JUMP, px, py, pz, 2, 2, 1) || await blockNear(ctx, B_SUPERJUMP, px, py, pz, 2, 2, 1))) return done(null);   // kube Ressort
	// Ressort pris entre deux positions : il est alors sous le joueur, quelques niveaux plus bas
	if (dz > 0 && !fast && await springBelow(ctx, me, x, y, z, 12)) return done(null);
	// Ressorts posés par le joueur juste avant (encore là ou déjà repris) : il a bien sauté dessus. Plusieurs à la suite (posés en
	// l'air au-dessus du précédent) : chacun doit être à portée du saut d'avant (ses pieds sur le Ressort), et relance d'au plus
	// SPRING_UP kubes (SUPER_UP pour un Super Ressort). Seulement ceux posés sur son chemin (près de l'arrivée, à la distance
	// parcourue près) ; le même Ressort posé plusieurs fois ne compte qu'une fois
	if (dz > 0 && !fast) {
		let top = pz + CLAIM_UP;   // un saut ordinaire
		const seen = new Map();
		for (const s of await springsPlaced(ctx, me, x, y, dh)) seen.set(s.z + ',' + s.up, s);
		for (const s of [...seen.values()].sort((a, b) => a.z - b.z))
			if (s.z + 1 <= top + 0.01) top = Math.max(top, s.z + 1 + s.up);
		if (z <= top) return done(null);
	}
	// « ascenseur » : debout sur une colonne pleine qui monte depuis son ancienne hauteur
	if (dz > 0 && !fast && await onColumn(ctx, x, y, pz, z)) return done(null);
	// le serveur croyait le joueur sous le terrain (sous une île, dans une grotte) et le jeu l'a remis en haut de la colonne : monter
	// À TRAVERS des kubes pleins n'est pas voler (un vol monte dans l'air). Sans ça : remis en bas, repoussé en haut, en boucle.
	if (dz > 0 && !fast && await throughGround(ctx, x, y, pz, z)) return done(null);
	const g = jdec(me.tp_grant, null);
	if (Array.isArray(g) && bool(g) && Math.floor(x / 32) === float(g[0]) && Math.floor(y / 32) === float(g[1])) {
		await ctx.db.q('UPDATE players SET tp_grant = NULL WHERE id = ?', [me.id]);
		return done(null, true);
	}
	if (fast) {
		acSet(me, 'carry', Math.min(acGet(me, 'carry'), moveSpeed(me) * MOVE_CAUGHT));
		await cheat(ctx, me, 'vitesse', `${fmt(dh, 0)} kubes en ${fmt(dt, 1)} s (maximum ${fmt(max, 0)})`, (dh / Math.max(1, max) - 1) * 2);
	}
	else await cheat(ctx, me, 'vol', `Montée de ${fmt(dz, 1)} kubes en ${fmt(dt, 1)} s sans Ressort`);
	return done([px, py, pz]);
}
