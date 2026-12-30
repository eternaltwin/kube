// Forum d'un groupe (forums?g=TAG : la page du forum de Kube, src/js/pages/forums.js, mêmes réponses que forum_list et forum_thread) :
// lu et écrit par ses membres seulement, et par les administrateurs (modération).
// Dans cette base : le forum d'Eternaltwin n'a qu'une section publique pour Kube, sans sections privées par groupe.
// Le chef et les adjoints épinglent, verrouillent et effacent les sujets, et effacent les messages ; chacun modifie et efface les siens.
// Un sujet peut avoir un sondage, comme sur le forum de Kube (rangé sous -id du sujet, voir schema.sql).
// Sujets non lus (messages et votes des autres), sujets suivis : game/groupe-journal.mjs.
// Nombre de messages et dernier message de chaque sujet tenus à jour dans groupe_sujets : la liste se lit sans rien compter.
import { fail } from '../core/context.mjs';
import { ts } from '../core/values.mjs';
import { avatarUrl, throttle, needMember } from '../game/players.mjs';
import { rewardCodes, rollGames, hasGames } from '../game/jeux.mjs';
import { topicCount, pollsDrop } from '../game/groupes.mjs';
import { readFrom, topicRead, newsReadAll, notifyFollowers, groupLog, groupNews } from '../game/groupe-journal.mjs';
import { groupOf, rankOf, powerOf, act, ADJ } from './groupes.mjs';
import { pollIn, pollSave, pollOut, pollVote } from './forum.mjs';

const TOPICS_PAGE = 30, TEXT_MAX = 2000;   // comme le forum de Kube (FORUM_PAGE, champ de 2 000 caractères)

// membre du groupe (ou administrateur) : son rang et son pouvoir
async function reader(ctx, me, lock = false) {
	const g = await groupOf(ctx, lock);
	const rank = await rankOf(ctx, g.id, me.id);
	if (rank < 0 && !me.is_admin) fail('Le forum du groupe est réservé à ses membres.', 403);
	return { g, rank, power: powerOf(me, rank) };
}
const textOf = (ctx, me, old = null) => {
	const t = rollGames(rewardCodes(ctx.text('text', TEXT_MAX), me), old);   // récompenses {r=…} et tirages, comme sur le forum
	if (t === '') fail('Message vide.');
	return t;
};
const topicOf = async (ctx, g) => {
	const s = await ctx.db.one('SELECT * FROM groupe_sujets WHERE id = ? AND groupe_id = ?', [ctx.int('s'), g.id]);
	if (!s) fail('Ce sujet n\'existe plus.', 404);
	return s;
};

const look = async ctx => needMember(ctx, 'lire le forum d\'un groupe.');   // lecture : sans verrou ni transaction

// liste des sujets : épinglés, puis les plus récemment actifs
export async function groupForum(ctx) {
	const me = await look(ctx);
	const { g, power } = await reader(ctx, me);
	const total = Number(await ctx.db.val('SELECT COUNT(*) FROM groupe_sujets WHERE groupe_id = ?', [g.id]));
	const pages = Math.max(1, Math.ceil(total / TOPICS_PAGE)), page = Math.min(pages, Math.max(1, ctx.int('page') || 1));
	// unread : messages des autres pas encore lus ; vote : un autre a voté au sondage depuis (rien des deux pour qui n'est pas membre)
	const from = await readFrom(ctx, g.id, me.id), base = 'GREATEST(CAST(? AS INTEGER), COALESCE(x.last_id, 0))';
	const rows = await ctx.db.all(`SELECT s.id, s.title, s.sticky, s.closed, s.n, s.player_id, s.last_post_at, a.pseudo AS author, l.pseudo AS last,
		(SELECT COUNT(*) FROM groupe_messages gm WHERE gm.sujet_id = s.id AND gm.player_id <> ? AND gm.id > ${base}) AS unread,
		CASE WHEN s.vote_by IS DISTINCT FROM CAST(? AS INTEGER) AND s.vote_id > ${base} THEN 1 ELSE 0 END AS vote
		FROM groupe_sujets s LEFT JOIN forum_reads x ON x.player_id = ? AND x.thread_id = -s.id
		LEFT JOIN players a ON a.id = s.player_id LEFT JOIN players l ON l.id = s.last_player_id
		WHERE s.groupe_id = ? ORDER BY s.sticky DESC, s.last_post_at DESC, s.id DESC LIMIT ${TOPICS_PAGE} OFFSET ${(page - 1) * TOPICS_PAGE}`, [me.id, from ?? 0, me.id, from ?? 0, me.id, g.id]);
	return {
		group: { tag: g.tag, name: g.name }, power, page, pages, ...(from === null ? {} : { unreadThreads: (await groupNews(ctx, me.id))[g.id]?.forum ?? 0 }),
		threads: rows.map(s => ({ id: s.id, title: s.title, pinned: !!s.sticky, closed: !!s.closed, replies: s.n - 1, author: s.author ?? 'Ancien joueur', pid: s.player_id,
			...(from === null ? {} : { unread: Number(s.unread), ...(s.vote ? { vote: true } : {}) }),
			last: { author: s.last ?? '', date: ts(s.last_post_at) } })),
	};
}

