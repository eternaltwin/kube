// Location de zones 32 x 32 : louer, prolonger, droits donnés aux autres joueurs, exil (mégakube de 27 Téléports).
import { fail } from '../core/context.mjs';
import { jdec, jenc, int, bool, isObj, vals, trim, str, mbSubstr, tsSec, time, ymdhis } from '../core/values.mjs';
import { EXILE_REACH, B_TELEPORT, SECRET_NONE, SECRET_PROFILE, SECRET_ALL } from '../game/constants.mjs';
import { activeRental, rentalRight, rentNear, canRent, rentalsAll, rentalsFor, isPublicZone, exileReachOk, exileOrphans, zoneAllows, myGroups, FRIENDS, GROUP_RE } from '../game/zones.mjs';
import { specialOk, worldBlocks, writeBlock, forgetUndo } from '../game/world.mjs';
import { playCheck, actPos } from '../game/anticheat.mjs';
import { needMeLocked, needMember, lockWorld, addTokens, rewardPoints } from '../game/players.mjs';
import { rentSpan, rentClose } from '../game/rentlog.mjs';
import { gameCfg, rentOffers } from '../game/settings.mjs';
import { friendsOn, friendIds, refreshFriends, FRESH_PAGE } from '../game/friends.mjs';

// nouvelle location (ou exil) d'une zone : la ligne d'une ancienne location d'un AUTRE joueur, finie, est remise à neuf (nom,
// description, droits, photo, secret) ; prolonger sa propre zone garde tout
// une zone obtenue est d'abord cachée de la fiche publique (secret = 1, SECRET_PROFILE) ; le locataire choisit ensuite (louer, meszones)
const RENT_UPSERT = `INSERT INTO rentals (zx, zy, player_id, until, exile, end_day, secret) VALUES (?, ?, ?, ?, ?, ?, 1)
	ON CONFLICT (zx, zy) DO UPDATE SET until = EXCLUDED.until,
		exile = CASE WHEN EXCLUDED.exile = 1 THEN 1 WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.exile ELSE 0 END,
		name = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.name ELSE '' END,
		descr = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.descr ELSE '' END,
		rights = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.rights ELSE NULL END,
		secret = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.secret ELSE 1 END,
		photo_id = CASE WHEN rentals.player_id = EXCLUDED.player_id THEN rentals.photo_id ELSE NULL END,
		end_day = EXCLUDED.end_day,
		player_id = EXCLUDED.player_id`;

// date de fin + n mois (comme strtotime('+n month') : le 31 janvier + 1 mois tombe début mars)
function addMonths(sec, n) {
	const d = new Date(sec * 1000);
	d.setUTCMonth(d.getUTCMonth() + n);
	return Math.floor(d.getTime() / 1000);
}

// limites de location (réglages du jeu rent_*) : un nouveau joueur (moins de rent_pts points de récompenses) loue ou prolonge au plus
// rent_new_days jours à l'avance et a au plus rent_new_zones zones en même temps ; tout le monde : rent_max_days jours à l'avance au plus.
// Les admins n'ont pas de limite. owner : le locataire (pas le gérant qui prolonge pour lui) ; newZone : zone qu'il n'a pas encore ;
// self : c'est lui qui paie (sinon un gérant). Les locations déjà payées ne changent pas.
async function rentLimits(ctx, owner, zx, zy, until, newZone, self) {
	if (owner.is_admin) return;
	const c = await gameCfg(ctx), need = int(c.rent_pts), pts = rewardPoints(owner), isNew = pts < need;
	const days = isNew ? int(c.rent_new_days) : int(c.rent_max_days);
	if (until > time() + days * 86400 + 60) {
		if (!isNew) fail(`Une zone ne se loue pas plus de ${days} jours à l'avance.`);
		fail(self ? `Nouveau joueur : une zone se loue ou se prolonge ${days} jours à l'avance au plus, tant que vous avez moins de ${need} points (vous en avez ${pts}). Choisissez une offre plus courte, ou prolongez plus tard.`
			: `Le locataire de cette zone est un nouveau joueur : sa location ne peut pas aller plus de ${days} jours à l'avance.`);
	}
	if (isNew && newZone) {
		const n = int(await ctx.db.val('SELECT COUNT(*) FROM rentals WHERE player_id = ? AND until > ? AND NOT (zx = ? AND zy = ?)', [owner.id, ymdhis(time()), zx, zy]));
		if (n >= int(c.rent_new_zones)) fail(`Nouveau joueur : ${c.rent_new_zones} zones louées au plus en même temps, tant que vous avez moins de ${need} points (vous en avez ${pts}).`);
	}
}

