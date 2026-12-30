// Messagerie entre joueurs (page messages.html) : boîte de réception, discussion, nouvelle discussion, réponse, suppression,
// joueurs bloqués, signalement. Voir server/game/messages.mjs.
import { fail } from '../core/context.mjs';
import { int, vals, ts } from '../core/values.mjs';
import { needMember, avatarUrl } from '../game/players.mjs';
import { rewardCodes, rollGames, excerpt } from '../game/jeux.mjs';
import { msgMember, msgLimits, msgPost, msgCreate, blockedBy, signer, MSG_MAX_TO, MSG_LEN, STAFF_NAME } from '../game/messages.mjs';
import { notifCount } from '../game/notifs.mjs';

const WHY = 'utiliser la messagerie.';
// participants vus par un joueur : « Administration » pour l'admin d'une discussion de l'administration ; dans une discussion
// avec le staff, un joueur voit « Staff de Kube » à la place des admins (les admins, eux, voient les pseudos)
async function membersOf(ctx, t, me) {
	const rows = (await ctx.db.all('SELECT p.id, p.pseudo, p.is_admin FROM msg_members m JOIN players p ON p.id = m.player_id WHERE m.thread_id = ? ORDER BY p.pseudo', [t.id]))
		.filter(r => r.id !== me.id);
	if (t.staff && !me.is_admin) return [...(rows.some(r => r.is_admin) ? [STAFF_NAME] : []), ...rows.filter(r => !r.is_admin).map(r => r.pseudo)];
	return rows.map(r => t.admin && r.id === t.created_by ? 'Administration' : r.pseudo);
}

// boîte de réception : 20 discussions par page, la plus récente d'abord
export async function msgList(ctx) {
	const me = await needMember(ctx, WHY);
	const per = 20, page = Math.max(0, Math.min(500, ctx.int('page')));
	const total = await ctx.db.val('SELECT COUNT(*) FROM msg_members WHERE player_id = ? AND hidden = 0', [me.id]);
	const rows = await ctx.db.all(`SELECT t.id, t.subject, t.admin, t.staff, t.created_by, t.last_at, t.last_post_id, m.last_read,
			(SELECT COUNT(*) FROM msg_posts x WHERE x.thread_id = t.id) AS posts, p.player_id AS last_author, p.as_admin AS last_admin, a.pseudo AS last_pseudo, p.text AS last_text, p.hidden AS last_hidden
		FROM msg_members m JOIN msg_threads t ON t.id = m.thread_id JOIN msg_posts p ON p.id = t.last_post_id LEFT JOIN players a ON a.id = p.player_id
		WHERE m.player_id = ? AND m.hidden = 0 ORDER BY t.last_post_id DESC LIMIT ? OFFSET ?`, [me.id, per, page * per]);
	const threads = [];
	for (const t of rows) threads.push({
		id: t.id, subject: t.subject, admin: !!t.admin, staff: !!t.staff, with: await membersOf(ctx, t, me), posts: t.posts, date: ts(t.last_at),
		unread: t.last_post_id > t.last_read && t.last_author !== me.id,
		last: t.last_admin ? signer(t.last_admin) : t.last_author === me.id ? null : t.last_pseudo,
		preview: t.last_hidden ? null : excerpt(t.last_text, 70),   // début du dernier message (aperçu sous l'enveloppe)
	});
	return { threads, total, per, nf: await notifCount(ctx, me) };
}

// une discussion : ses messages (lus en l'ouvrant)
export async function msgThread(ctx) {
	const me = await needMember(ctx, WHY);
	const t = await msgMember(ctx, me, ctx.int('id'));
	const posts = await ctx.db.all(`SELECT x.id, x.text, x.as_admin, x.created_at, x.hidden, p.id AS pid, p.pseudo, p.avatar, p.avatar_px, p.avatar40, p.avatar24 FROM msg_posts x
		JOIN players p ON p.id = x.player_id WHERE x.thread_id = ? ORDER BY x.id`, [t.id]);
	await ctx.db.q('UPDATE msg_members SET last_read = ? WHERE thread_id = ? AND player_id = ?', [t.last_post_id, t.id, me.id]);
	const others = await ctx.db.all('SELECT player_id FROM msg_members WHERE thread_id = ? AND player_id <> ?', [t.id, me.id]);
	return {
		thread: {
			id: t.id, subject: t.subject, admin: !!t.admin, staff: !!t.staff, with: await membersOf(ctx, t, me),
			asMod: !!t.staff && !!me.is_admin,   // case « Répondre au nom de la Modération »
			// réponse impossible : tout seul, ou bloqué par quelqu'un de la discussion
			canReply: others.length > 0 && !(await blockedBy(ctx, me, others.map(o => o.player_id))),
			posts: posts.map(x => ({
				id: x.id, date: ts(x.created_at), mine: x.pid === me.id,
				author: x.as_admin ? signer(x.as_admin) : x.pseudo, admin: !!x.as_admin, ...(x.as_admin ? {} : { pid: x.pid }),
				avatar: x.as_admin ? null : avatarUrl({ ...x, id: x.pid }, 40),
				text: x.hidden ? null : x.text,   // masqué par la modération
			})),
		},
		nf: await notifCount(ctx, me),
	};
}

