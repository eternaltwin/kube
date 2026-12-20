// Zones 32 x 32 : zones publiques (îles de départ) et zones louées par les joueurs, avec les droits donnés par le locataire.
import { jdec, ts, bool, sameName } from '../core/values.mjs';
import { START_ZONES, EXILE_REACH, RENT_REACH, SECRET_SEE } from './constants.mjs';
import { friendIds, friendsMaybeStale, friendsOn } from './friends.mjs';

export const isPublicZone = (zx, zy) => START_ZONES.some(([x, y]) => x === zx && y === zy);

// locations avec le pseudo du locataire, ses amis Eternaltwin (game/friends.mjs) et la photo de la zone (seulement si elle n'a
// pas été masquée ou supprimée)
export const RENTAL_SELECT = `SELECT r.*, p.pseudo, ph.id AS photo_ok, p.etwin_friends AS owner_friends, p.etwin_friends_at AS owner_friends_at,
	CASE WHEN p.etwin_token IS NULL THEN 0 ELSE 1 END AS owner_token FROM rentals r JOIN players p ON p.id = r.player_id
	LEFT JOIN photos ph ON ph.id = r.photo_id AND ph.hidden = 0`;

// Ligne « Mes amis » des droits (nom FRIENDS) : poser, prendre, dormir, pour les amis Eternaltwin du locataire qui jouent à Kube.
// La liste d'amis du locataire est rangée sous une clé Symbol : jamais envoyée (JSON l'ignore), ni recopiée dans les droits.
export const FRIENDS = '@amis';
const OWNER = Symbol('locataire');
const ownerOf = r => r[OWNER] ??= { pid: r.player_id, ids: friendIds(r.owner_friends), token: !!Number(r.owner_token), at: r.owner_friends_at ?? null };
// ce joueur est-il un ami Eternaltwin du locataire de la zone (r : ligne de rentals ou rentalOut) ?
function ownerFriend(r, me) {
	if (!me || me.etwin_id === null || me.etwin_id === undefined || !friendsOn()) return false;
	const o = ownerOf(r);
	if (o.pid === me.id) return false;
	friendsMaybeStale(o.pid, o.token, o.at);   // liste du locataire relue en arrière-plan si elle est vieille
	return o.ids.has(String(me.etwin_id).trim());
}

export function rentalOut(r) {
	return {
		zx: r.zx, zy: r.zy, until: ts(r.until), name: r.name, desc: r.descr, rights: listOf(jdec(r.rights)), exile: !!r.exile, secret: !!r.secret,
		owner: r.pseudo, ownerId: r.player_id,
		photo: r.photo_ok ? { id: r.photo_ok, img: `uploads/photos/${r.photo_ok}.jpg` } : null,
		[OWNER]: ownerOf(r),
	};
}
const listOf = v => Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [];