export async function rent(ctx) {
	const me = await needMeLocked(ctx);
	const zx = ctx.int('zx'), zy = ctx.int('zy'), offer = ctx.str('offer', 10);
	const offers = await rentOffers(ctx);
	const o = Object.hasOwn(offers, offer) ? offers[offer] : null;
	if (!o) fail('Offre inconnue.');
	await lockWorld(ctx);   // une location à la fois : deux joueurs qui louaient la même zone au même instant payaient tous les deux
	// nouvelle location : seulement sur place, depuis la zone ou une des 8 autour. Prolonger sa zone : d'où l'on veut. Vérifié AVANT
	// tout le reste : de loin, la réponse est la même que la zone soit libre, louée ou publique (pas de sondage).
	// Un joueur qui a le droit « Gérer » prolonge aussi la location, avec ses jetons : la zone reste à son locataire.
	const cur = await activeRental(ctx, zx, zy);
	const mine = !!cur && cur.player_id === me.id;
	if (cur && !mine) await myGroups(ctx, me, [cur]);   // « Gérer » peut venir d'un de ses groupes
	const manager = !!cur && !mine && rentalRight(cur, me, 'manage');
	if (!mine && !manager && !rentNear(me, zx, zy)) fail('Pour louer une zone, il faut être dessus dans le jeu, ou sur une zone juste à côté.');
	if (!manager && !(await canRent(ctx, me.id, zx, zy))) fail('Cette zone ne peut pas être louée : elle doit toucher une zone publique ou une zone déjà louée.');
	if (offer === 'special' && !(await specialOk(ctx, zx, zy))) fail('L\'offre spéciale est réservée aux zones de moins de 200 kubes (130 au sol).');
	if (me.tokens < o.price) fail('Pas assez de jetons.');
	const from = cur ? tsSec(cur.until) : time();
	const until = o.days ? from + o.days * 86400 : addMonths(from, o.months);
	await rentLimits(ctx, manager ? await ctx.db.one('SELECT * FROM players WHERE id = ?', [cur.player_id]) : me, zx, zy, until, !mine && !manager, !manager);
	const days = await ctx.transaction(async () => {
		// days : jours jamais comptés pour lui dans cette zone (récompenses « Jours de location »), pas forcément toute la durée
		const { end, days } = await rentSpan(ctx, me.id, zx, zy, cur, Math.round((until - from) / 86400));
		if (manager) await ctx.db.q('UPDATE rentals SET until = ?, end_day = ? WHERE zx = ? AND zy = ?', [ymdhis(until), end, zx, zy]);
		else await ctx.db.q(RENT_UPSERT, [zx, zy, me.id, ymdhis(until), 0, end]);
		await addTokens(ctx, me.id, -o.price, `Kube : location de la zone [${zx}][${zy}]`);
		if (days) await ctx.db.q('UPDATE players SET st_rent = st_rent + ? WHERE id = ?', [days, me.id]);
		return days;
	});
	return { ok: true, until: until * 1000, days, rentals: await rentalsFor(ctx, me, true) };
}

