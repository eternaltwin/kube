// Groupes de joueurs, à la façon des groupes de Muxxu (2010) : un tag (devant le pseudo), une bannière et une couleur, une page de
// présentation et des pages écrites par les membres, des membres avec un rang (chef, admin, adjoint, membre) et un titre libre, et des
// droits sur les zones louées (ligne « #id » dans les droits d'une zone, game/zones.mjs). Pages groupes.html et groupe.html.
// Entrée : sur demande (validée par le chef ou un adjoint), sur invitation seulement, ou ouverte à tous ; une invitation se refuse.
// Un joueur peut être dans plusieurs groupes (grp_per_player au plus, réglage de l'admin), et chef de plusieurs : chaque création se
// paie, et ses groupes à lui comptent dans la même limite.
// Un groupe a un ou plusieurs chefs (rank = 2), jamais aucun : un chef en nomme un autre, qu'il ne peut plus ni exclure ni rétrograder. Seul
// chef : il passe la main et dissout. À plusieurs : chacun peut quitter sa place ou la céder, et la dissolution demande l'accord de tous.
// Le chef fait tout ; les admins du groupe (plusieurs, colonne admin) aussi, sauf dissoudre le groupe et passer la main, et sans pouvoir
// exclure ni rétrograder un autre admin ou le chef ; un adjoint invite, accepte, exclut les membres, donne les titres et modifie les pages ; un administrateur
// du site agit comme le chef (modération : nom, tag, pages, dissolution), sans pouvoir recevoir la main.
import { fail } from '../core/context.mjs';
import { ts, time, tsSec, int } from '../core/values.mjs';
import { me as meOf, needMember, lockMe, avatarUrl, addTokens } from '../game/players.mjs';
import { rentalsAll } from '../game/zones.mjs';
import { mainFix, mainJoin, groupDrop, groupBrief, groupHeir, chefSet, chefsOf, dissTidy, MINE_ORDER } from '../game/groupes.mjs';
import { groupNews, groupNewsBar, newsStart, newsStop, groupLog, journalPage, journalStart } from '../game/groupe-journal.mjs';
import { jpegData, jpegSize, saveGroupImage, dropGroupImage } from '../game/photos.mjs';
import { gameCfg } from '../game/settings.mjs';

// couleurs de la page (onglets, menu des pages, cadre), choisies par le chef ; leurs teintes : THEMES de src/js/pages/groupe.js
export const GROUP_THEMES = ['lavande', 'ciel', 'lagon', 'menthe', 'mousse', 'sable', 'brique', 'rose', 'prune', 'ardoise', 'charbon'];
export const GROUP_COLORS = ['#0d5e93', '#1f7f86', '#2f7a3d', '#b8860b', '#c0632b', '#a8382c', '#c2577a', '#7a4fb0', '#2a2522'];
// Prix, places, pages, âge du compte pour créer un groupe : réglages de l'admin (grp_*, GAME_DEFAULTS, server/game/constants.mjs).
// Places d'un groupe : celles de départ (grp_slots, pour tous les groupes) + celles achetées par son chef (colonne extra).
// Un réglage baissé ne renvoie personne : le groupe est seulement complet.
const placed = (c, g) => { g.slots = int(c.grp_slots) + Number(g.extra ?? 0); return g; };
const PER_PAGE = 15;           // liste de tous les groupes
// images envoyées par le chef, recadrées par le navigateur : bannière, et image du groupe (carrée)
const IMAGES = { banners: { w: 880, h: 130, max: 200000, col: 'banner', photo: 'photo_id' }, logos: { w: 128, h: 128, max: 60000, col: 'logo', photo: 'logo_photo_id' } };
const TAG_RE = /^[A-Z0-9]{2,5}$/;
export const CHEF = 2, ADJ = 1;