// un sujet et tous ses messages (la page les découpe, comme forum_thread)
export async function groupTopic(ctx) {
	const me = await look(ctx);
	const { g, rank, power } = await reader(ctx, me);
	const s = await topicOf(ctx, g);
	const rows = await ctx.db.all(`SELECT m.id, m.text, m.created_at, m.edited_at, p.id AS pid, p.pseudo, p.avatar FROM groupe_messages m
		LEFT JOIN players p ON p.id = m.player_id WHERE m.sujet_id = ? ORDER BY m.id`, [s.id]);
	// membre : lu en l'ouvrant (messages et votes) ; readUpTo : dernier message déjà lu avant ; follow : sujet suivi ou non
	let mine = {};
	if (rank >= 0) {
		const readUpTo = Math.max(await readFrom(ctx, g.id, me.id), Number(await ctx.db.val('SELECT last_id FROM forum_reads WHERE player_id = ? AND thread_id = ?', [me.id, -s.id])) || 0);
		await topicRead(ctx, s.id, me.id, Math.max(rows.at(-1)?.id ?? 0, s.vote_id));
		mine = { readUpTo, follow: !!(await ctx.db.val('SELECT 1 FROM groupe_suivis WHERE player_id = ? AND sujet_id = ?', [me.id, s.id])) };
	}
	return {
		group: { tag: g.tag, name: g.name }, power,
		thread: { id: s.id, title: s.title, pinned: !!s.sticky, closed: !!s.closed, ...mine, poll: await pollOut(ctx, -s.id, me, !!s.closed) },
		posts: rows.map(m => ({ id: m.id, author: m.pseudo ?? 'Ancien joueur', pid: m.pid ?? 0, avatar: m.pid ? avatarUrl({ id: m.pid, avatar: m.avatar }) : null,
			text: m.text, date: ts(m.created_at), edited: m.edited_at ? ts(m.edited_at) : null })),
	};
}

