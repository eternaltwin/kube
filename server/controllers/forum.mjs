// Forum de Kube (lisible sans compte) et forums de zone (sur place, par un kube Forum posé dans la zone).
import { fail } from '../core/context.mjs';
import { ts } from '../core/values.mjs';
import { B_MESSAGE } from '../game/constants.mjs';
import { me as meOf, needMe, needMember, lockPlayer, throttle, avatarUrl, chatColorOf, rewardPoints } from '../game/players.mjs';
import { rollGames, hasGames, rewardCodes } from '../game/jeux.mjs';
import { mentionNames, notifyMentions } from '../game/notifs.mjs';

// message écrit par un admin au nom de la modération (case « Écrire en tant que Modération ») : les joueurs voient « Modération »,
// sans le pseudo, l'avatar ni les points de l'admin ; forum_posts.player_id garde l'admin qui l'a écrit
export const MOD_NAME = 'Modération';
const asMod = (ctx, me) => !!me.is_admin && ctx.int('mod') === 1;

// sujets lus (joueur inscrit) : messages des autres plus récents que le dernier lu de chaque sujet
async function reader(ctx) {
	const p = await meOf(ctx);
	if (!p || p.is_guest) return null;
	// premier passage : tout ce qui existe déjà compte comme lu
	if (!p.forum_from) {
		p.forum_from = (await ctx.db.val('SELECT MAX(id) FROM forum_posts')) || 1;
		await ctx.db.q('UPDATE players SET forum_from = ? WHERE id = ?', [p.forum_from, p.id]);
	}
	return p;
}

// liste des sujets par pages (page : 1 par défaut) : les épinglés, puis les plus récemment actifs ; unreadThreads : sujets
// avec du nouveau sur toutes les pages (« Tout marquer comme lu »). Même découpe dans la page (src/js/pages/forums.js LIST_PAGE).
export const FORUM_PAGE = 30;
export async function forumList(ctx) {
	const r = await reader(ctx);
	const total = Number(await ctx.db.val('SELECT COUNT(*) FROM forum_threads WHERE hidden = 0'));
	const pages = Math.max(1, Math.ceil(total / FORUM_PAGE)), page = Math.min(Math.max(1, ctx.int('page', 1)), pages);
	const rows = await ctx.db.all(`SELECT t.id, t.title, t.sticky, t.last_post_at, p.pseudo,
		(SELECT COUNT(*) FROM forum_posts f WHERE f.thread_id = t.id AND f.hidden = 0) AS n,
		(SELECT f0.as_mod FROM forum_posts f0 WHERE f0.thread_id = t.id ORDER BY f0.id LIMIT 1) AS first_mod,
		(SELECT CASE WHEN f2.as_mod = 1 THEN '${MOD_NAME}' ELSE p2.pseudo END FROM forum_posts f2 JOIN players p2 ON p2.id = f2.player_id
			WHERE f2.thread_id = t.id AND f2.hidden = 0 ORDER BY f2.id DESC LIMIT 1) AS last_author
		${r ? `, (SELECT COUNT(*) FROM forum_posts f3 WHERE f3.thread_id = t.id AND f3.hidden = 0 AND f3.player_id <> ?
			AND f3.id > GREATEST(CAST(? AS INTEGER), COALESCE((SELECT x.last_id FROM forum_reads x WHERE x.player_id = ? AND x.thread_id = t.id), 0))) AS unread` : ''}
		FROM forum_threads t JOIN players p ON p.id = t.player_id WHERE t.hidden = 0 ORDER BY t.sticky DESC, t.last_post_at DESC, t.id DESC
		LIMIT ${FORUM_PAGE} OFFSET ${(page - 1) * FORUM_PAGE}`,
		r ? [r.id, r.forum_from, r.id] : []);
	const unreadThreads = r ? Number(await ctx.db.val(`SELECT COUNT(DISTINCT f.thread_id) FROM forum_posts f
		JOIN forum_threads t ON t.id = f.thread_id AND t.hidden = 0
		LEFT JOIN forum_reads x ON x.player_id = ? AND x.thread_id = f.thread_id
		WHERE f.hidden = 0 AND f.player_id <> ? AND f.id > GREATEST(CAST(? AS INTEGER), COALESCE(x.last_id, 0))`, [r.id, r.id, r.forum_from])) : 0;
	return {
		page, pages, total, ...(r ? { unreadThreads } : {}),
		threads: rows.map(t => ({
			id: t.id, title: t.title, author: Number(t.first_mod) === 1 ? MOD_NAME : t.pseudo, sticky: !!t.sticky, replies: Math.max(0, t.n - 1),
			...(Number(t.first_mod) === 1 ? { mod: true } : {}),
			last: { author: t.last_author ?? t.pseudo, date: ts(t.last_post_at) },
			...(r ? { unread: t.unread } : {}),   // nombre de nouveaux messages
		})),
	};
}