const COUNT = '(SELECT COUNT(*) FROM groupe_membres x WHERE x.groupe_id = g.id)';
export async function groupOf(ctx, lock = false) {
	const id = ctx.int('g'), tag = ctx.str('t', 5).toUpperCase();
	const g = id ? await ctx.db.one(`SELECT g.*, ${COUNT} AS n FROM groupes g WHERE g.id = ?`, [id])
		: tag ? await ctx.db.one(`SELECT g.*, ${COUNT} AS n FROM groupes g WHERE g.tag = ?`, [tag]) : null;
	if (!g) fail('Ce groupe n\'existe pas (ou plus).', 404);
	g.n = Number(g.n);
	placed(await gameCfg(ctx), g);
	if (lock && !(await ctx.lock('kube_g' + g.id))) fail('Serveur occupé : réessayez dans un instant.', 503);   // une action à la fois sur un groupe
	return g;
}
// a-t-il atteint le nombre de groupes par joueur (grp_per_player) ? lock : sa ligne est verrouillée jusqu'à la fin de la transaction
// (deux chefs qui l'acceptent au même instant : le deuxième compte après le premier). Un réglage baissé ne renvoie personne.
async function groupsFull(ctx, pid, lock = false) {
	if (lock) await ctx.db.q('SELECT 1 FROM players WHERE id = ? FOR UPDATE', [pid]);
	return Number(await ctx.db.val('SELECT COUNT(*) FROM groupe_membres WHERE player_id = ?', [pid])) >= int((await gameCfg(ctx)).grp_per_player);
}
const groupsMax = async ctx => int((await gameCfg(ctx)).grp_per_player);
const inGroup = n => n > 1 ? `Vous faites déjà partie de ${n} groupes, le maximum : quittez-en un d'abord.` : 'Vous faites déjà partie d\'un groupe : quittez-le d\'abord.';
const heIsFull = (who, n) => n > 1 ? `${who} fait déjà partie de ${n} groupes, le maximum.` : `${who} fait déjà partie d'un autre groupe.`;
export const rankOf = async (ctx, gid, pid) => { const r = await ctx.db.val('SELECT rank FROM groupe_membres WHERE groupe_id = ? AND player_id = ?', [gid, pid]); return r === null ? -1 : Number(r); };
// pouvoir dans le groupe : son rang, ou celui du chef pour un administrateur
export const powerOf = (me, rank) => me.is_admin ? Math.max(rank, CHEF) : rank;
// rang et admin ou non d'un membre (null : pas membre), et son échelon : 0 membre, 1 adjoint, 2 admin, 3 chef (-1 : pas membre)
const memberOf = (ctx, gid, pid) => ctx.db.one('SELECT rank, admin, title FROM groupe_membres WHERE groupe_id = ? AND player_id = ?', [gid, pid]);
const L_ADMIN = 2, L_CHEF = 3, LEVELS = ['membre', 'adjoint', 'admin', 'chef'];   // LEVELS : noms montrés au journal
const levelOf = m => !m ? -1 : Number(m.rank) === CHEF ? L_CHEF : Number(m.admin) ? L_ADMIN : Number(m.rank);
// pouvoir dans le groupe, admins compris : un admin a celui du chef (ce qui reste au chef seul se vérifie sur son rang)
const powerWith = (me, m) => powerOf(me, m && Number(m.admin) ? CHEF : m ? Number(m.rank) : -1);
const powerIn = async (ctx, g, me) => powerWith(me, await memberOf(ctx, g.id, me.id));
// adresses des images d'un groupe : l'image envoyée (sa version dans l'adresse : le navigateur garderait l'ancienne), sinon la photo
// choisie si elle est encore visible (une requête pour les deux) ; photo / logoPhoto : -1 image envoyée, 0 aucune, sinon la photo
async function imagesOf(ctx, g) {
	const ids = [!g.banner && g.photo_id, !g.logo && g.logo_photo_id].filter(Boolean);
	const seen = ids.length ? new Set((await ctx.db.all(`SELECT id FROM photos WHERE id IN (${ids.map(() => '?').join(', ')}) AND hidden = 0`, ids)).map(r => r.id)) : new Set();
	const one = (up, ph, kind, thumb) => up ? [`uploads/${kind}/${g.id}.jpg?v=${up}`, -1] : seen.has(ph) ? [`uploads/photos/${ph}${thumb ? '_t' : ''}.jpg`, ph] : [null, 0];
	const [banner, photo] = one(g.banner, g.photo_id, 'banners', false), [logo, logoPhoto] = one(g.logo, g.logo_photo_id, 'logos', true);
	return { banner, photo, logo, logoPhoto };
}
const groupOut = g => ({ id: g.id, tag: g.tag, name: g.name, desc: g.descr, color: g.color, theme: g.theme || 'lavande', entry: g.entry, n: Number(g.n ?? 0), slots: g.slots });
const FULL = g => `Ce groupe est complet (${g.slots} places) : son chef peut en acheter d'autres.`;

// les opérations qui changent un groupe : verrou du joueur (lockMe) et du groupe, dans une transaction
export async function act(ctx, fn) {
	const me = await lockMe(ctx, await needMember(ctx, 'faire partie d\'un groupe.'));
	return ctx.transaction(async () => fn(me));
}
async function notify(ctx, pids, kind, actor, gid) {
	for (const pid of pids) if (pid !== actor) await ctx.db.q('INSERT INTO notifs (player_id, kind, actor_id, ref) VALUES (?, ?, ?, ?)', [pid, kind, actor, gid]);
}
// notifications des groupes : retrouvées par leur sorte et leur groupe (index notifs_ref)
const unask = (ctx, gid, pid) => ctx.db.q("DELETE FROM notifs WHERE kind = 'gask' AND ref = ? AND actor_id = ?", [gid, pid]);
const uninvite = (ctx, gid, pid) => ctx.db.q("DELETE FROM notifs WHERE kind = 'ginvite' AND ref = ? AND player_id = ?", [gid, pid]);
const leaders = async (ctx, gid) => (await ctx.db.all('SELECT player_id FROM groupe_membres WHERE groupe_id = ? AND rank >= ?', [gid, ADJ])).map(r => r.player_id);

// entrée d'un joueur dans un groupe (invitation acceptée, demande acceptée, groupe ouvert) ; toutes les vérifications ici.
// Sa demande ou son invitation ici disparaît ; au nombre de groupes maximum, celles des autres groupes aussi (et leurs notifications).
async function join(ctx, g, pid, self, by = null) {
	const full = await groupsFull(ctx, pid, true);
	if (await rankOf(ctx, g.id, pid) >= 0) fail(self ? 'Vous faites déjà partie de ce groupe.' : 'Ce joueur fait déjà partie du groupe.');
	if (full) fail(self ? inGroup(await groupsMax(ctx)) : heIsFull('Ce joueur', await groupsMax(ctx)));
	if (g.n >= g.slots) fail(FULL(g));
	await ctx.db.q('INSERT INTO groupe_membres (groupe_id, player_id) VALUES (?, ?)', [g.id, pid]);
	await dropAsks(ctx, pid, await groupsFull(ctx, pid) ? null : g.id);
	await mainJoin(ctx, pid, g.id);
	await groupLog(ctx, g.id, 'join', pid, { target: by });   // by : qui a accepté sa demande
	await newsStart(ctx, g.id, pid);
	g.n++;
}
// ses demandes et invitations, dans un groupe (gid) ou dans tous (null), et leurs notifications
async function dropAsks(ctx, pid, gid = null) {
	const gids = (await ctx.db.all(`DELETE FROM groupe_demandes WHERE player_id = ?${gid ? ' AND groupe_id = ?' : ''} RETURNING groupe_id`, gid ? [pid, gid] : [pid])).map(r => r.groupe_id);
	if (gids.length) await ctx.db.q("DELETE FROM notifs WHERE kind IN ('ginvite', 'gask') AND ref = ANY(?::int[]) AND (player_id = ? OR actor_id = ?)", [gids, pid, pid]);
}
// départ d'un membre (quitté, exclu par by) : son tag, ses sujets suivis ; ses pages restent au groupe
async function leave(ctx, g, pid, by = null) {
	await newsStop(ctx, g.id, pid);
	await groupLog(ctx, g.id, by ? 'kick' : 'leave', by ?? pid, by ? { target: pid } : {});
	await ctx.db.q('DELETE FROM groupe_membres WHERE groupe_id = ? AND player_id = ?', [g.id, pid]);
	await mainFix(ctx, pid, g.id);
}
const dissolve = (ctx, g) => groupDrop(ctx, g.id);
// nom et tag libres ? (sans compter ce groupe)
async function nameCheck(ctx, name, tag, self = 0) {
	if (name.length < 3) fail('Le nom du groupe : 3 à 40 caractères.');
	if (!TAG_RE.test(tag)) fail('Le tag : 2 à 5 lettres (sans accent) ou chiffres.');
	if (await ctx.db.val('SELECT 1 FROM groupes WHERE tag = ? AND id <> ?', [tag, self])) fail(`Le tag ${tag} est déjà pris.`);
	if (await ctx.db.val('SELECT 1 FROM groupes WHERE LOWER(name) = LOWER(?) AND id <> ?', [name, self])) fail('Ce nom de groupe est déjà pris.');
}