// destinataires « pseudo1, pseudo2 » -> joueurs (inscrits, pas bannis, pas soi-même)
async function recipients(ctx, me, raw) {
	const names = [...new Set(String(raw ?? '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean).map(s => s.toLowerCase()))];
	if (!names.length) fail('À qui voulez-vous écrire ?');
	if (names.length > MSG_MAX_TO) fail(`${MSG_MAX_TO} destinataires au plus.`);
	const out = [];
	for (const n of names) {
		const p = await ctx.db.one('SELECT id, pseudo, is_guest, banned FROM players WHERE LOWER(pseudo) = ?', [n]);
		if (!p || p.is_guest) fail(`Joueur inconnu : ${n}.`);
		if (p.banned) fail(`${p.pseudo} ne peut pas recevoir de message.`);
		if (p.id === me.id) fail('Vous ne pouvez pas vous écrire à vous-même.');
		out.push(p);
	}
	return out;
}

export async function msgNew(ctx) {
	const me = await needMember(ctx, WHY);
	const staff = !!ctx.in.staff;   // « Contacter le staff » : tous les admins
	if (staff && me.is_admin) fail('Vous faites partie du staff.');
	const to = staff ? await ctx.db.all('SELECT id FROM players WHERE is_admin = 1 AND banned = 0 AND is_guest = 0') : await recipients(ctx, me, ctx.in.to);
	if (staff && !to.length) fail('Personne du staff pour le moment : réessayez plus tard.');
	const subject = ctx.text('subject', 60), text = rollGames(rewardCodes(ctx.text('text', MSG_LEN), me));
	if (!subject) fail('Il faut un sujet.');
	if (!text) fail('Message vide.');
	if (staff) {
		await msgLimits(ctx, me, true);
		return { id: await msgCreate(ctx, me.id, [me.id, ...to.map(p => p.id)], subject, text, 0, 1) };
	}
	const who = await blockedBy(ctx, me, to.map(p => p.id));
	if (who) fail(`${who} ne reçoit pas vos messages.`);
	await msgLimits(ctx, me, true);
	const id = await msgCreate(ctx, me.id, [me.id, ...to.map(p => p.id)], subject, text);
	return { id };
}

export async function msgReply(ctx) {
	const me = await needMember(ctx, WHY);
	const t = await msgMember(ctx, me, ctx.int('id'));
	const text = rollGames(rewardCodes(ctx.text('text', MSG_LEN), me));
	if (!text) fail('Message vide.');
	const others = (await ctx.db.all('SELECT player_id FROM msg_members WHERE thread_id = ? AND player_id <> ?', [t.id, me.id])).map(o => o.player_id);
	if (!others.length) fail('Personne d\'autre dans cette discussion.');
	const who = await blockedBy(ctx, me, others);
	if (who) fail(`${who} ne reçoit pas vos messages.`);
	await msgLimits(ctx, me, false);
	// un admin qui répond dans une discussion de l'administration signe « Administration » ; avec le staff : son pseudo, ou
	// « Modération » s'il coche la case
	await msgPost(ctx, t.id, me.id, text, !me.is_admin ? 0 : t.admin ? 1 : t.staff && ctx.int('mod') === 1 ? 2 : 0);
	return { ok: true };
}

// supprimer de sa boîte (revient si quelqu'un répond) ; ids : plusieurs d'un coup
export async function msgDelete(ctx) {
	const me = await needMember(ctx, WHY);
	const ids = vals(ctx.in.ids).slice(0, 100).map(int).filter(n => n > 0);
	if (ids.length) await ctx.db.q(`UPDATE msg_members SET hidden = 1 WHERE player_id = ? AND thread_id IN (${ids.map(() => '?').join(', ')})`, [me.id, ...ids]);
	return { ok: true, nf: await notifCount(ctx, me) };
}

// joueurs bloqués : liste ; { pseudo, on } bloque ou débloque
export async function msgBlocks(ctx) {
	const me = await needMember(ctx, WHY);
	if (ctx.in.pseudo !== undefined) {
		const p = await ctx.db.one('SELECT id, pseudo, is_admin FROM players WHERE LOWER(pseudo) = LOWER(?) AND is_guest = 0', [ctx.str('pseudo', 20)]);
		if (!p) fail('Joueur inconnu.');
		if (p.id === me.id) fail('Impossible.');
		if (ctx.int('on')) {
			if (p.is_admin) fail('Vous ne pouvez pas bloquer un administrateur.');
			await ctx.db.q('INSERT INTO msg_blocks (player_id, blocked_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [me.id, p.id]);
		} else await ctx.db.q('DELETE FROM msg_blocks WHERE player_id = ? AND blocked_id = ?', [me.id, p.id]);
	}
	const rows = await ctx.db.all('SELECT p.pseudo, b.created_at FROM msg_blocks b JOIN players p ON p.id = b.blocked_id WHERE b.player_id = ? ORDER BY p.pseudo', [me.id]);
	return { blocks: rows.map(r => ({ pseudo: r.pseudo, date: ts(r.created_at) })) };
}

// signaler un message à la modération (une fois par message et par joueur)
export async function msgReport(ctx) {
	const me = await needMember(ctx, WHY);
	const post = await ctx.db.one('SELECT x.id, x.thread_id, x.player_id FROM msg_posts x JOIN msg_members m ON m.thread_id = x.thread_id AND m.player_id = ? WHERE x.id = ?', [me.id, ctx.int('post')]);
	if (!post) fail('Ce message n\'existe pas (ou plus).', 404);
	if (post.player_id === me.id) fail('C\'est votre propre message.');
	if (!(await ctx.db.val('SELECT 1 FROM msg_reports WHERE post_id = ? AND reporter_id = ?', [post.id, me.id])))
		await ctx.db.q('INSERT INTO msg_reports (post_id, thread_id, reporter_id, reason) VALUES (?, ?, ?, ?)', [post.id, post.thread_id, me.id, ctx.str('reason', 200)]);
	return { ok: true };
}