// tout le forum marqué comme lu
export async function forumReadAll(ctx) {
	const me = await needMember(ctx, 'suivre le forum.');
	me.forum_from = (await ctx.db.val('SELECT MAX(id) FROM forum_posts')) || 1;   // même objet que celui relu par forumList
	await ctx.db.q('UPDATE players SET forum_from = ? WHERE id = ?', [me.forum_from, me.id]);
	await ctx.db.q('DELETE FROM forum_reads WHERE player_id = ?', [me.id]);
	return forumList(ctx);
}

export async function forumThread(ctx) {
	const t = await ctx.db.one('SELECT id, title, sticky FROM forum_threads WHERE id = ? AND hidden = 0', [ctx.int('id')]);
	if (!t) fail('Ce sujet n\'existe pas (ou plus).', 404);
	const posts = await ctx.db.all(`SELECT f.id, f.text, f.created_at, f.edited_at, f.as_mod, p.id AS pid, p.avatar, p.pseudo, p.kubes_found, p.is_admin, p.chat_color, p.rewards_paid
		FROM forum_posts f JOIN players p ON p.id = f.player_id WHERE f.thread_id = ? AND f.hidden = 0 ORDER BY f.id`, [t.id]);
	// lu en l'ouvrant ; readUpTo : dernier message déjà lu avant (la page montre les nouveaux)
	const r = await reader(ctx);
	let readUpTo;
	if (r && posts.length) {
		readUpTo = Math.max(r.forum_from, (await ctx.db.val('SELECT last_id FROM forum_reads WHERE player_id = ? AND thread_id = ?', [r.id, t.id])) || 0);
		const last = posts[posts.length - 1].id;
		if (last > readUpTo) await ctx.db.q(`INSERT INTO forum_reads (player_id, thread_id, last_id) VALUES (?, ?, ?)
			ON CONFLICT (player_id, thread_id) DO UPDATE SET last_id = EXCLUDED.last_id`, [r.id, t.id, last]);
	}
	// ses mentions sont lues en ouvrant le sujet
	if (r) await ctx.db.q("UPDATE notifs SET seen = 1 WHERE player_id = ? AND kind = 'mention' AND seen = 0 AND ref IN (SELECT id FROM forum_posts WHERE thread_id = ?)", [r.id, t.id]);
	// @pseudo des messages : seulement les joueurs qui existent (pseudo en minuscules -> pseudo exact), pour en faire des liens
	const names = [...new Set(posts.flatMap(p => mentionNames(p.text)))];
	const mentions = {};
	if (names.length) for (const m of await ctx.db.all(`SELECT pseudo FROM players WHERE is_guest = 0 AND LOWER(pseudo) IN (${names.map(() => '?').join(', ')})`, names))
		mentions[m.pseudo.toLowerCase()] = m.pseudo;
	return {
		thread: { id: t.id, title: t.title, sticky: !!t.sticky, ...(readUpTo !== undefined ? { readUpTo } : {}) },
		posts: posts.map(p => Number(p.as_mod) === 1 ? {
			id: p.id, author: MOD_NAME, mod: true, date: ts(p.created_at), text: p.text, edited: p.edited_at ? ts(p.edited_at) : null,
			...(r && r.id === p.pid ? { mine: true } : {}),      // son propre message : pas « nouveau » pour lui
			...(r && r.is_admin ? { by: p.pseudo } : {}),         // les admins voient qui l'a écrit
		} : ({
			id: p.id, author: p.pseudo, avatar: avatarUrl({ id: p.pid, avatar: p.avatar }), date: ts(p.created_at), text: p.text,
			kubes: p.kubes_found, points: rewardPoints(p), admin: !!p.is_admin, edited: p.edited_at ? ts(p.edited_at) : null,
			...(c => c ? { color: c[2], colorName: c[3] } : {})(chatColorOf(p)),   // couleur du pseudo dans le chat : un rond à côté du pseudo
		})),
		mentions,
	};
}