// ------------------------------------------------------------------ page « Groupes » : mes groupes, invitations, tous les groupes
// f : recherche (tag exact, ou morceau du nom) ; page : 15 groupes par page, les plus récents d'abord
export async function groupsHome(ctx) {
	const me = await meOf(ctx);
	const f = ctx.text('f', 40).trim(), like = '%' + f.replace(/[\\%_]/g, c => '\\' + c) + '%';
	const where = f ? 'WHERE g.tag = ? OR g.name ILIKE ?' : '', args = f ? [f.toUpperCase(), like] : [];
	const total = Number(await ctx.db.val(`SELECT COUNT(*) FROM groupes g ${where}`, args));
	const pages = Math.max(1, Math.ceil(total / PER_PAGE)), page = Math.min(pages, Math.max(1, ctx.int('page') || 1));
	const list = await ctx.db.all(`SELECT g.id, g.tag, g.name, g.color, g.created_at, ${COUNT} AS n,
		(SELECT string_agg(c.pseudo, ', ' ORDER BY cm.joined_at, c.id) FROM groupe_membres cm JOIN players c ON c.id = cm.player_id WHERE cm.groupe_id = g.id AND cm.rank = ${CHEF}) AS chef FROM groupes g
		${where} ORDER BY g.id DESC LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`, args);
	const out = { groups: list.map(g => ({ id: g.id, tag: g.tag, name: g.name, color: g.color, n: Number(g.n), chef: g.chef ?? '', date: ts(g.created_at) })), page, pages, total, f };
	if (!me || me.is_guest) return { ...out, logged: !!me, guest: !!me?.is_guest };
	const mine = await ctx.db.all(`SELECT g.*, ${COUNT} AS n, m.rank, m.admin, m.title, CASE WHEN m.rank >= ${ADJ} THEN (SELECT COUNT(*) FROM groupe_demandes d WHERE d.groupe_id = g.id AND d.invite = 0) ELSE 0 END AS asks
		FROM groupe_membres m JOIN groupes g ON g.id = m.groupe_id JOIN players p ON p.id = m.player_id WHERE m.player_id = ? ORDER BY ${MINE_ORDER}`, [me.id]);
	const asks = await ctx.db.all(`SELECT d.invite, d.created_at, g.*, ${COUNT} AS n, b.pseudo AS by_pseudo FROM groupe_demandes d JOIN groupes g ON g.id = d.groupe_id
		LEFT JOIN players b ON b.id = d.by_id WHERE d.player_id = ? ORDER BY d.created_at DESC`, [me.id]);
	const c = await gameCfg(ctx), price = int(c.grp_create), max = int(c.grp_per_player);
	const myGroups = [];
	for (const g of mine) {
		const { banner, logo } = await imagesOf(ctx, placed(c, g));
		myGroups.push({ ...groupOut(g), banner, logo, rank: Number(g.rank), admin: !!g.admin, title: g.title, asks: Number(g.asks) });
	}
	for (const a of asks) placed(c, a);
	const old = time() - tsSec(me.created_at) >= int(c.grp_new_days) * 86400;
	return {
		...out, logged: true, news: await groupNews(ctx, me.id), showTag: me.groupe_main !== 0,
		mine: myGroups, max,   // mine : ses groupes, celui dont le tag s'affiche (ou s'afficherait) en premier
		invites: asks.filter(a => a.invite).map(a => ({ ...groupOut(a), by: a.by_pseudo ?? '', date: ts(a.created_at) })),
		asked: asks.filter(a => !a.invite).map(a => ({ ...groupOut(a), date: ts(a.created_at) })),
		colors: GROUP_COLORS, price, slots: int(c.grp_slots),
		create: mine.length >= max ? (max > 1 ? `Vous faites déjà partie de ${max} groupes, le maximum : quittez-en un pour créer le vôtre.` : 'Vous faites déjà partie d\'un groupe : quittez-le pour créer le vôtre.')
			: !me.is_admin && !c.grp_open ? 'La création de nouveaux groupes est fermée pour le moment.'
			: !me.is_admin && !old ? `Votre compte doit avoir ${int(c.grp_new_days)} jours pour créer un groupe.`
				: me.tokens < price ? `Créer un groupe coûte ${price} jetons : il vous en manque ${price - me.tokens}.` : null,
	};
}

export async function groupCreate(ctx) {
	return act(ctx, async me => {
		const c = await gameCfg(ctx), price = int(c.grp_create), days = int(c.grp_new_days);
		if (!me.is_admin && !c.grp_open) fail('La création de nouveaux groupes est fermée pour le moment.');
		if (!me.is_admin && time() - tsSec(me.created_at) < days * 86400) fail(`Votre compte doit avoir ${days} jours pour créer un groupe.`);
		if (await groupsFull(ctx, me.id, true)) fail(inGroup(await groupsMax(ctx)));
		if (me.tokens < price) fail(`Créer un groupe coûte ${price} jetons.`);
		if (!(await ctx.lock('kube_gnew'))) fail('Serveur occupé : réessayez dans un instant.', 503);   // deux créations du même tag au même instant
		const name = ctx.text('name', 40), tag = ctx.str('tag', 5).toUpperCase();
		await nameCheck(ctx, name, tag);
		const id = await ctx.db.insertId('INSERT INTO groupes (tag, name, descr, color) VALUES (?, ?, ?, ?)',
			[tag, name, ctx.text('desc', 200), GROUP_COLORS.includes(ctx.str('color', 7)) ? ctx.str('color', 7) : GROUP_COLORS[0]]);
		await ctx.db.q('INSERT INTO groupe_membres (groupe_id, player_id, rank) VALUES (?, ?, ?)', [id, me.id, CHEF]);
		if (price) await addTokens(ctx, me.id, -price, `Kube : création du groupe [${tag}]`);
		if (await groupsFull(ctx, me.id)) await dropAsks(ctx, me.id);
		await mainJoin(ctx, me.id, id);
		await groupLog(ctx, id, 'create', me.id, { text: name });
		await newsStart(ctx, id, me.id);
		return { ok: true, id, tag };
	});
}

