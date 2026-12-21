// Admin : journal de l'anti-triche et modération des contenus publiés (forum, forums de zone, photos, commentaires, chat).
import { cfg } from '../../config.mjs';
import { fail } from '../../core/context.mjs';
import { int, ts, jdec } from '../../core/values.mjs';
import { photoThumb } from '../../game/photos.mjs';
import { publish } from '../../realtime.mjs';

export async function cheats(ctx) {
	const pl = ctx.int('player'), page = Math.max(0, ctx.int('page'));
	const [rows, top] = await Promise.all([
		ctx.db.all(`SELECT c.id, c.player_id, c.kind, c.detail, c.x, c.y, c.created_at, p.pseudo, p.cheat_score, p.banned
			FROM cheat_log c JOIN players p ON p.id = c.player_id WHERE ${pl ? 'c.player_id = ?' : '1 = 1'} ORDER BY c.id DESC LIMIT 100 OFFSET ?`,
			pl ? [pl, page * 100] : [page * 100]),
		ctx.db.all(`SELECT id, pseudo, cheat_score, banned, (SELECT COUNT(*) FROM cheat_log c WHERE c.player_id = players.id) AS n,
			(SELECT MAX(created_at) FROM cheat_log c WHERE c.player_id = players.id) AS last FROM players WHERE cheat_score > 0 ORDER BY cheat_score DESC LIMIT 50`),
	]);
	return {
		items: rows.map(r => ({
			id: r.id, player: r.player_id, pseudo: r.pseudo, kind: r.kind, detail: r.detail,
			zone: r.x === null ? null : [Math.floor(r.x / 32), Math.floor(r.y / 32)], date: ts(r.created_at), score: r.cheat_score, banned: !!r.banned,
		})),
		top: top.map(r => ({ id: r.id, pseudo: r.pseudo, score: r.cheat_score, banned: !!r.banned, n: r.n, last: ts(r.last) })),
		autoban: int(cfg('anticheat_autoban', 0)),
	};
}
// pardonner : score remis à zéro (le journal est gardé)
export async function cheatClear(ctx) {
	await ctx.db.q('UPDATE players SET cheat_score = 0 WHERE id = ?', [ctx.int('id')]);
	return { ok: true };
}