export async function forumNew(ctx) {
	const me = await needMember(ctx, 'écrire sur le forum.');
	const mod = asMod(ctx, me);
	const title = ctx.text('title', 80), text = rollGames(rewardCodes(ctx.text('text', 4000), mod ? null : me));   // Modération : pas de récompenses
	if (title === '' || text === '') fail('Il faut un titre et un message.');
	await throttle(ctx, me, 'forum_posts');
	// un sujet n'existe jamais sans son premier message
	const id = await ctx.transaction(async () => {
		const id = await ctx.db.insertId('INSERT INTO forum_threads (title, player_id) VALUES (?, ?)', [title, me.id]);
		await notifyMentions(ctx, await ctx.db.insertId('INSERT INTO forum_posts (thread_id, player_id, text, as_mod) VALUES (?, ?, ?, ?)', [id, me.id, text, mod ? 1 : 0]), me.id, text);
		return id;
	});
	return { ok: true, id };
}

export async function forumReply(ctx) {
	const me = await needMember(ctx, 'écrire sur le forum.');
	const t = await ctx.db.one('SELECT id, sticky FROM forum_threads WHERE id = ? AND hidden = 0', [ctx.int('id')]);
	const mod = asMod(ctx, me);
	const text = rollGames(rewardCodes(ctx.text('text', 4000), mod ? null : me));
	if (!t || text === '') fail('Message vide.');
	if (t.sticky && !me.is_admin) fail('Sujet fermé.');
	await throttle(ctx, me, 'forum_posts');
	const pid = await ctx.db.insertId('INSERT INTO forum_posts (thread_id, player_id, text, as_mod) VALUES (?, ?, ?, ?)', [t.id, me.id, text, mod ? 1 : 0]);
	await ctx.db.q('UPDATE forum_threads SET last_post_at = CURRENT_TIMESTAMP WHERE id = ?', [t.id]);
	await notifyMentions(ctx, pid, me.id, text);
	return { ok: true };
}

// modifier son message (l'admin : n'importe lequel) ; le premier message d'un sujet peut aussi en changer le titre
export async function forumEdit(ctx) {
	const me = await needMember(ctx, 'écrire sur le forum.');
	await lockPlayer(ctx, me.id);   // une modification à la fois (mentions comptées par notifyMentions)
	const p = await ctx.db.one('SELECT id, thread_id, player_id, text, as_mod FROM forum_posts WHERE id = ? AND hidden = 0', [ctx.int('id')]);
	if (!p || (p.player_id !== me.id && !me.is_admin)) fail('Impossible.');
	const t = await ctx.db.one('SELECT id, sticky FROM forum_threads WHERE id = ? AND hidden = 0', [p.thread_id]);
	if (!t || (t.sticky && !me.is_admin)) fail('Sujet fermé.');
	if (!me.is_admin && hasGames(p.text)) fail('Un message avec des tirages ne peut plus être modifié.');
	if (!me.is_admin && hasGames(ctx.str('text', 4000))) fail('Les tirages se font dans un nouveau message, pas en modifiant.');
	// récompenses : celles de l'auteur du message (l'admin peut modifier celui d'un autre)
	const author = Number(p.as_mod) === 1 ? null : p.player_id === me.id ? me : await ctx.db.one('SELECT rewards_paid FROM players WHERE id = ?', [p.player_id]);
	const text = rollGames(rewardCodes(ctx.text('text', 4000), author), p.text);   // les tirages déjà faits restent
	if (text === '') fail('Message vide.');
	await ctx.db.q('UPDATE forum_posts SET text = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ?', [text, p.id]);
	await notifyMentions(ctx, p.id, p.player_id, text);   // les joueurs ajoutés en modifiant (les autres sont déjà prévenus)
	const title = ctx.text('title', 80);
	if (title && p.id === await ctx.db.val('SELECT MIN(id) FROM forum_posts WHERE thread_id = ?', [t.id]))
		await ctx.db.q('UPDATE forum_threads SET title = ? WHERE id = ?', [title, t.id]);
	return { ok: true };
}

export async function forumDelete(ctx) {
	const me = await needMe(ctx);
	const p = await ctx.db.one('SELECT id, thread_id, player_id, text FROM forum_posts WHERE id = ?', [ctx.int('id')]);
	if (!p || (p.player_id !== me.id && !me.is_admin)) fail('Impossible.');
	if (!me.is_admin && hasGames(p.text)) fail('Un message avec des tirages ne peut pas être effacé.');
	await ctx.db.q('UPDATE forum_posts SET hidden = 1 WHERE id = ?', [p.id]);
	// le sujet reprend la date de son dernier message encore visible (sinon il remontait comme s'il venait d'avoir une réponse)
	await ctx.db.q('UPDATE forum_threads SET last_post_at = (SELECT MAX(created_at) FROM forum_posts WHERE thread_id = ? AND hidden = 0) WHERE id = ? AND EXISTS (SELECT 1 FROM forum_posts WHERE thread_id = ? AND hidden = 0)', [p.thread_id, p.thread_id, p.thread_id]);
	// plus aucun message visible : le sujet disparaît aussi
	await ctx.db.q('UPDATE forum_threads SET hidden = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM forum_posts WHERE thread_id = ? AND hidden = 0)', [p.thread_id, p.thread_id]);
	return { ok: true };
}