// ------------------------------------------------------------------ page d'un groupe
export async function groupGet(ctx) {
	const me = await meOf(ctx);
	const g = await groupOf(ctx);
	const images = await imagesOf(ctx, g);
	const m = me ? await memberOf(ctx, g.id, me.id) : null, rank = m ? Number(m.rank) : -1, power = me ? powerWith(me, m) : -1;
	const members = await ctx.db.all(`SELECT m.player_id, m.rank, m.admin, m.title, m.joined_at, p.pseudo, p.avatar, p.id FROM groupe_membres m
		JOIN players p ON p.id = m.player_id WHERE m.groupe_id = ? ORDER BY m.rank DESC, m.admin DESC, m.joined_at, p.id`, [g.id]);
	const pages = await ctx.db.all('SELECT id, title, author_id FROM groupe_pages WHERE groupe_id = ? ORDER BY id', [g.id]);
	const pid = ctx.int('p');
	const page = pid ? await ctx.db.one(`SELECT gp.id, gp.title, gp.body, gp.author_id, gp.updated_at, p.pseudo FROM groupe_pages gp
		LEFT JOIN players p ON p.id = gp.author_id WHERE gp.id = ? AND gp.groupe_id = ?`, [pid, g.id]) : null;
	const c = await gameCfg(ctx);
	const out = {
		group: { ...groupOut(g), ...images, home: g.home, pages: !!g.member_pages, created: ts(g.created_at) },
		rank, admin: !!m?.admin, power, me: me?.id ?? null, guest: !!me?.is_guest,
		members: members.map(m => ({ id: m.id, pseudo: m.pseudo, avatar: avatarUrl(m), rank: Number(m.rank), admin: !!m.admin, title: m.title, date: ts(m.joined_at) })),
		pages: pages.map(p => ({ id: p.id, title: p.title, authorId: p.author_id })),
		page: page ? { id: page.id, title: page.title, body: page.body, author: page.pseudo ?? '', authorId: page.author_id, date: ts(page.updated_at) } : null,
		colors: GROUP_COLORS, max: { pages: int(c.grp_pages), mine: int(c.grp_pages_member), slots: int(c.grp_max_slots) }, slotPrice: int(c.grp_slot_price),
	};
	if (me) {
		const d = await ctx.db.one('SELECT invite FROM groupe_demandes WHERE groupe_id = ? AND player_id = ?', [g.id, me.id]);
		out.asked = d ? (d.invite ? 'invite' : 'ask') : null;
		out.full = rank < 0 && await groupsFull(ctx, me.id) ? int(c.grp_per_player) : 0;   // déjà dans le nombre de groupes maximum (ce nombre)
	}
	if (power >= ADJ) out.asks = (await ctx.db.all(`SELECT d.player_id, d.invite, d.text, d.created_at, p.pseudo, p.avatar, p.id, b.pseudo AS by_pseudo
		FROM groupe_demandes d JOIN players p ON p.id = d.player_id LEFT JOIN players b ON b.id = d.by_id WHERE d.groupe_id = ? ORDER BY d.created_at`, [g.id]))
		.map(d => ({ id: d.id, pseudo: d.pseudo, avatar: avatarUrl(d), invite: !!d.invite, text: d.text, by: d.by_pseudo ?? '', date: ts(d.created_at) }));
	// demande de dissolution en cours, pour ses chefs (et un administrateur du site) : les chefs d'accord
	if (rank === CHEF || me?.is_admin) out.diss = (await chefsOf(ctx, g.id)).filter(x => Number(x.dissout)).map(x => x.player_id);
	// nouveautés de ce groupe (onglets Forum et Journal), et le total pour le lien « Groupes »
	if (rank >= 0) Object.assign(out, { news: (await groupNews(ctx, me.id))[g.id] ?? { forum: 0, journal: 0 }, ...await groupNewsBar(ctx, me) });
	// zones où le groupe a des droits : pour ses membres seulement (les zones secrètes y sont, ses membres peuvent y aller)
	if (rank >= 0 || me?.is_admin) {
		const line = '#' + g.id;
		out.zones = (await rentalsAll(ctx)).flatMap(r => {
			const x = r.rights.find(l => l && l.name === line);
			return x ? [{ zx: r.zx, zy: r.zy, name: r.name, owner: r.owner, put: !!x.put, take: !!x.take, sleep: !!x.sleep, manage: !!x.manage }] : [];
		});
	}
	return out;
}