// derniers contenus publiés, pour la modération (hidden : ceux déjà masqués)
const MOD_LIST = {
	forum: `SELECT f.id, f.text, f.created_at, f.hidden, p.pseudo, p.id AS pid, t.title AS ctx, t.id AS cid
		FROM forum_posts f JOIN players p ON p.id = f.player_id JOIN forum_threads t ON t.id = f.thread_id WHERE f.hidden = ? ORDER BY f.id DESC`,
	zone: `SELECT z.id, z.text, z.created_at, z.hidden, p.pseudo, p.id AS pid, CONCAT('Zone [', z.zx, '][', z.zy, ']') AS ctx, NULL::int AS cid
		FROM zone_posts z JOIN players p ON p.id = z.player_id WHERE z.hidden = ? ORDER BY z.id DESC`,
	photos: `SELECT ph.id, ph.title AS text, ph.created_at, ph.hidden, p.pseudo, p.id AS pid, CONCAT('Zone [', ph.zx, '][', ph.zy, ']') AS ctx, ph.id AS cid,
		ph.verif, ph.verif_info FROM photos ph JOIN players p ON p.id = ph.player_id WHERE ph.hidden = ? ORDER BY ph.id DESC`,
	// photos que la vérification (game/photoverif.mjs) trouve suspectes
	photosSuspect: `SELECT ph.id, ph.title AS text, ph.created_at, ph.hidden, p.pseudo, p.id AS pid, CONCAT('Zone [', ph.zx, '][', ph.zy, ']') AS ctx, ph.id AS cid,
		ph.verif, ph.verif_info FROM photos ph JOIN players p ON p.id = ph.player_id WHERE ph.hidden = ? AND ph.verif = 1 ORDER BY ph.id DESC`,
	comments: `SELECT c.id, c.text, c.created_at, c.hidden, p.pseudo, p.id AS pid, ph.title AS ctx, ph.id AS cid
		FROM photo_comments c JOIN players p ON p.id = c.player_id JOIN photos ph ON ph.id = c.photo_id WHERE c.hidden = ? ORDER BY c.id DESC`,
	chat: `SELECT c.id, c.text, c.created_at, c.hidden, p.pseudo, p.id AS pid,
		CASE c.channel WHEN 'g' THEN 'Chat général' WHEN 'm' THEN 'Chat du musée' WHEN 'p' THEN CONCAT('Chat de proximité [', c.zx, '][', c.zy, ']')
			WHEN 'c' THEN CONCAT('Chat du groupe [', COALESCE((SELECT tag FROM groupes WHERE id = c.zx), '?'), ']') ELSE CONCAT('Chat de la zone [', c.zx, '][', c.zy, ']') END AS ctx, NULL::int AS cid
		FROM chat_messages c JOIN players p ON p.id = c.player_id WHERE c.hidden = ? ORDER BY c.id DESC`,
};
export async function modList(ctx) {
	const type = ctx.str('type', 20);
	if (!Object.hasOwn(MOD_LIST, type) || type === 'photosSuspect') fail('Type inconnu.');
	const page = Math.max(0, ctx.int('page'));
	const sql = type === 'photos' && ctx.int('suspect') ? MOD_LIST.photosSuspect : MOD_LIST[type];
	const rows = await ctx.db.all(sql + ' LIMIT 50 OFFSET ?', [ctx.int('hidden') ? 1 : 0, page * 50]);
	return {
		items: rows.map(r => ({
			id: r.id, text: r.text, date: ts(r.created_at), hidden: !!r.hidden, author: r.pseudo, authorId: r.pid, ctx: r.ctx, ctxId: r.cid,
			thumb: type === 'photos' ? photoThumb(r.id, !!r.hidden) : null,
			// anti-triche : null pas vérifiée, 0 rien à redire, 1 suspecte, 2 impossible à vérifier ; info : le détail
			verif: type === 'photos' ? r.verif ?? null : undefined, verifInfo: type === 'photos' ? jdec(r.verif_info, null) : undefined,
		})),
	};
}

// ------------------------------------------------------------------ photos retenues (game/photoverif.mjs) : à publier ou refuser
// À modérer : retenues et déjà vérifiées (suspectes, pas vérifiables, textures différentes), ou pas vérifiées après une minute
// (file pleine, serveur relancé) ; celles en cours de vérification n'y sont pas encore
const HELD = `ph.hidden = 2 AND (ph.verif IS NOT NULL OR ph.created_at < (now() AT TIME ZONE 'utc') - INTERVAL '1' MINUTE)`;
export const heldCount = db => db.val(`SELECT COUNT(*) FROM photos ph WHERE ${HELD}`);
export async function photosHeld(ctx) {
	if (ctx.int('count')) return { total: await heldCount(ctx.db) };   // pastille seulement
	const page = Math.max(0, ctx.int('page'));
	const [total, rows] = await Promise.all([heldCount(ctx.db), ctx.db.all(`SELECT ph.id, ph.title, ph.created_at, ph.zx, ph.zy, ph.w, ph.h, ph.verif, ph.verif_info, ph.shot,
		p.pseudo, p.id AS pid, p.banned FROM photos ph JOIN players p ON p.id = ph.player_id WHERE ${HELD} ORDER BY ph.id LIMIT 30 OFFSET ?`, [page * 30])]);
	return {
		total,
		items: rows.map(r => {
			const shot = jdec(r.shot, null);
			return {
				id: r.id, title: r.title, date: ts(r.created_at), zone: [r.zx, r.zy], w: r.w, h: r.h, author: r.pseudo, authorId: r.pid, banned: !!r.banned,
				img: photoThumb(r.id, true).replace('_t.jpg', '.jpg'), thumb: photoThumb(r.id, true),
				verif: r.verif ?? null, verifInfo: jdec(r.verif_info, null), fx: shot ? shot.fx : null,
			};
		}),
	};
}
// publier (ok = 1) ou refuser (masquée) une photo retenue
export async function photoDecide(ctx) {
	const id = ctx.int('id'), ok = !!ctx.int('ok');
	const n = await ctx.db.q('UPDATE photos SET hidden = ? WHERE id = ? AND hidden = 2', [ok ? 0 : 1, id]);
	if (!n?.rowCount && !(await ctx.db.val('SELECT 1 FROM photos WHERE id = ?', [id]))) fail('Photo introuvable.', 404);
	return { ok: true, left: await heldCount(ctx.db) };
}