// complétion des pseudos (destinataires d'un message, @mention sur le forum) : 8 joueurs inscrits dont le pseudo commence ainsi
export async function playerSearch(ctx) {
	const me = await needMember(ctx, 'chercher un joueur.');
	const s = ctx.str('q', 20).toLowerCase();
	if (!s) return { pseudos: [] };
	const rows = await ctx.db.all(`SELECT pseudo FROM players WHERE is_guest = 0 AND banned = 0 AND id <> ? AND LOWER(pseudo) LIKE ? ESCAPE '\\'
		ORDER BY LOWER(pseudo) = ? DESC, kubes_found DESC, pseudo LIMIT 8`, [me.id, s.replace(/[\\%_]/g, '\\$&') + '%', s]);
	return { pseudos: rows.map(r => r.pseudo) };
}

// ------------------------------------------------------------------ forums de zone
// sur place seulement (les admins : partout), et seulement s'il y a un kube Forum dans la zone
async function zoneForumOpen(ctx, me, zx, zy) {
	if (me.is_admin) return;
	if (me.px === null || Math.floor(me.px / 32) !== zx || Math.floor(me.py / 32) !== zy) fail('Ce forum n\'est accessible que sur place.', 403);
	const bx = Math.floor(zx * 32 / 256), by = Math.floor(zy * 32 / 256);
	const lx = zx * 32 - bx * 256, ly = zy * 32 - by * 256;
	const has = await ctx.db.val(`SELECT 1 FROM world_edits WHERE gx = ? AND gy = ? AND block = ?
		AND (addr & 255) BETWEEN ? AND ? AND ((addr >> 8) & 255) BETWEEN ? AND ? LIMIT 1`, [bx, by, B_MESSAGE, lx, lx + 31, ly, ly + 31]);
	if (!has) fail('Il n\'y a aucun kube Forum dans cette zone.', 403);
}
async function zonePosts(ctx, zx, zy) {
	const rows = await ctx.db.all(`SELECT z.id, z.text, z.created_at, p.id AS pid, p.pseudo, p.avatar FROM zone_posts z JOIN players p ON p.id = z.player_id
		WHERE z.zx = ? AND z.zy = ? AND z.hidden = 0 ORDER BY z.id`, [zx, zy]);
	return { posts: rows.map(r => ({ id: r.id, author: r.pseudo, pid: r.pid, avatar: avatarUrl({ id: r.pid, avatar: r.avatar }), date: ts(r.created_at), text: r.text })) };
}

export async function zforum(ctx) {
	const me = await needMe(ctx);
	const zx = ctx.int('zx'), zy = ctx.int('zy');
	await zoneForumOpen(ctx, me, zx, zy);
	return zonePosts(ctx, zx, zy);
}

export async function zforumPost(ctx) {
	const me = await needMe(ctx);
	const zx = ctx.int('zx'), zy = ctx.int('zy');
	await zoneForumOpen(ctx, me, zx, zy);
	await needMember(ctx, 'écrire sur le forum de la zone.');
	const text = rollGames(rewardCodes(ctx.text('text', 1000), me));
	if (text === '') fail('Message vide.');
	await throttle(ctx, me, 'zone_posts');
	await ctx.db.q('INSERT INTO zone_posts (zx, zy, player_id, text) VALUES (?, ?, ?, ?)', [zx, zy, me.id, text]);
	return zonePosts(ctx, zx, zy);
}

export async function zforumDelete(ctx) {
	const me = await needMe(ctx);
	const p = await ctx.db.one('SELECT id, player_id, text FROM zone_posts WHERE id = ?', [ctx.int('id')]);
	if (!p || (p.player_id !== me.id && !me.is_admin)) fail('Impossible.');
	if (!me.is_admin && hasGames(p.text)) fail('Un message avec des tirages ne peut pas être effacé.');
	await ctx.db.q('UPDATE zone_posts SET hidden = 1 WHERE id = ?', [p.id]);
	return { ok: true };
}