// ------------------------------------------------------------------ entrer, inviter, accepter
// « Rejoindre » : invitation reçue -> on entre ; groupe ouvert -> on entre ; sur demande -> demande envoyée au chef et aux adjoints
export async function groupJoin(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		const d = await ctx.db.one('SELECT invite FROM groupe_demandes WHERE groupe_id = ? AND player_id = ?', [g.id, me.id]);
		if (d?.invite || g.entry === 2) {
			await join(ctx, g, me.id, true);
			return { ok: true, joined: true };
		}
		if (g.entry === 1) fail('On entre dans ce groupe sur invitation seulement.');
		if (d) fail('Votre demande est déjà envoyée : le chef ou un adjoint va la lire.');
		if (await rankOf(ctx, g.id, me.id) >= 0) fail('Vous faites déjà partie de ce groupe.');
		if (await groupsFull(ctx, me.id)) fail(inGroup(await groupsMax(ctx)));
		await ctx.db.q('INSERT INTO groupe_demandes (groupe_id, player_id, invite, text) VALUES (?, ?, 0, ?)', [g.id, me.id, ctx.text('text', 200)]);
		await notify(ctx, await leaders(ctx, g.id), 'gask', me.id, g.id);
		return { ok: true, asked: true };
	});
}
// refuser une invitation reçue, ou retirer sa demande
export async function groupDecline(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		await ctx.db.q('DELETE FROM groupe_demandes WHERE groupe_id = ? AND player_id = ?', [g.id, me.id]);
		await uninvite(ctx, g.id, me.id);
		await unask(ctx, g.id, me.id);
		return { ok: true };
	});
}
// chef ou adjoint : accepter (yes) ou refuser une demande, annuler une invitation
export async function groupDecide(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (powerOf(me, await rankOf(ctx, g.id, me.id)) < ADJ) fail('Réservé au chef et aux adjoints du groupe.');
		const pid = ctx.int('pid'), yes = !!ctx.in.yes;
		const d = await ctx.db.one('SELECT invite FROM groupe_demandes WHERE groupe_id = ? AND player_id = ?', [g.id, pid]);
		if (!d) fail('Cette demande n\'existe plus.');
		if (yes && d.invite) fail('Le joueur invité doit accepter lui-même.');
		if (yes) { await join(ctx, g, pid, false, me.id); await notify(ctx, [pid], 'gok', me.id, g.id); return { ok: true }; }
		await ctx.db.q('DELETE FROM groupe_demandes WHERE groupe_id = ? AND player_id = ?', [g.id, pid]);
		await (d.invite ? uninvite(ctx, g.id, pid) : unask(ctx, g.id, pid));
		await groupLog(ctx, g.id, d.invite ? 'uninvite' : 'askno', me.id, { target: pid });
		if (!d.invite) await notify(ctx, [pid], 'gno', me.id, g.id);   // demande refusée : le joueur le sait (une invitation annulée : rien)
		return { ok: true };
	});
}
// chef ou adjoint : inviter un joueur (par son pseudo) ; s'il avait demandé à entrer, il entre tout de suite
export async function groupInvite(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (powerOf(me, await rankOf(ctx, g.id, me.id)) < ADJ) fail('Réservé au chef et aux adjoints du groupe.');
		const p = await ctx.db.one('SELECT id, pseudo FROM players WHERE LOWER(pseudo) = LOWER(?) AND is_guest = 0 AND banned = 0', [ctx.str('pseudo', 20)]);
		if (!p) fail('Aucun joueur inscrit à ce pseudo.');
		if (await rankOf(ctx, g.id, p.id) >= 0) fail(`${p.pseudo} fait déjà partie du groupe.`);
		if (await groupsFull(ctx, p.id)) fail(heIsFull(p.pseudo, await groupsMax(ctx)));
		if (g.n >= g.slots) fail(FULL(g));
		const d = await ctx.db.one('SELECT invite FROM groupe_demandes WHERE groupe_id = ? AND player_id = ?', [g.id, p.id]);
		if (d && !d.invite) {
			await join(ctx, g, p.id, false, me.id);
			await notify(ctx, [p.id], 'gok', me.id, g.id);
			return { ok: true, joined: p.pseudo };
		}
		if (d) fail(`${p.pseudo} est déjà invité.`);
		await ctx.db.q('INSERT INTO groupe_demandes (groupe_id, player_id, invite, by_id) VALUES (?, ?, 1, ?)', [g.id, p.id, me.id]);
		await notify(ctx, [p.id], 'ginvite', me.id, g.id);
		await groupLog(ctx, g.id, 'invite', me.id, { target: p.id });
		return { ok: true, invited: p.pseudo };
	});
}