// niveau de confidentialité envoyé par la page ; true / false : ancienne case à cocher (page restée ouverte, applications), cochée = ne
// change rien à une zone déjà cachée, sinon la cache partout
function secretIn(v, cur) {
	if (typeof v === 'boolean') return v ? cur || SECRET_ALL : SECRET_NONE;
	if (![SECRET_NONE, SECRET_PROFILE, SECRET_ALL].includes(v)) fail('Niveau de confidentialité inconnu.');
	return v;
}
// page « Mes zones » : confidentialité de plusieurs de SES zones d'un coup ({ zones: [[zx, zy], …], secret }), sans toucher au reste.
// Tout ou rien : une zone qui n'est pas (ou plus) à lui annule la demande.
export async function rentSecret(ctx) {
	const me = await needMeLocked(ctx);
	const secret = secretIn(ctx.in.secret, SECRET_ALL);
	const zones = new Map(vals(ctx.in.zones).filter(z => Array.isArray(z) && z.length === 2 && z.every(n => Number.isInteger(n) && Math.abs(n) < 2 ** 31)).map(z => [z.join(), z]));
	if (!zones.size || zones.size > 2000) fail('Choisissez au moins une zone.');
	const list = [...zones.values()];
	await ctx.transaction(async () => {
		const r = await ctx.db.q(`UPDATE rentals SET secret = ? WHERE player_id = ? AND until > CURRENT_TIMESTAMP
			AND (zx, zy) IN (SELECT * FROM unnest(?::int[], ?::int[]))`, [secret, me.id, list.map(z => z[0]), list.map(z => z[1])]);
		if (r.rowCount !== list.length) fail(list.length > 1 ? 'Une de ces zones n\'est plus à vous.' : 'Cette zone n\'est pas à vous.');
	});
	return { ok: true, rentals: await rentalsFor(ctx, me, true) };
}

export async function rentUpdate(ctx) {
	const me = await needMeLocked(ctx);
	const zx = ctx.int('zx'), zy = ctx.int('zy'), r = await activeRental(ctx, zx, zy);
	const owner = !!r && r.player_id === me.id;
	if (r && !owner) await myGroups(ctx, me, [r]);   // « Gérer » peut venir d'un de ses groupes
	if (!owner && !(r && rentalRight(r, me, 'manage'))) fail('Cette zone n\'est pas à vous.');
	// Droits : poser, prendre, dormir, gérer. Un gérant change les trois premiers, mais seul le locataire donne ou retire « Gérer » :
	// les gérants déjà nommés restent tels quels, et un gérant ne peut pas en nommer d'autres.
	const managers = new Map();
	if (!owner) for (const g of vals(jdec(r.rights))) if (isObj(g) && bool(g.manage)) managers.set(str(g.name).toLowerCase(), g);
	const rights = [];
	// lignes de groupes (« #id ») : seulement des groupes qui existent ; poser, prendre, dormir, et gérer (donné par le locataire seul)
	const wantGroups = [...new Set(vals(ctx.in.rights).map(g => isObj(g) && GROUP_RE.exec(str(g.name))?.[1]).filter(Boolean).map(Number))].slice(0, 20);
	const groupOk = new Set(wantGroups.length ? (await ctx.db.all('SELECT id FROM groupes WHERE id = ANY(?::int[])', [wantGroups])).map(x => x.id) : []);
	for (const g of vals(ctx.in.rights).slice(0, 50)) {
		if (!isObj(g)) continue;
		const name = mbSubstr(trim(str(g.name)), 0, 20);
		if (name === '') continue;
		const key = name.toLowerCase();
		if (managers.has(key)) { rights.push(managers.get(key)); managers.delete(key); continue; }
		if (name === '*') { if (!rights.some(x => x.name === '*')) rights.push({ name, put: bool(g.put), take: bool(g.take), sleep: false, manage: false }); continue; }   // Tout le monde : poser et prendre seulement
		if (name === FRIENDS) { if (!rights.some(x => x.name === FRIENDS)) rights.push({ name, put: bool(g.put), take: bool(g.take), sleep: bool(g.sleep), manage: false }); continue; }   // Mes amis (Eternaltwin) : sans « Gérer »
		const gm = GROUP_RE.exec(name);
		if (gm || name.startsWith('#')) {   // un groupe (jamais un pseudo : un pseudo ne commence pas par #)
			if (gm && groupOk.has(+gm[1]) && !rights.some(x => x.name === name)) rights.push({ name, put: bool(g.put), take: bool(g.take), sleep: bool(g.sleep), manage: owner && bool(g.manage) });
			continue;
		}
		rights.push({ name, put: bool(g.put), take: bool(g.take), sleep: bool(g.sleep), manage: owner && bool(g.manage) });
	}
	const list = [...rights, ...managers.values()].slice(0, 60);
	// secret : confidentialité (0, 1, 2) ; absent = inchangé (null). Réservé au locataire.
	const secret = owner && Object.hasOwn(ctx.in, 'secret') ? secretIn(ctx.in.secret, int(r.secret)) : null;
	// photo de la zone : une de SES photos (locataire ou gérant), prise dans cette zone, visible ; 0 = aucune ; absente = inchangée
	let photo = r.photo_id;
	if (Object.hasOwn(ctx.in, 'photo')) {
		photo = ctx.int('photo') || null;
		if (photo && !(await ctx.db.val('SELECT 1 FROM photos WHERE id = ? AND player_id = ? AND zx = ? AND zy = ? AND hidden = 0', [photo, me.id, zx, zy])))
			fail('Choisissez une de vos photos prises dans cette zone.');
	}
	await ctx.db.q('UPDATE rentals SET name = ?, descr = ?, rights = ?, secret = COALESCE(?, secret), photo_id = ? WHERE zx = ? AND zy = ?',
		[ctx.text('name', 40), ctx.text('desc', 300), jenc(list), secret, photo, zx, zy]);
	return { ok: true, rentals: await rentalsFor(ctx, me, true) };
}