// zones louées : lues une fois par requête (fresh : après une location ou une modification)
export async function rentalsAll(ctx, fresh = false) {
	if (!ctx.cache.rentals || fresh) ctx.cache.rentals = (await ctx.db.all(RENTAL_SELECT + ' WHERE r.until > CURRENT_TIMESTAMP')).map(rentalOut);
	return ctx.cache.rentals;
}
// location en cours d'une zone (ligne de rentals avec pseudo), lue une fois par zone et par requête
export async function activeRental(ctx, zx, zy) {
	const c = ctx.cache.active ??= new Map(), k = `${zx},${zy}`;
	if (!c.has(k)) c.set(k, await ctx.db.one(RENTAL_SELECT + ' WHERE r.zx = ? AND r.zy = ? AND r.until > CURRENT_TIMESTAMP', [zx, zy]));
	return c.get(k);
}
// droit k (put, take, sleep, manage) donné à ce joueur par le locataire de la zone (r : ligne de rentals ou rentalOut)
// La ligne d'un joueur nommé passe avant tout le reste ; sinon « Mes amis » (amis Eternaltwin du locataire : poser, prendre,
// dormir) et « * » (Tout le monde : poser et prendre seulement) s'ajoutent. « Gérer » se donne joueur par joueur.
export function rentalRight(r, me, k) {
	const list = Array.isArray(r.rights) ? r.rights : listOf(jdec(r.rights));
	for (const g of list) if (g && sameName(g.name ?? '', me.pseudo)) return bool(g[k]);
	if (k !== 'manage') for (const g of list) if (g && g.name === FRIENDS && bool(g[k]) && ownerFriend(r, me)) return true;
	if (k === 'put' || k === 'take') for (const g of list) if (g && g.name === '*') return bool(g[k]);
	return false;
}
// droits de ce joueur venus de la ligne « Mes amis » (null s'il n'est pas un ami du locataire, ou si la ligne n'existe pas)
export function friendRights(r, me) {
	const g = (Array.isArray(r.rights) ? r.rights : listOf(jdec(r.rights))).find(x => x && x.name === FRIENDS);
	if (!g || !(g.put || g.take || g.sleep) || !ownerFriend(r, me)) return null;
	return { put: bool(g.put), take: bool(g.take), sleep: bool(g.sleep) };
}
// le joueur a-t-il le droit de poser (put) / prendre dans cette zone ?
export async function zoneAllows(ctx, me, zx, zy, put) {
	if (me.is_admin) return true;
	const r = await activeRental(ctx, zx, zy);
	if (!r || r.player_id === me.id) return true;
	return rentalRight(r, me, put ? 'put' : 'take');
}
// une zone se loue si elle touche une zone publique ou une zone louée (par n'importe qui)
export async function canRent(ctx, pid, zx, zy) {
	if (isPublicZone(zx, zy)) return false;
	const r = await activeRental(ctx, zx, zy);
	if (r) return r.player_id === pid;
	for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
		if (isPublicZone(zx + dx, zy + dy)) return true;
		if (await activeRental(ctx, zx + dx, zy + dy)) return true;
	}
	return false;
}
// le joueur est-il sur la zone ou une des 8 autour (dernière position acceptée par le serveur) ? Les admins : partout.
export function rentNear(me, zx, zy) {
	if (me.is_admin) return true;
	return me.px !== null && Math.max(Math.abs(Math.floor(me.px / 32) - zx), Math.abs(Math.floor(me.py / 32) - zy)) <= RENT_REACH;
}
// Groupe d'exil : un exil et les locations qui lui sont reliées par adjacence, tant qu'aucune ne touche une zone publique.
// Groupes et appartenance des joueurs sont mis en cache pour chaque liste de locations.
const exileGroups = new WeakMap(), exileMembers = new WeakMap();
function exileGroupOf(all, r) {
	let groups = exileGroups.get(all);
	if (!groups) {
		const at = new Map(all.map(o => [`${o.zx},${o.zy}`, o]));
		exileGroups.set(all, groups = new Map());
		for (const e of all) {
			if (!e.exile || groups.has(e)) continue;
			const g = new Set([e]);
			let pub = false;
			for (const o of g) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const x = o.zx + dx, y = o.zy + dy, n = at.get(`${x},${y}`);
				if (isPublicZone(x, y)) pub = true;
				if (n) g.add(n);
			}
			for (const o of g) groups.set(o, pub ? null : g);
		}
	}
	return groups.get(r) || null;
}
// Location masquée pour ce joueur : elle appartient à un groupe d'exil où il n'a ni location ni droits.
export function exileHidden(all, r, me) {
	const g = exileGroupOf(all, r);
	if (!g) return false;
	if (!me) return true;
	if (me.is_admin) return false;
	let m = exileMembers.get(g);
	if (!m) exileMembers.set(g, m = new Map());
	if (!m.has(me.id)) m.set(me.id, [...g].some(o => o.ownerId === me.id || invited(o, me)));
	return !m.get(me.id);
}
// Locations envoyées à un joueur. Les locations secrètes des autres et les groupes d'exil masqués ne sont envoyés qu'à
// SECRET_SEE zones de sa position, pour le jeu uniquement (marquées near, ignorées par la carte).
export async function rentalsFor(ctx, me, fresh = false) {
	const all = await rentalsAll(ctx, fresh);
	if (me && me.is_admin) return all;
	const zx = me && me.px !== null ? Math.floor(me.px / 32) : null, zy = zx === null ? null : Math.floor(me.py / 32);
	const out = [];
	for (const r of all) {
		const near = zx !== null && Math.max(Math.abs(r.zx - zx), Math.abs(r.zy - zy)) <= SECRET_SEE;
		if (exileHidden(all, r, me)) { if (near) out.push({ ...r, near: true }); continue; }
		// friend : ses droits d'ami Eternaltwin du locataire (ligne « Mes amis »), pour le jeu et le site
		const fr = me && r.ownerId !== me.id ? friendRights(r, me) : null;
		const one = fr ? { ...r, friend: fr } : r;
		if (!r.secret || (me && r.ownerId === me.id) || fr) out.push(one);
		else if (me && r.rights.some(g => g && sameName(g.name ?? '', me.pseudo))) out.push(one);
		else if (near) out.push({ ...r, near: true });
	}
	return out;
}
// Exil : la zone visée doit être à EXILE_REACH zones au plus, sur chaque coordonnée, d'une zone louée ou publique
export async function exileReachOk(ctx, zx, zy) {
	const near = (x, y) => Math.abs(x - zx) <= EXILE_REACH && Math.abs(y - zy) <= EXILE_REACH;
	if (START_ZONES.some(([x, y]) => near(x, y))) return true;
	return (await rentalsAll(ctx)).some(r => near(r.zx, r.zy));
}
// ce joueur est-il invité (droits donnés, à lui ou à « Mes amis » s'il est un ami du locataire) dans cette zone louée
// (r : rentalOut) ? avec le droit k s'il est donné
export const invited = (r, me, k = null) => r.rights.some(g => g && sameName(g.name ?? '', me.pseudo) && (k === null || bool(g[k])))
	|| (k === null ? !!friendRights(r, me) : k !== 'manage' && !!friendRights(r, me)?.[k]);