// ------------------------------------------------------------------ membres : rang, titre, exclusion, départ, chef
export async function groupMember(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		// lv : son échelon (un administrateur du site : celui du chef) ; on n'agit que sur un échelon plus bas que le sien
		const mine = await memberOf(ctx, g.id, me.id), power = powerWith(me, mine), lv = me.is_admin ? L_CHEF : levelOf(mine);
		const pid = ctx.int('pid'), him = await memberOf(ctx, g.id, pid), his = levelOf(him);
		if (his < 0) fail('Ce joueur ne fait pas partie du groupe.');
		if (power < ADJ) fail('Réservé au chef et aux adjoints du groupe.');
		if (ctx.in.kick) {
			if (pid === me.id) fail('Pour partir, utilisez « Quitter le groupe ».');
			if (his >= lv) fail(his === L_CHEF ? 'Un chef ne peut pas être exclu.' : his === L_ADMIN ? 'Seul le chef peut exclure un admin.' : 'Seuls le chef et les admins peuvent exclure un adjoint.');
			await leave(ctx, g, pid, me.id);
			return { ok: true };
		}
		if ('rank' in ctx.in) {
			// rank : 0 membre, 1 adjoint ; avec admin : 1, admin du groupe. Un admin peut se démettre lui-même
			if (power < CHEF) fail('Seuls le chef et les admins nomment les adjoints et les admins.');
			if (his === L_CHEF) fail(pid === me.id ? 'Vous êtes chef : quittez ou cédez votre place dans « Gérer le groupe ».' : 'Un chef ne peut pas être rétrogradé.');
			if (his >= lv && pid !== me.id) fail('Seul le chef peut retirer un admin.');
			const admin = ctx.int('admin') ? 1 : 0;
			await journalStart(ctx, g.id, pid);
			await ctx.db.q('UPDATE groupe_membres SET rank = ?, admin = ? WHERE groupe_id = ? AND player_id = ?', [admin || ctx.int('rank') ? ADJ : 0, admin, g.id, pid]);
			const now = admin ? L_ADMIN : ctx.int('rank') ? 1 : 0;
			if (now !== his) await groupLog(ctx, g.id, 'rank', me.id, { target: pid, text: LEVELS[now], was: LEVELS[his] });
		}
		if ('title' in ctx.in) {
			if (pid !== me.id && his >= lv) fail(his === L_CHEF ? 'Un chef choisit lui-même son titre.' : his === L_ADMIN ? 'Seul le chef donne un titre à un admin.' : 'Seuls le chef et les admins donnent un titre à un adjoint.');
			const title = ctx.text('title', 25);
			await ctx.db.q('UPDATE groupe_membres SET title = ? WHERE groupe_id = ? AND player_id = ?', [title, g.id, pid]);
			if (title !== (him.title ?? '')) await groupLog(ctx, g.id, 'title', me.id, { target: pid, text: title, was: him.title ?? '' });
		}
		return { ok: true };
	});
}
export async function groupLeave(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		const rank = await rankOf(ctx, g.id, me.id);
		if (rank < 0) fail('Vous ne faites pas partie de ce groupe.');
		if (rank === CHEF) {
			if ((await chefsOf(ctx, g.id)).length > 1) {   // d'autres chefs restent : ils gardent le groupe
				await leave(ctx, g, me.id);
				await dissTidy(ctx, g.id);
				return { ok: true };
			}
			// seul chef. La suite : le plus ancien de ses admins ; sans admin, le chef choisit lui-même
			const next = await groupHeir(ctx, g.id, me.id);
			if (next && !Number(next.admin)) fail('Vous êtes le seul chef : passez d\'abord la main à un autre membre (onglet Gérer le groupe), ou dissolvez le groupe.');
			if (!next) {
				// n : le nombre de membres que montrait sa page ; les autres viennent de partir : on ne dissout pas sans le lui dire
				if (ctx.int('n') > 1) fail('Vous êtes maintenant le seul membre : partir dissoudrait le groupe. Rechargez la page pour continuer.');
				await dissolve(ctx, g);   // seul membre : le groupe disparaît avec son départ
				return { ok: true, dissolved: true };
			}
			await chefSet(ctx, g.id, next.player_id);
			await groupLog(ctx, g.id, 'chef', me.id, { target: next.player_id });
		}
		await leave(ctx, g, me.id);
		return { ok: true };
	});
}
// le chef passe la main (à plusieurs chefs : cède sa place) à un membre qui n'est pas chef et le devient ; lui devient adjoint
export async function groupPass(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (await rankOf(ctx, g.id, me.id) !== CHEF) fail('Seul un chef peut passer la main.');
		const pid = ctx.int('pid'), several = (await chefsOf(ctx, g.id)).length > 1;
		await candidate(ctx, g, pid);
		await ctx.db.q('UPDATE groupe_membres SET rank = ?, dissout = 0 WHERE groupe_id = ? AND player_id = ?', [ADJ, g.id, me.id]);
		await chefNew(ctx, g, me, pid);
		if (several) await groupLog(ctx, g.id, 'chefend', me.id);
		return { ok: true };
	});
}
async function candidate(ctx, g, pid) {
	const rank = await rankOf(ctx, g.id, pid);
	if (rank < 0) fail('Choisissez un membre du groupe.');
	if (rank === CHEF) fail('Ce membre est déjà chef du groupe.');
}
// pid devient chef, prévenu ; si une dissolution est demandée, son accord est attendu aussi
async function chefNew(ctx, g, me, pid) {
	await chefSet(ctx, g.id, pid);
	await groupLog(ctx, g.id, 'chef', me.id, { target: pid });
	await notify(ctx, [pid], 'gchef', me.id, g.id);
	const by = await dissTidy(ctx, g.id);
	if (by !== null) await notify(ctx, [pid], 'gdiss', by, g.id);
}
// un chef en nomme un autre (pas un admin du groupe, ni un administrateur du site)
export async function groupChef(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (await rankOf(ctx, g.id, me.id) !== CHEF) fail('Seul un chef peut nommer un autre chef.');
		const pid = ctx.int('pid');
		await candidate(ctx, g, pid);
		await chefNew(ctx, g, me, pid);
		return { ok: true };
	});
}
// un chef quitte sa place et devient adjoint : seulement s'il en reste un autre (verrou du groupe : deux au même instant, un seul passe)
export async function groupChefQuit(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (await rankOf(ctx, g.id, me.id) !== CHEF) fail('Vous n\'êtes pas chef de ce groupe.');
		if ((await chefsOf(ctx, g.id)).length < 2) fail('Vous êtes le seul chef : passez la main à un autre membre.');
		await ctx.db.q('UPDATE groupe_membres SET rank = ?, dissout = 0 WHERE groupe_id = ? AND player_id = ?', [ADJ, g.id, me.id]);
		await dissTidy(ctx, g.id);
		await groupLog(ctx, g.id, 'chefend', me.id);
		return { ok: true };
	});
}
// dissoudre (définitif) : le seul chef, pas les admins du groupe ; à plusieurs chefs : groupDissolveVote (ou un administrateur du site)
export async function groupDissolve(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (powerOf(me, await rankOf(ctx, g.id, me.id)) < CHEF) fail('Seul le chef peut dissoudre le groupe.');
		if (!me.is_admin && (await chefsOf(ctx, g.id)).length > 1) fail('Ce groupe a plusieurs chefs : ils doivent tous valider la dissolution.');
		if (ctx.str('confirm', 5).toUpperCase() !== g.tag) fail('Écrivez le tag du groupe pour confirmer.');
		await dissolve(ctx, g);
		return { ok: true };
	});
}
// plusieurs chefs. v = 1 : d'accord pour dissoudre (le premier fait la demande, les autres sont prévenus) ; le groupe est dissous quand
// le dernier chef manquant valide. 0 : retire son accord. -1 : refuse, la demande est annulée. Un départ ne dissout rien : si tous
// ceux qui restent étaient déjà d'accord, l'un d'eux valide de nouveau ; s'il n'en reste qu'un, il dissout avec groupDissolve.
export async function groupDissolveVote(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true), v = ctx.int('v');
		if (await rankOf(ctx, g.id, me.id) !== CHEF) fail('Réservé aux chefs du groupe.');
		const chefs = await chefsOf(ctx, g.id), others = chefs.filter(c => c.player_id !== me.id), agreed = others.filter(c => Number(c.dissout)).map(c => c.player_id);
		if (!others.length) fail('Vous êtes maintenant le seul chef : rechargez la page pour dissoudre le groupe.');
		if (v > 0) {
			if (ctx.str('confirm', 5).toUpperCase() !== g.tag) fail('Écrivez le tag du groupe pour confirmer.');
			if (agreed.length === others.length) {
				await dissolve(ctx, g);
				return { ok: true, dissolved: true };
			}
			const first = !chefs.some(c => Number(c.dissout));
			await ctx.db.q('UPDATE groupe_membres SET dissout = 1 WHERE groupe_id = ? AND player_id = ?', [g.id, me.id]);
			if (!Number(chefs.find(c => c.player_id === me.id).dissout)) await groupLog(ctx, g.id, 'diss', me.id, { text: first ? '1' : '' });   // 1 : c'est lui qui la demande
			await ctx.db.q("DELETE FROM notifs WHERE ref = ? AND (kind = 'gdiss' AND player_id = ? OR kind = 'gdissno')", [g.id, me.id]);
			if (first) await notify(ctx, others.map(c => c.player_id), 'gdiss', me.id, g.id);
			return { ok: true };
		}
		if (v < 0 && !chefs.some(c => Number(c.dissout))) fail('Il n\'y a plus de demande de dissolution.');
		await ctx.db.q(`UPDATE groupe_membres SET dissout = 0 WHERE groupe_id = ?${v < 0 ? '' : ' AND player_id = ?'}`, v < 0 ? [g.id] : [g.id, me.id]);
		await dissTidy(ctx, g.id);
		if (v < 0) await notify(ctx, agreed, 'gdissno', me.id, g.id);
		if (v < 0 || Number(chefs.find(c => c.player_id === me.id).dissout)) await groupLog(ctx, g.id, v < 0 ? 'dissno' : 'dissback', me.id);
		return { ok: true };
	});
}
// son groupe principal (g : un de ses groupes), dont le tag s'affiche devant son pseudo ; show = 0 : tag caché (players.groupe_main = 0,
// choix gardé d'un groupe à l'autre) ; show = 1 sans g : de nouveau affiché, celui du plus ancien. Renvoie ses groupes dans leur ordre.
export async function groupTag(ctx) {
	return act(ctx, async me => {
		const want = ctx.int('g');
		let gid = want ? null : ctx.in.show ? me.groupe_main || null : 0;
		if (gid === null) {
			// sa ligne de membre reste verrouillée jusqu'à la fin : exclu au même instant, il ne garde pas le tag
			gid = await ctx.db.val(`SELECT groupe_id FROM groupe_membres WHERE player_id = ?${want ? ' AND groupe_id = ?' : ''} ORDER BY joined_at, groupe_id LIMIT 1 FOR UPDATE`, want ? [me.id, want] : [me.id]);
			if (want && gid === null) fail('Vous ne faites pas partie de ce groupe.');
		}
		await ctx.db.q('UPDATE players SET groupe_main = ? WHERE id = ?', [gid, me.id]);
		const { groups, showTag } = await groupBrief(ctx, me.id);
		return { ok: true, groups, groupTag: showTag };
	});
}