export async function groupTopicNew(ctx) {
	return act(ctx, async me => {
		const { g } = await reader(ctx, me, true);
		const title = ctx.text('title', 80);
		if (title === '') fail('Donnez un titre au sujet.');
		const text = textOf(ctx, me), poll = pollIn(ctx.in.poll);
		await throttle(ctx, me, 'groupe_messages');
		const id = await ctx.db.insertId('INSERT INTO groupe_sujets (groupe_id, player_id, title, last_player_id) VALUES (?, ?, ?, ?)', [g.id, me.id, title, me.id]);
		const mid = await ctx.db.insertId('INSERT INTO groupe_messages (sujet_id, player_id, text) VALUES (?, ?, ?)', [id, me.id, text]);
		await ctx.db.q('UPDATE groupe_sujets SET last_id = ? WHERE id = ?', [mid, id]);
		await groupLog(ctx, g.id, 'topic', me.id, { ref: id, text: title });
		if (poll) await pollSave(ctx, -id, poll);
		return { ok: true, id };
	});
}
export async function groupPost(ctx) {
	return act(ctx, async me => {
		const { g } = await reader(ctx, me, true);
		const s = await topicOf(ctx, g);
		if (s.closed) fail('Ce sujet est verrouillé : on ne peut plus y répondre.');
		const text = textOf(ctx, me);
		await throttle(ctx, me, 'groupe_messages');
		const mid = await ctx.db.insertId('INSERT INTO groupe_messages (sujet_id, player_id, text) VALUES (?, ?, ?)', [s.id, me.id, text]);
		await ctx.db.q('UPDATE groupe_sujets SET n = n + 1, last_id = ?, last_player_id = ?, last_post_at = CURRENT_TIMESTAMP WHERE id = ?', [mid, me.id, s.id]);
		await notifyFollowers(ctx, s, me.id);
		await groupLog(ctx, g.id, 'msg', me.id, { ref: s.id, text: s.title });
		return { ok: true };
	});
}
// modifier son message (le premier : aussi le titre du sujet) ; un administrateur : n'importe lequel
export async function groupPostEdit(ctx) {
	return act(ctx, async me => {
		const { g } = await reader(ctx, me, true);
		const m = await ctx.db.one(`SELECT m.id, m.sujet_id, m.player_id, m.text, s.closed, s.title FROM groupe_messages m JOIN groupe_sujets s ON s.id = m.sujet_id
			WHERE m.id = ? AND s.groupe_id = ?`, [ctx.int('id'), g.id]);
		if (!m || (m.player_id !== me.id && !me.is_admin)) fail('Impossible.');
		if (m.closed && !me.is_admin) fail('Ce sujet est verrouillé : ses messages ne se modifient plus.');
		if (!me.is_admin && hasGames(m.text)) fail('Un message avec des tirages ne peut plus être modifié.');
		if (!me.is_admin && hasGames(ctx.str('text', TEXT_MAX))) fail('Les tirages se font dans un nouveau message, pas en modifiant.');
		await ctx.db.q('UPDATE groupe_messages SET text = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ?', [textOf(ctx, me, m.text), m.id]);
		const title = ctx.text('title', 80);
		if (title && m.id === await ctx.db.val('SELECT MIN(id) FROM groupe_messages WHERE sujet_id = ?', [m.sujet_id]))
			await ctx.db.q('UPDATE groupe_sujets SET title = ? WHERE id = ?', [title, m.sujet_id]);
		if (m.player_id !== me.id) await groupLog(ctx, g.id, 'postedit', me.id, { ref: m.sujet_id, text: m.title, target: m.player_id });
		return { ok: true };
	});
}
// effacer un message : le sien, ou n'importe lequel pour le chef et les adjoints ; le premier message : le sujet entier
export async function groupPostDelete(ctx) {
	return act(ctx, async me => {
		const { g, power } = await reader(ctx, me, true);
		const m = await ctx.db.one(`SELECT m.id, m.sujet_id, m.player_id, m.text, s.title FROM groupe_messages m JOIN groupe_sujets s ON s.id = m.sujet_id
			WHERE m.id = ? AND s.groupe_id = ?`, [ctx.int('id'), g.id]);
		if (!m || (m.player_id !== me.id && power < ADJ)) fail('Impossible.');
		if (!me.is_admin && hasGames(m.text)) fail('Un message avec des tirages ne peut pas être effacé.');
		if (m.id === await ctx.db.val('SELECT MIN(id) FROM groupe_messages WHERE sujet_id = ?', [m.sujet_id])) {
			if (power < ADJ && Number(await ctx.db.val('SELECT n FROM groupe_sujets WHERE id = ?', [m.sujet_id])) > 1)
				fail('Ce sujet a des réponses : seuls le chef et les adjoints peuvent l\'effacer.');
			await ctx.db.q('DELETE FROM groupe_messages WHERE sujet_id = ?', [m.sujet_id]);
			await pollsDrop(ctx, 'id', m.sujet_id);
			await ctx.db.q('DELETE FROM groupe_sujets WHERE id = ?', [m.sujet_id]);
			await groupLog(ctx, g.id, 'topicdel', me.id, { text: m.title, target: m.player_id === me.id ? null : m.player_id });
			return { ok: true, topicGone: true };
		}
		await ctx.db.q('DELETE FROM groupe_messages WHERE id = ?', [m.id]);
		await topicCount(ctx, m.sujet_id);
		if (m.player_id !== me.id) await groupLog(ctx, g.id, 'postdel', me.id, { ref: m.sujet_id, text: m.title, target: m.player_id });
		return { ok: true };
	});
}
// chef et adjoints : épingler un sujet en haut de la liste (ou non)
export async function groupTopicPin(ctx) {
	return act(ctx, async me => {
		const { g, power } = await reader(ctx, me, true);
		if (power < ADJ) fail('Réservé au chef et aux adjoints du groupe.');
		const s = await topicOf(ctx, g);
		await ctx.db.q('UPDATE groupe_sujets SET sticky = ? WHERE id = ?', [ctx.in.on ? 1 : 0, s.id]);
		if (!!Number(s.sticky) !== !!ctx.in.on) await groupLog(ctx, g.id, ctx.in.on ? 'pin' : 'unpin', me.id, { ref: s.id, text: s.title });
		return { ok: true };
	});
}
// chef et adjoints : verrouiller un sujet (plus de réponses, de modifications ni de votes), ou le rouvrir
export async function groupTopicLock(ctx) {
	return act(ctx, async me => {
		const { g, power } = await reader(ctx, me, true);
		if (power < ADJ) fail('Réservé au chef et aux adjoints du groupe.');
		const s = await topicOf(ctx, g);
		await ctx.db.q('UPDATE groupe_sujets SET closed = ? WHERE id = ?', [ctx.in.on ? 1 : 0, s.id]);
		if (!!Number(s.closed) !== !!ctx.in.on) await groupLog(ctx, g.id, ctx.in.on ? 'lock' : 'unlock', me.id, { ref: s.id, text: s.title });
		return { ok: true };
	});
}
// voter au sondage d'un sujet (choices : numéros des réponses ; une liste vide retire le vote) ; le vote a sa propre transaction
export async function groupVote(ctx) {
	const me = await look(ctx);
	const { g } = await reader(ctx, me);
	const s = await topicOf(ctx, g);
	if (s.closed) fail('Ce sujet est verrouillé : le sondage est fini.');
	const p = await ctx.db.one(`SELECT options, multi, hide_results, ends_at <= (now() AT TIME ZONE 'utc') AS ended FROM forum_polls WHERE thread_id = ?`, [-s.id]);
	if (!p) fail('Ce sondage n\'existe pas (ou plus).');
	const poll = await pollVote(ctx, me, -s.id, p);
	// nouveau vote : le sujet redevient non lu pour les autres (un vote retiré : non)
	if (poll.mine.length) await ctx.db.q("UPDATE groupe_sujets SET vote_id = nextval(pg_get_serial_sequence('groupe_messages', 'id')), vote_by = ? WHERE id = ?", [me.id, s.id]);
	return { ok: true, poll };
}
// suivre un sujet (on) ou non : une notification à chaque nouvelle réponse (une seule non lue par sujet) ; membres seulement
export async function groupFollow(ctx) {
	return act(ctx, async me => {
		const { g, rank } = await reader(ctx, me, true);
		if (rank < 0) fail('Réservé aux membres du groupe.');
		const s = await topicOf(ctx, g);
		if (ctx.in.on) await ctx.db.q('INSERT INTO groupe_suivis (player_id, sujet_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [me.id, s.id]);
		else {
			await ctx.db.q('DELETE FROM groupe_suivis WHERE player_id = ? AND sujet_id = ?', [me.id, s.id]);
			await ctx.db.q("DELETE FROM notifs WHERE player_id = ? AND kind = 'gtopic' AND ref = ?", [me.id, s.id]);
		}
		return { ok: true, follow: !!ctx.in.on };
	});
}
// tout le forum du groupe marqué comme lu
export async function groupReadAll(ctx) {
	return act(ctx, async me => {
		const { g } = await reader(ctx, me, true);
		await newsReadAll(ctx, g.id, me.id);
		return { ok: true };
	});
}