// Délouer : la location disparaît tout de suite, avec tout ce qu'elle portait (nom, description, droits, photo de la zone, exil), sans
// remboursement. Le locataire seulement, pas ses gérants. Les kubes, le forum de la zone et les photos des joueurs restent ; les
// zones voisines déjà louées aussi, même si plus rien de public ou de loué ne les touche (comme à la fin normale d'une location).
export async function rentEnd(ctx) {
	const me = await needMeLocked(ctx);
	await lockWorld(ctx);   // comme rent : personne ne loue à côté (adjacence) ou cette zone pendant ce temps
	const zx = ctx.int('zx'), zy = ctx.int('zy'), r = await activeRental(ctx, zx, zy);
	if (!r || r.player_id !== me.id) fail('Cette zone n\'est pas à vous.');
	const all = await rentalsAll(ctx);
	await ctx.transaction(async () => {
		// ses « Jours de location » lui restent ; l'historique évite de les recompter s'il reloue avant la fin prévue
		await rentClose(ctx, r);
		// voisins cachés avec cet exil : ils ne doivent pas apparaître sur la carte de tous parce qu'il s'en va
		for (const o of exileOrphans(all, all.find(o => o.zx === zx && o.zy === zy))) await ctx.db.q('UPDATE rentals SET exile = 1 WHERE zx = ? AND zy = ?', [o.zx, o.zy]);
		await ctx.db.q('DELETE FROM rentals WHERE zx = ? AND zy = ?', [zx, zy]);
		await ctx.db.q("DELETE FROM notifs WHERE player_id = ? AND kind = 'rent' AND zx = ? AND zy = ?", [me.id, zx, zy]);   // « expire bientôt »
	});
	return { ok: true, rentals: await rentalsFor(ctx, me, true) };
}