// ------------------------------------------------------------------ réglages, présentation, pages
export async function groupSet(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (await powerIn(ctx, g, me) < CHEF) fail('Réservé au chef et aux admins du groupe.');
		const name = ctx.text('name', 40), tag = ctx.str('tag', 5).toUpperCase(), color = ctx.str('color', 7);
		await nameCheck(ctx, name, tag, g.id);
		if (!GROUP_COLORS.includes(color)) fail('Couleur inconnue.');
		const theme = ctx.str('theme', 10) || g.theme || 'lavande';   // absent : inchangé
		if (!GROUP_THEMES.includes(theme)) fail('Couleurs de la page inconnues.');
		// bannière (photo) et image du groupe (logo) : -1 = l'image envoyée (group_image), gardée ; sinon une de ses photos de Kube,
		// visible (un administrateur : n'importe laquelle), ou 0 = aucune, et l'image envoyée est effacée
		const pick = {};
		for (const [kind, k] of [['banners', 'photo'], ['logos', 'logo']]) {
			const v = ctx.int(k), im = IMAGES[kind];
			if (v > 0 && v !== g[im.photo] && !(await ctx.db.val(`SELECT 1 FROM photos WHERE id = ? AND hidden = 0${me.is_admin ? '' : ' AND player_id = ?'}`, me.is_admin ? [v] : [v, me.id])))
				fail('Choisissez une de vos photos.');
			if (v !== -1 && g[im.col]) await dropGroupImage(ctx.db, kind, g.id);
			pick[kind] = [v > 0 ? v : null, v === -1 ? g[im.col] : 0];
		}
		const descr = ctx.text('desc', 200), entry = Math.min(2, Math.max(0, ctx.int('entry'))), pages = ctx.in.pages ? 1 : 0;
		// journal : une ligne par réglage changé
		for (const [kind, now, old] of [['name', name, g.name], ['tag', tag, g.tag], ['desc', descr, g.descr], ['color', color, g.color], ['theme', theme, g.theme || 'lavande'],
			['entry', entry, Number(g.entry)], ['pages', pages, Number(g.member_pages)]]) if (now !== old) await groupLog(ctx, g.id, kind, me.id, { text: now, was: old });
		for (const [kind, line] of [['banners', 'banner'], ['logos', 'logo']]) {
			const im = IMAGES[kind], [ph, up] = pick[kind];
			if (ph !== (g[im.photo] ?? null) || up !== g[im.col]) await groupLog(ctx, g.id, line, me.id, { text: ph || up ? '1' : '' });   // vide : image retirée
		}
		await ctx.db.q(`UPDATE groupes SET name = ?, tag = ?, descr = ?, color = ?, theme = ?, photo_id = ?, banner = ?, logo_photo_id = ?, logo = ?, entry = ?, member_pages = ?
			WHERE id = ?`, [name, tag, descr, color, theme, ...pick.banners, ...pick.logos, entry, pages, g.id]);
		return { ok: true, tag };
	});
}
// le chef ou un admin achète une place de plus (grp_slot_price jetons, grp_max_slots places au plus)
export async function groupSlot(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (await powerIn(ctx, g, me) < CHEF) fail('Réservé au chef et aux admins du groupe.');
		const c = await gameCfg(ctx), max = int(c.grp_max_slots), price = int(c.grp_slot_price);
		if (g.slots >= max) fail(`Un groupe a ${max} places au plus.`);
		if (me.tokens < price) fail(`Une place de plus coûte ${price} jetons.`);
		await ctx.db.q('UPDATE groupes SET extra = extra + 1 WHERE id = ?', [g.id]);
		if (price) await addTokens(ctx, me.id, -price, `Kube : une place de plus dans le groupe [${g.tag}]`);
		await groupLog(ctx, g.id, 'slot', me.id, { text: g.slots + 1 });
		return { ok: true, slots: g.slots + 1 };
	});
}
// image envoyée par le chef (kind : banners, la bannière, ou logos, l'image du groupe) : JPEG déjà recadré par le navigateur
export async function groupImage(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (await powerIn(ctx, g, me) < CHEF) fail('Réservé au chef et aux admins du groupe.');
		const kind = ctx.str('kind', 8), im = IMAGES[kind];
		if (!im) fail('Image inconnue.');
		const img = jpegData(ctx.in.img), size = img && img.length <= im.max && jpegSize(img);
		if (!size || size.w !== im.w || size.h !== im.h) fail(`Image invalide (JPEG de ${im.w} x ${im.h}, ${im.max / 1000} Ko au plus).`);
		await saveGroupImage(ctx.db, kind, g.id, img);
		await ctx.db.q(`UPDATE groupes SET ${im.col} = ${im.col} + 1, ${im.photo} = NULL WHERE id = ?`, [g.id]);
		await groupLog(ctx, g.id, kind === 'logos' ? 'logo' : 'banner', me.id, { text: '1' });
		return { ok: true };
	});
}
// page d'accueil (présentation) : chef et adjoints
export async function groupHome(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		if (powerOf(me, await rankOf(ctx, g.id, me.id)) < ADJ) fail('Réservé au chef et aux adjoints du groupe.');
		const body = ctx.text('body', 8000);
		await ctx.db.q('UPDATE groupes SET home = ? WHERE id = ?', [body, g.id]);
		if (body !== (g.home ?? '')) await groupLog(ctx, g.id, 'home', me.id);
		return { ok: true };
	});
}
// écrire (p = 0) ou modifier une page : son auteur, le chef et les adjoints ; une nouvelle : tout membre si le groupe le permet
export async function groupPageSave(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		const rank = await rankOf(ctx, g.id, me.id), power = powerOf(me, rank);
		const title = ctx.text('title', 40), body = ctx.text('body', 8000), id = ctx.int('p');
		if (title === '') fail('Donnez un titre à la page.');
		if (id) {
			const pg = await ctx.db.one('SELECT author_id, title, body FROM groupe_pages WHERE id = ? AND groupe_id = ?', [id, g.id]);
			if (!pg) fail('Cette page n\'existe plus.');
			if (power < ADJ && !(rank >= 0 && pg.author_id === me.id)) fail('Seuls son auteur, le chef et les adjoints modifient cette page.');
			await ctx.db.q('UPDATE groupe_pages SET title = ?, body = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [title, body, id]);
			if (title !== pg.title || body !== pg.body) await groupLog(ctx, g.id, 'pageedit', me.id, { ref: id, text: title, was: title === pg.title ? '' : pg.title });
			return { ok: true, p: id };
		}
		if (rank < 0 && !me.is_admin) fail('Réservé aux membres du groupe.');
		if (power < ADJ && !g.member_pages) fail('Dans ce groupe, seuls le chef et les adjoints écrivent les pages.');
		const c = await gameCfg(ctx), maxAll = int(c.grp_pages), maxMine = int(c.grp_pages_member);
		if (Number(await ctx.db.val('SELECT COUNT(*) FROM groupe_pages WHERE groupe_id = ?', [g.id])) >= maxAll) fail(`Un groupe a ${maxAll} pages au plus.`);
		if (power < ADJ && Number(await ctx.db.val('SELECT COUNT(*) FROM groupe_pages WHERE groupe_id = ? AND author_id = ?', [g.id, me.id])) >= maxMine)
			fail(`Un membre écrit ${maxMine} pages au plus.`);
		const p = await ctx.db.insertId('INSERT INTO groupe_pages (groupe_id, author_id, title, body) VALUES (?, ?, ?, ?)', [g.id, me.id, title, body]);
		await groupLog(ctx, g.id, 'page', me.id, { ref: p, text: title });
		return { ok: true, p };
	});
}
export async function groupPageDelete(ctx) {
	return act(ctx, async me => {
		const g = await groupOf(ctx, true);
		const rank = await rankOf(ctx, g.id, me.id), id = ctx.int('p');
		const pg = await ctx.db.one('SELECT author_id, title FROM groupe_pages WHERE id = ? AND groupe_id = ?', [id, g.id]);
		if (!pg) fail('Cette page n\'existe plus.');
		if (powerOf(me, rank) < ADJ && !(rank >= 0 && pg.author_id === me.id)) fail('Seuls son auteur, le chef et les adjoints effacent cette page.');
		await ctx.db.q('DELETE FROM groupe_pages WHERE id = ?', [id]);
		await groupLog(ctx, g.id, 'pagedel', me.id, { text: pg.title, target: pg.author_id === me.id ? null : pg.author_id });
		return { ok: true };
	});
}

// journal du groupe : ses adjoints, admins et chefs (pas un simple membre, ni un administrateur du site qui n'en est pas)
export async function groupJournal(ctx) {
	const me = await needMember(ctx, 'lire le journal d\'un groupe.');
	const g = await groupOf(ctx);
	if (await rankOf(ctx, g.id, me.id) < ADJ) fail('Le journal du groupe est réservé à ses chefs, admins et adjoints.', 403);
	return journalPage(ctx, g.id, me, Math.min(1000, Math.max(1, ctx.int('page') || 1)));
}

// mes groupes, pour les droits d'une zone (page Louer)
export async function groupsMine(ctx) {
	const me = await meOf(ctx);
	if (!me) return { groups: [] };
	const rows = await ctx.db.all(`SELECT g.id, g.tag, g.name, ${COUNT} AS n FROM groupe_membres m JOIN groupes g ON g.id = m.groupe_id WHERE m.player_id = ? ORDER BY g.tag`, [me.id]);
	return { groups: rows.map(g => ({ id: g.id, tag: g.tag, name: g.name, n: Number(g.n), line: '#' + g.id })) };
}
