// Messagerie entre joueurs (enveloppe de la barre du haut, page messages.html), refaite d'après celle de Muxxu : des discussions
// (sujet + messages à la suite), à deux ou à plusieurs. Tables msg_threads, msg_members (last_read : dernier message lu,
// hidden : discussion supprimée de sa boîte, elle revient si quelqu'un répond), msg_posts, msg_blocks, msg_reports.
// Messages de l'administration (panneau admin, /msg) : discussion « admin », messages signés « Administration » ; le joueur
// peut répondre, l'admin qui a écrit reçoit la réponse.
// Contacter le staff (plainte, problème) : discussion « staff » entre le joueur et tous les admins ; le joueur voit « Staff de Kube »
// pour les admins de la discussion, un admin y répond sous son pseudo ou au nom de « Modération » (as_admin = 2).
import { fail } from '../core/context.mjs';
import { lockPlayer } from './players.mjs';

export const MSG_MAX_TO = 10;            // destinataires d'une nouvelle discussion
export const MSG_NEW_HOUR = 10;          // nouvelles discussions par heure
export const MSG_POSTS_HOUR = 60;        // messages par heure
export const MSG_LEN = 2000;
export const STAFF_NAME = 'Staff de Kube';
// signature d'un message écrit par un admin pour l'équipe (msg_posts.as_admin) : 1 « Administration », 2 « Modération »
export const signer = asAdmin => asAdmin === 2 ? 'Modération' : 'Administration';   // (le même nom qu'au forum : MOD_NAME)

// nombre de discussions avec du nouveau, la plus récente (rappel en jeu), pour l'enveloppe
export async function msgCount(ctx, me) {
	const rows = await ctx.db.all(`SELECT t.id, t.subject, t.admin, t.last_post_id, p.player_id AS author, p.as_admin, a.pseudo
		FROM msg_members m JOIN msg_threads t ON t.id = m.thread_id JOIN msg_posts p ON p.id = t.last_post_id LEFT JOIN players a ON a.id = p.player_id
		WHERE m.player_id = ? AND m.hidden = 0 AND t.last_post_id > m.last_read AND p.player_id <> ?
		ORDER BY t.last_post_id DESC LIMIT 99`, [me.id, me.id]);
	const l = rows[0];
	return { n: rows.length, top: l ? l.last_post_id : 0, last: l ? { thread: l.id, subject: l.subject, from: l.as_admin ? signer(l.as_admin) : l.pseudo } : null };
}

// un membre de la discussion (sinon : erreur)
export async function msgMember(ctx, me, id) {
	const t = await ctx.db.one(`SELECT t.*, m.last_read, m.hidden FROM msg_threads t JOIN msg_members m ON m.thread_id = t.id AND m.player_id = ?
		WHERE t.id = ?`, [me.id, id]);
	if (!t) fail('Cette discussion n\'existe pas (ou plus).', 404);
	return t;
}

// limites contre le spam (les admins n'en ont pas), sous le verrou du joueur : un envoi à la fois
export async function msgLimits(ctx, me, newThread) {
	if (me.is_admin) return;
	await lockPlayer(ctx, me.id);
	if (await ctx.db.val("SELECT 1 FROM msg_posts WHERE player_id = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '5' SECOND LIMIT 1", [me.id])) fail('Doucement ! Attendez quelques secondes avant d\'écrire à nouveau.', 429);
	if (await ctx.db.val("SELECT COUNT(*) FROM msg_posts WHERE player_id = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '1' HOUR", [me.id]) >= MSG_POSTS_HOUR)
		fail(`Limite atteinte : ${MSG_POSTS_HOUR} messages par heure. Réessayez plus tard.`, 429);
	if (newThread && await ctx.db.val(`SELECT COUNT(*) FROM msg_threads WHERE created_by = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '1' HOUR`, [me.id]) >= MSG_NEW_HOUR)
		fail(`Limite atteinte : ${MSG_NEW_HOUR} nouvelles discussions par heure. Réessayez plus tard.`, 429);
}

// message ajouté : la discussion revient dans la boîte de chacun, l'auteur l'a lue
export async function msgPost(ctx, threadId, authorId, text, asAdmin = 0) {
	const id = await ctx.db.insertId('INSERT INTO msg_posts (thread_id, player_id, text, as_admin) VALUES (?, ?, ?, ?)', [threadId, authorId, text, asAdmin]);
	await ctx.db.q('UPDATE msg_threads SET last_post_id = ?, last_at = CURRENT_TIMESTAMP WHERE id = ?', [id, threadId]);
	await ctx.db.q('UPDATE msg_members SET hidden = 0 WHERE thread_id = ?', [threadId]);
	await ctx.db.q('UPDATE msg_members SET last_read = ? WHERE thread_id = ? AND player_id = ?', [id, threadId, authorId]);
	return id;
}

// nouvelle discussion ; members : identifiants des joueurs (l'auteur compris) ; staff : discussion avec le staff
export async function msgCreate(ctx, authorId, members, subject, text, admin = 0, staff = 0) {
	const id = await ctx.db.insertId('INSERT INTO msg_threads (subject, created_by, admin, staff) VALUES (?, ?, ?, ?)', [subject, authorId, admin, staff]);
	for (const pid of new Set(members)) await ctx.db.q('INSERT INTO msg_members (thread_id, player_id) VALUES (?, ?)', [id, pid]);
	await msgPost(ctx, id, authorId, text, admin);
	return id;
}

// a-t-il été bloqué par l'un de ces joueurs ?
export async function blockedBy(ctx, me, ids) {
	if (!ids.length || me.is_admin) return null;
	return ctx.db.val(`SELECT p.pseudo FROM msg_blocks b JOIN players p ON p.id = b.player_id WHERE b.blocked_id = ? AND b.player_id IN (${ids.map(() => '?').join(', ')}) LIMIT 1`, [me.id, ...ids]);
}
