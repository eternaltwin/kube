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
// Ligne d'un groupe (server/controllers/groupes.mjs) : nom « #<id du groupe> », poser, prendre, dormir, gérer pour tous ses membres.
// Les groupes du joueur (me.gids, Set d'ids) sont lus par myGroups avant de regarder ses droits ; sans eux : aucun droit de groupe.
export const GROUP_RE = /^#(\d{1,9})$/;
// rights : texte JSON (ligne de rentals) ou liste (rentalOut) ; un « "# » dans le texte suffit à le savoir sans le lire
const hasGroupLine = rights => typeof rights === 'string' ? rights.includes('"#') : Array.isArray(rights) && rights.some(g => g && GROUP_RE.test(g.name ?? ''));
// rentals : les locations regardées ; aucune n'a de ligne de groupe -> pas de requête (me.gids reste à lire)
export async function myGroups(ctx, me, rentals = null) {
	if (!me || me.gids || (rentals && !rentals.some(r => r && hasGroupLine(r.rights)))) return;
	me.gids = new Set((await ctx.db.all('SELECT groupe_id FROM groupe_membres WHERE player_id = ?', [me.id])).map(r => r.groupe_id));
}
// droits venus des lignes de ses groupes (OU de toutes), null s'il n'en a aucun
export function groupRights(list, me) {
	if (!me?.gids?.size) return null;
	let out = null;
	for (const g of list) {
		const m = g && GROUP_RE.exec(g.name ?? '');
		if (!m || !me.gids.has(+m[1])) continue;
		out ??= { put: false, take: false, sleep: false, manage: false };
		for (const k of ['put', 'take', 'sleep', 'manage']) out[k] ||= bool(g[k]);
	}
	return out && (out.put || out.take || out.sleep || out.manage) ? out : null;
}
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
		zx: r.zx, zy: r.zy, until: ts(r.until), name: r.name, desc: r.descr, rights: listOf(jdec(r.rights)), exile: !!r.exile, secret: Number(r.secret),
		owner: r.pseudo, ownerId: r.player_id,
		photo: r.photo_ok ? { id: r.photo_ok, img: `uploads/photos/${r.photo_ok}.jpg` } : null,
		[OWNER]: ownerOf(r),
	};
}
const listOf = v => Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [];

// zones louées : lues une fois par requête (fresh : après une location ou une modification)
export async function rentalsAll(ctx, fresh = false) {
	if (!ctx.cache.rentals || fresh) ctx.cache.rentals = await groupNames(ctx, (await ctx.db.all(RENTAL_SELECT + ' WHERE r.until > CURRENT_TIMESTAMP')).map(rentalOut));
	return ctx.cache.rentals;
}
// lignes des groupes : leur tag et leur nom pour la page Louer (tag null : groupe dissous)
async function groupNames(ctx, list) {
	const ids = new Set();
	for (const r of list) for (const g of r.rights) { const m = g && GROUP_RE.exec(g.name ?? ''); if (m) ids.add(+m[1]); }
	if (!ids.size) return list;
	const at = new Map((await ctx.db.all('SELECT id, tag, name FROM groupes WHERE id = ANY(?::int[])', [[...ids]])).map(x => [x.id, x]));
	for (const r of list) r.rights = r.rights.map(g => { const m = g && GROUP_RE.exec(g.name ?? ''); if (!m) return g; const x = at.get(+m[1]); return { ...g, tag: x?.tag ?? null, gname: x?.name ?? '' }; });
	return list;
}
// location en cours d'une zone (ligne de rentals avec pseudo), lue une fois par zone et par requête
export async function activeRental(ctx, zx, zy) {
	const c = ctx.cache.active ??= new Map(), k = `${zx},${zy}`;
	if (!c.has(k)) c.set(k, await ctx.db.one(RENTAL_SELECT + ' WHERE r.zx = ? AND r.zy = ? AND r.until > CURRENT_TIMESTAMP', [zx, zy]));
	return c.get(k);
}
// droit k (put, take, sleep, manage) donné à ce joueur par le locataire de la zone (r : ligne de rentals ou rentalOut)
// La ligne d'un joueur nommé passe avant tout le reste ; sinon ses groupes (me.gids, voir myGroups), « Mes amis » (amis
// Eternaltwin du locataire : poser, prendre, dormir) et « * » (Tout le monde : poser et prendre seulement) s'ajoutent.
// « Gérer » se donne à un joueur ou à un groupe (ses groupes : lus avant par myGroups).
export function rentalRight(r, me, k) {
	const list = Array.isArray(r.rights) ? r.rights : listOf(jdec(r.rights));
	for (const g of list) if (g && sameName(g.name ?? '', me.pseudo)) return bool(g[k]);
	if (groupRights(list, me)?.[k]) return true;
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
	await myGroups(ctx, me, [r]);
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
// Si la location r disparaît : une zone de chaque morceau de son groupe d'exil (caché) qui n'aurait plus d'exil, donc plus caché.
// Elle devient l'exil de son morceau (rentEnd).
export function exileOrphans(all, r) {
	const left = new Set(r && exileGroupOf(all, r)), out = [];
	left.delete(r);
	for (const o of left) {
		const part = new Set([o]);
		for (const p of part) for (const n of left) if (Math.abs(n.zx - p.zx) + Math.abs(n.zy - p.zy) === 1) part.add(n);
		if (![...part].some(p => p.exile)) out.push(o);
		for (const p of part) left.delete(p);
	}
	return out;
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
// Locations envoyées à un joueur. Les locations secrètes des autres (la carte montre celles de niveau 1 dans les zones connues : map_zones) et les groupes d'exil masqués ne sont envoyés qu'à
// SECRET_SEE zones de sa position, pour le jeu uniquement (marquées near, ignorées par la carte).
export async function rentalsFor(ctx, me, fresh = false) {
	const all = await rentalsAll(ctx, fresh);
	if (me && me.is_admin) return all;
	await myGroups(ctx, me, all);
	const zx = me && me.px !== null ? Math.floor(me.px / 32) : null, zy = zx === null ? null : Math.floor(me.py / 32);
	const out = [];
	for (const r of all) {
		const near = zx !== null && Math.max(Math.abs(r.zx - zx), Math.abs(r.zy - zy)) <= SECRET_SEE;
		if (exileHidden(all, r, me)) { if (near) out.push({ ...r, near: true }); continue; }
		// friend : ses droits d'ami Eternaltwin du locataire (ligne « Mes amis ») ; grp : ceux de ses groupes ; pour le jeu et le site
		const fr = me && r.ownerId !== me.id ? friendRights(r, me) : null, gr = me && r.ownerId !== me.id ? groupRights(r.rights, me) : null;
		const one = fr || gr ? { ...r, ...(fr ? { friend: fr } : {}), ...(gr ? { grp: gr } : {}) } : r;
		if (!r.secret || (me && r.ownerId === me.id) || fr || gr) out.push(one);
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
// ce joueur est-il invité (droits donnés, à lui, à un de ses groupes ou à « Mes amis » s'il est un ami du locataire) dans cette
// zone louée (r : rentalOut) ? avec le droit k s'il est donné (ses groupes : lus avant par myGroups)
export const invited = (r, me, k = null) => r.rights.some(g => g && sameName(g.name ?? '', me.pseudo) && (k === null || bool(g[k])))
	|| (k === null ? !!groupRights(r.rights, me) : !!groupRights(r.rights, me)?.[k])
	|| (k === null ? !!friendRights(r, me) : k !== 'manage' && !!friendRights(r, me)?.[k]);