// masquer / rétablir un contenu
const MOD_TABLES = { forum: 'forum_posts', zone: 'zone_posts', photos: 'photos', comments: 'photo_comments', chat: 'chat_messages' };
export async function modSet(ctx) {
	const type = ctx.str('type', 20);
	if (!Object.hasOwn(MOD_TABLES, type)) fail('Type inconnu.');
	const t = MOD_TABLES[type];
	const id = ctx.int('id'), hidden = ctx.int('hidden') ? 1 : 0;
	await ctx.db.q(`UPDATE ${t} SET hidden = ? WHERE id = ?`, [hidden, id]);
	if (t === 'chat_messages' && hidden) publish({ t: 'chatdel', id });   // disparaît aussi des chats ouverts
	return { ok: true };
}

// ------------------------------------------------------------------ messagerie : messages signalés par les joueurs
// Les admins ne lisent que les discussions où un message a été signalé (pas les autres).
export async function msgReports(ctx) {
	const done = ctx.int('done') ? 1 : 0;
	const rows = await ctx.db.all(`SELECT r.id, r.post_id, r.thread_id, r.reason, r.created_at, t.subject, x.text, x.hidden, a.pseudo AS author, a.id AS author_id, b.pseudo AS reporter
		FROM msg_reports r JOIN msg_posts x ON x.id = r.post_id JOIN msg_threads t ON t.id = r.thread_id
			JOIN players a ON a.id = x.player_id JOIN players b ON b.id = r.reporter_id
		WHERE r.done = ? ORDER BY r.id DESC LIMIT 100`, [done]);
	return { reports: rows.map(r => ({ id: r.id, post: r.post_id, thread: r.thread_id, subject: r.subject, text: r.text, hidden: !!r.hidden,
		author: r.author, authorId: r.author_id, reporter: r.reporter, reason: r.reason, date: ts(r.created_at) })) };
}
export async function msgReportThread(ctx) {
	const id = ctx.int('thread');
	if (!(await ctx.db.val('SELECT 1 FROM msg_reports WHERE thread_id = ?', [id]))) fail('Seules les discussions signalées peuvent être lues.', 403);
	const t = await ctx.db.one('SELECT id, subject FROM msg_threads WHERE id = ?', [id]);
	const members = (await ctx.db.all('SELECT p.pseudo FROM msg_members m JOIN players p ON p.id = m.player_id WHERE m.thread_id = ? ORDER BY p.pseudo', [id])).map(r => r.pseudo);
	const posts = await ctx.db.all(`SELECT x.id, x.text, x.hidden, x.as_admin, x.created_at, p.pseudo, (SELECT COUNT(*) FROM msg_reports r WHERE r.post_id = x.id) AS reports
		FROM msg_posts x JOIN players p ON p.id = x.player_id WHERE x.thread_id = ? ORDER BY x.id`, [id]);
	return { thread: { id: t.id, subject: t.subject, members, posts: posts.map(x => ({ id: x.id, author: x.as_admin ? `Administration (${x.pseudo})` : x.pseudo,
		text: x.text, hidden: !!x.hidden, reports: x.reports, date: ts(x.created_at) })) } };
}
// signalement traité ; hide : masquer le message (ou le rétablir avec hide = 0)
export async function msgReportDone(ctx) {
	const r = await ctx.db.one('SELECT id, post_id FROM msg_reports WHERE id = ?', [ctx.int('id')]);
	if (!r) fail('Signalement introuvable.', 404);
	if (ctx.in.hide !== undefined) await ctx.db.q('UPDATE msg_posts SET hidden = ? WHERE id = ?', [ctx.int('hide') ? 1 : 0, r.post_id]);
	await ctx.db.q('UPDATE msg_reports SET done = 1 WHERE post_id = ?', [r.post_id]);
	return { ok: true };
}