// mégakube de 27 téléports : zone louée 100 jours, même isolée
export async function exile(ctx) {
	const me = await needMeLocked(ctx);
	playCheck(me, ctx.in, true);
	await lockWorld(ctx);
	const ox = ctx.int('x'), oy = ctx.int('y'), oz = ctx.int('z');
	if (!me.is_admin) {
		const c = await actPos(ctx, me, ctx.in);
		if (!c || Math.hypot(ox + 1.5 - c[0], oy + 1.5 - c[1]) > 40) fail('Trop loin.');
	}
	const zx = Math.floor((ox + 1) / 32), zy = Math.floor((oy + 1) / 32);
	// tous les refus AVANT de retirer les 27 Téléports
	if (isPublicZone(zx, zy)) fail('Un exil est impossible sur une zone publique.');
	const r = await activeRental(ctx, zx, zy);
	if (r && r.player_id !== me.id) fail(`Cette zone est déjà louée par ${r.pseudo}.`);
	if (!(await exileReachOk(ctx, zx, zy))) fail(`Trop loin : un exil ne peut se faire qu'à ${EXILE_REACH} zones au plus d'une zone louée ou publique.`);
	const cells = [];
	for (let i = 0; i < 27; i++) cells.push([ox + i % 3, oy + Math.trunc(i / 3) % 3, oz + Math.trunc(i / 9)]);
	// les Téléports d'une zone voisine louée par un autre
	for (const [cx, cy] of cells) if (!(await zoneAllows(ctx, me, Math.floor(cx / 32), Math.floor(cy / 32), false))) fail('Zone louée par un autre joueur.');
	if (!me.is_admin) for (const b of (await worldBlocks(ctx, cells)).values()) if (b !== B_TELEPORT) fail('Il faut 27 kubes Téléport.');
	// tout ou rien : si la location ne peut pas être enregistrée, les Téléports ne sont pas retirés
	const until = (r ? tsSec(r.until) : time()) + 100 * 86400;
	await rentLimits(ctx, me, zx, zy, until, !r, true);
	await ctx.transaction(async () => {
		for (const [x, y, z] of cells) await writeBlock(ctx, me, x, y, z, 0);
		const { end } = await rentSpan(ctx, me.id, zx, zy, r, 100, true);
		await ctx.db.q(RENT_UPSERT, [zx, zy, me.id, ymdhis(until), 1, end]);
		await ctx.db.q('UPDATE players SET exiles_total = exiles_total + 1 WHERE id = ?', [me.id]);   // récompenses « Exils »
	});
	forgetUndo(await ctx.session(), cells);   // les Téléports retirés : U ne défait plus la pose du dernier
	// pas de jours de location comptés pour les récompenses : l'exil ne donne pas « Jour de location » (Twinpedia)
	return { ok: true, zone: [zx, zy], until: until * 1000, rentals: await rentalsFor(ctx, me, true) };
}

// page de gestion d'une zone (louer.js) : ses amis Eternaltwin qui jouent à Kube (pseudos Kube), relus s'il le faut.
// on : la permission est demandée par ce serveur ; linked : la liste est lisible (jeton gardé) ; sinon il faut se reconnecter.
export async function etwinFriends(ctx) {
	const me = await needMember(ctx, 'voir vos amis.');
	if (!friendsOn() || me.etwin_id === null) return { on: false, linked: false, friends: [] };
	// linked : jeton avec la permission friends:read (un jeton qui n'a que celle du forum ne lit pas les amis : liste NULL)
	let ids = friendIds(me.etwin_friends), linked = !!me.etwin_token && me.etwin_friends !== null;
	if (me.etwin_token && (me.etwin_friends_at === null || time() - tsSec(me.etwin_friends_at) > FRESH_PAGE)) {
		await ctx.db.release();   // Eternaltwin peut mettre des secondes à répondre
		const fresh = await refreshFriends(me.id);
		if (fresh) { ids = new Set(fresh); linked = true; } else {
			const r = await ctx.db.one('SELECT etwin_token, etwin_friends FROM players WHERE id = ?', [me.id]);
			linked = !!r?.etwin_token && r.etwin_friends !== null;
		}
	}
	if (!linked) return { on: true, linked: false, friends: [] };
	const list = ids.size ? await ctx.db.all(`SELECT pseudo FROM players WHERE banned = 0 AND etwin_id IN (${[...ids].map(() => '?').join(', ')}) ORDER BY LOWER(pseudo)`, [...ids]) : [];
	return { on: true, linked: true, friends: list.map(r => r.pseudo) };
}
