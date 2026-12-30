// Forum de Kube (lisible sans compte) et forums de zone (sur place, par un kube Forum posé dans la zone).
// Forum relié à celui d'Eternaltwin (KUBE_ETWIN_FORUM, game/etforum.mjs) : les sujets sont ceux de la section Kube de son forum,
// recopiés ici, et on y écrit par Eternaltwin ; les anciens sujets du site (sans etwin_id) gardent ici leurs messages, figés,
// et leur suite s'écrit là-bas (forumReply, etContinue).
import { fail } from '../core/context.mjs';
import { ts, str, trim, mbSubstr, jdec, jencDb } from '../core/values.mjs';
import { cleanText } from '../game/insultes.mjs';
import { B_MESSAGE } from '../game/constants.mjs';
import { me as meOf, needMe, needMember, lockPlayer, throttle, avatarUrl, chatColorOf, rewardPoints, rewardsPayNow } from '../game/players.mjs';
import { rollGames, hasGames, rewardCodes } from '../game/jeux.mjs';
import { mentionNames, notifyMentions } from '../game/notifs.mjs';
import { titleOf } from '../game/titres.mjs';
import { etForum, etSectionUrl, etThreadUrl, etUserUrl, freshList, freshThread, etNewThread, etReply, etContinue, etEdit, etWriteError, EtError } from '../game/etforum.mjs';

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
// Forum relié : archive = ancien sujet du site, closed = on ne peut pas y répondre (archive, ou sujet fermé chez Eternaltwin).
export const FORUM_PAGE = 30;
export async function forumList(ctx) {
	const E = etForum();
	if (E) { await ctx.db.release(); await freshList(); }   // copie de la section relue (au plus quelques secondes d'attente)
	const r = await reader(ctx);
	const total = Number(await ctx.db.val('SELECT COUNT(*) FROM forum_threads WHERE hidden = 0'));
	const pages = Math.max(1, Math.ceil(total / FORUM_PAGE)), page = Math.min(Math.max(1, ctx.int('page', 1)), pages);
	// auteur : le joueur Kube, sinon le nom Eternaltwin (compte qui n'a jamais joué : sans fiche)
	const rows = await ctx.db.all(`SELECT t.id, t.title, t.sticky, t.locked, t.etwin_id, t.last_post_at, COALESCE(p.pseudo, t.etwin_author, '?') AS pseudo, p.id AS pid,
		(SELECT COUNT(*) FROM forum_posts f WHERE f.thread_id = t.id AND f.hidden = 0) AS n,
		(SELECT f0.as_mod FROM forum_posts f0 WHERE f0.thread_id = t.id ORDER BY f0.id LIMIT 1) AS first_mod,
		(SELECT CASE WHEN f2.as_mod = 1 THEN '${MOD_NAME}' ELSE COALESCE(p2.pseudo, f2.etwin_author, '?') END FROM forum_posts f2 LEFT JOIN players p2 ON p2.id = f2.player_id
			WHERE f2.thread_id = t.id AND f2.hidden = 0 ORDER BY f2.id DESC LIMIT 1) AS last_author,
		(SELECT CASE WHEN f4.as_mod = 1 THEN NULL ELSE f4.player_id END FROM forum_posts f4
			WHERE f4.thread_id = t.id AND f4.hidden = 0 ORDER BY f4.id DESC LIMIT 1) AS last_pid
		${r ? `, (SELECT COUNT(*) FROM forum_posts f3 WHERE f3.thread_id = t.id AND f3.hidden = 0 AND f3.player_id IS DISTINCT FROM CAST(? AS INTEGER)
			AND f3.id > GREATEST(CAST(? AS INTEGER), COALESCE((SELECT x.last_id FROM forum_reads x WHERE x.player_id = ? AND x.thread_id = t.id), 0))) AS unread` : ''}
		FROM forum_threads t LEFT JOIN players p ON p.id = t.player_id WHERE t.hidden = 0 ORDER BY t.sticky DESC, t.last_post_at DESC, t.id DESC
		LIMIT ${FORUM_PAGE} OFFSET ${(page - 1) * FORUM_PAGE}`,
		r ? [r.id, r.forum_from, r.id] : []);
	const unreadThreads = r ? Number(await ctx.db.val(`SELECT COUNT(DISTINCT f.thread_id) FROM forum_posts f
		JOIN forum_threads t ON t.id = f.thread_id AND t.hidden = 0
		LEFT JOIN forum_reads x ON x.player_id = ? AND x.thread_id = f.thread_id
		WHERE f.hidden = 0 AND f.player_id IS DISTINCT FROM CAST(? AS INTEGER) AND f.id > GREATEST(CAST(? AS INTEGER), COALESCE(x.last_id, 0))`, [r.id, r.id, r.forum_from])) : 0;
	return {
		page, pages, total, ...(r ? { unreadThreads } : {}), ...(E ? { etwin: etSectionUrl(E) } : {}),   // etwin : la section chez Eternaltwin
		threads: rows.map(t => ({
			id: t.id, title: t.title, author: Number(t.first_mod) === 1 ? MOD_NAME : t.pseudo, sticky: !!t.sticky, replies: Math.max(0, t.n - 1),
			...(Number(t.first_mod) === 1 ? { mod: true } : t.pid !== null ? { pid: t.pid } : { ext: true }),   // pid : numéro du joueur (lien vers sa fiche)
			last: { author: t.last_author ?? t.pseudo, date: ts(t.last_post_at), ...(t.last_author === MOD_NAME || (t.last_pid ?? t.pid) === null ? {} : { pid: t.last_pid ?? t.pid }) },
			...(E && t.etwin_id === null ? { archive: true, ...(t.sticky ? { closed: true } : {}) } : t.locked || (!E && t.etwin_id !== null) ? { closed: true } : {}),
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
	const E = etForum(), id = ctx.int('id');
	let t = await ctx.db.one('SELECT id, title, sticky, locked, etwin_id FROM forum_threads WHERE id = ? AND hidden = 0', [id]);
	// sujet du forum d'Eternaltwin : relu là-bas (messages ajoutés, modifiés ou effacés)
	if (t && E && t.etwin_id) {
		await ctx.db.release();
		await freshThread(t.etwin_id);
		t = await ctx.db.one('SELECT id, title, sticky, locked, etwin_id FROM forum_threads WHERE id = ? AND hidden = 0', [id]);
	}
	if (!t) fail('Ce sujet n\'existe pas (ou plus).', 404);
	const posts = await ctx.db.all(`SELECT f.id, f.text, f.created_at, f.edited_at, f.as_mod, f.etwin_id, f.etwin_src, f.etwin_user, f.etwin_import, COALESCE(p.pseudo, f.etwin_author, '?') AS pseudo,
		p.id AS pid, p.avatar, p.avatar_px, p.avatar40, p.avatar24, p.kubes_found, p.is_admin, p.chat_color, p.rewards_paid, p.title_key, p.title_icon
		FROM forum_posts f LEFT JOIN players p ON p.id = f.player_id WHERE f.thread_id = ? AND f.hidden = 0 ORDER BY f.id`, [t.id]);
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
	const mentions = {}, mentionIds = {};   // mentionIds : pseudo exact -> numéro du joueur (lien vers sa fiche)
	if (names.length) for (const m of await ctx.db.all(`SELECT id, pseudo FROM players WHERE is_guest = 0 AND LOWER(pseudo) IN (${names.map(() => '?').join(', ')})`, names)) {
		mentions[m.pseudo.toLowerCase()] = m.pseudo;
		mentionIds[m.pseudo] = m.id;
	}
	const lastId = posts.length ? posts[posts.length - 1].id : 0;
	// message du forum d'Eternaltwin : et (1), last (dernier du sujet : son auteur peut encore le modifier, règle d'Eternaltwin),
	// nogames (écrit ou modifié là-bas : ses tirages ne sont pas ceux du serveur, montrés comme du texte), imported (ancien message
	// recopié là-bas par un admin : il ne se modifie plus)
	const etOf = p => p.etwin_id ? { et: 1, ...(p.id === lastId ? { last: true } : {}), ...(Number(p.etwin_src) === 1 ? {} : { nogames: true }),
		...(Number(p.etwin_import) ? { imported: true } : {}) } : {};
	const poll = await pollOut(ctx, t.id, r), titleOut = await titleOf(ctx);
	return {
		thread: { id: t.id, title: t.title, sticky: !!t.sticky, ...(readUpTo !== undefined ? { readUpTo } : {}), ...(poll ? { poll } : {}),
			...(E && t.etwin_id ? { etwin: etThreadUrl(E, t.etwin_id.trim()) } : {}),   // le même sujet sur eternaltwin.org
			...(E && !t.etwin_id ? { archive: true, ...(t.sticky ? { closed: true } : {}) } : t.locked || (!E && t.etwin_id) ? { closed: true } : {}) },
		posts: posts.map(p => Number(p.as_mod) === 1 ? {
			id: p.id, author: MOD_NAME, mod: true, date: ts(p.created_at), text: p.text, edited: p.edited_at ? ts(p.edited_at) : null, ...etOf(p),
			...(r && r.id === p.pid ? { mine: true } : {}),      // son propre message : pas « nouveau » pour lui
			...(r && r.is_admin && p.pid !== null ? { by: p.pseudo } : {}),   // les admins voient qui l'a écrit
		} : p.pid === null ? {
			// compte Eternaltwin qui n'a jamais joué à Kube : son nom, un lien vers son profil là-bas, ni avatar ni points
			id: p.id, author: p.pseudo, ext: E && p.etwin_user ? etUserUrl(E, p.etwin_user.trim()) : true, date: ts(p.created_at), text: p.text,
			edited: p.edited_at ? ts(p.edited_at) : null, ...etOf(p),
		} : ({
			id: p.id, author: p.pseudo, pid: p.pid, avatar: avatarUrl({ ...p, id: p.pid }, 40), date: ts(p.created_at), text: p.text,
			kubes: p.kubes_found, points: rewardPoints(p), admin: !!p.is_admin, edited: p.edited_at ? ts(p.edited_at) : null, ...etOf(p),
			...titleOut(p),
			...(c => c ? { color: c[2], colorName: c[3] } : {})(chatColorOf(p)),   // couleur du pseudo dans le chat : un rond à côté du pseudo
		})),
		mentions, mentionIds,
	};
}

// ------------------------------------------------------------------ écrire sur le forum relié à Eternaltwin
// forum relié retiré : un sujet venu d'Eternaltwin ne prend plus de réponse. Forum relié : les messages de l'ancien forum (sans
// etwin_id) restent figés ; on répond dans leur sujet, et la suite s'écrit chez Eternaltwin (etContinue)
const ARCHIVED = 'Ce sujet est fermé : on ne peut plus y répondre.';
const FROZEN = 'Ce message a été recopié sur le forum d\'Eternaltwin par un admin : il ne se modifie plus d\'ici.';
// le joueur écrit chez Eternaltwin avec son jeton d'accès (permission forum:write accordée à la connexion)
function etWriter(E, me, ctx, mod) {
	if (mod) fail('Les messages de la modération s\'écrivent directement sur le forum d\'Eternaltwin.');
	if (!me.etwin_id || !me.etwin_token)
		fail('Pour écrire sur le forum, reconnectez-vous par Eternaltwin en acceptant l\'écriture sur le forum.', 403, { code: 'etwin_login' });
}
// appel à Eternaltwin : ses refus deviennent un message pour le joueur
async function etTry(E, ctx, me, f) {
	try { return await f(); } catch (e) {
		if (!(e instanceof EtError)) throw e;
		const w = await etWriteError(E, ctx.db, me, e);
		fail(w.msg, w.status, w.code ? { code: w.code } : {});
	}
}

export async function forumNew(ctx) {
	const me = await needMember(ctx, 'écrire sur le forum.');
	const mod = asMod(ctx, me), E = etForum();
	const title = ctx.text('title', E ? 64 : 80), text = rollGames(rewardCodes(ctx.text('text', 4000), mod ? null : me));   // Modération : pas de récompenses
	if (title === '' || text === '') fail('Il faut un titre et un message.');
	const poll = pollIn(ctx.in.poll);
	if (E) {
		etWriter(E, me, ctx, mod);
		if (title.length < 2) fail('Le titre doit faire au moins 2 caractères.');
		await throttle(ctx, me, 'forum_posts');
		const r = await etTry(E, ctx, me, () => etNewThread(E, ctx.db, me, title, text));
		await notifyMentions(ctx, r.postId, me.id, text);
		if (poll) await pollSave(ctx, r.tid, poll);
		await rewardsPayNow(ctx, me.id);
		return { ok: true, id: r.tid };
	}
	await throttle(ctx, me, 'forum_posts');
	// un sujet n'existe jamais sans son premier message
	const id = await ctx.transaction(async () => {
		const id = await ctx.db.insertId('INSERT INTO forum_threads (title, player_id) VALUES (?, ?)', [title, me.id]);
		await notifyMentions(ctx, await ctx.db.insertId('INSERT INTO forum_posts (thread_id, player_id, text, as_mod) VALUES (?, ?, ?, ?)', [id, me.id, text, mod ? 1 : 0]), me.id, text);
		if (poll) await pollSave(ctx, id, poll);
		return id;
	});
	await rewardsPayNow(ctx, me.id);
	return { ok: true, id };
}

// ------------------------------------------------------------------ sondages
// Un sondage accompagne le premier message d'un sujet (aussi sur le forum relié : il est gardé ici, sous l'identifiant local
// du sujet). Votes anonymes, modifiables jusqu'à la fin, sauf quand les résultats sont masqués avant le vote : le vote est alors
// définitif (sinon on voterait au hasard pour voir les résultats, puis on changerait).
const POLL_MAX = 10, POLL_DAYS = [0, 1, 7, 30];
const pollText = (v, max) => cleanText(mbSubstr(trim(str(v)), 0, max));
export function pollIn(p) {
	if (!p || typeof p !== 'object') return null;
	const question = pollText(p.question, 120);
	const options = [...new Set((Array.isArray(p.options) ? p.options : []).map(o => pollText(o, 80)).filter(Boolean))];
	if (!question) fail('Il faut une question pour le sondage.');
	if (options.length < 2) fail('Il faut au moins deux réponses différentes pour le sondage.');
	if (options.length > POLL_MAX) fail(`${POLL_MAX} réponses au plus pour un sondage.`);
	const days = POLL_DAYS.includes(Number(p.days)) ? Number(p.days) : 7;
	return { question, options, multi: p.multi ? 1 : 0, hide: p.hide ? 1 : 0, days };
}
export async function pollSave(ctx, tid, p) {
	await ctx.db.q(`INSERT INTO forum_polls (thread_id, question, options, multi, hide_results, ends_at)
		VALUES (?, ?, ?, ?, ?, ${p.days ? `(now() AT TIME ZONE 'utc') + INTERVAL '${p.days} days'` : 'NULL'})`, [tid, p.question, jencDb(p.options), p.multi, p.hide]);
}
// sondage du sujet pour ce joueur (null : pas de sondage) ; counts absent tant que les résultats sont masqués pour lui.
// frozen : sujet verrouillé (forum d'un groupe), le sondage est fini
export async function pollOut(ctx, tid, me, frozen = false) {
	const p = await ctx.db.one(`SELECT question, options, multi, hide_results, ends_at, ends_at <= (now() AT TIME ZONE 'utc') AS ended FROM forum_polls WHERE thread_id = ?`, [tid]);
	if (!p) return null;
	const options = jdec(p.options), counts = options.map(() => 0);
	for (const v of await ctx.db.all('SELECT choice, COUNT(*) AS n FROM forum_votes WHERE thread_id = ? GROUP BY choice', [tid]))
		if (v.choice < counts.length) counts[v.choice] = Number(v.n);
	const voters = Number(await ctx.db.val('SELECT COUNT(DISTINCT player_id) FROM forum_votes WHERE thread_id = ?', [tid]));
	const mine = me ? (await ctx.db.all('SELECT choice FROM forum_votes WHERE thread_id = ? AND player_id = ? ORDER BY choice', [tid, me.id])).map(v => v.choice) : [];
	const ended = frozen || (!!p.ended && p.ended !== '0');
	return {
		question: p.question, options, voters, mine, multi: !!Number(p.multi), final: !!Number(p.hide_results), ended, ends: p.ends_at ? ts(p.ends_at) : null,
		...(Number(p.hide_results) && !ended && !mine.length ? { hidden: true } : { counts }),
	};
}
// vote (choices : numéros des réponses) ; une liste vide retire le vote
export async function forumVote(ctx) {
	const me = await needMember(ctx, 'voter.');
	const tid = ctx.int('id');
	const p = await ctx.db.one(`SELECT f.options, f.multi, f.hide_results, f.ends_at <= (now() AT TIME ZONE 'utc') AS ended FROM forum_polls f
		JOIN forum_threads t ON t.id = f.thread_id AND t.hidden = 0 WHERE f.thread_id = ?`, [tid]);
	if (!p) fail('Ce sondage n\'existe pas (ou plus).');
	return { ok: true, poll: await pollVote(ctx, me, tid, p) };
}
// vote d'un joueur au sondage p (options, multi, hide_results, ended) du sujet tid ; renvoie le sondage à jour
export async function pollVote(ctx, me, tid, p) {
	if (p.ended && p.ended !== '0') fail('Ce sondage est terminé.');
	const n = jdec(p.options).length;
	const choices = [...new Set((Array.isArray(ctx.in.choices) ? ctx.in.choices : []).map(Number))].filter(c => Number.isInteger(c) && c >= 0 && c < n);
	if (choices.length > 1 && !Number(p.multi)) fail('Une seule réponse pour ce sondage.');
	await lockPlayer(ctx, me.id);   // un vote à la fois
	await ctx.transaction(async () => {
		if (Number(p.hide_results) && await ctx.db.val('SELECT 1 FROM forum_votes WHERE thread_id = ? AND player_id = ? LIMIT 1 FOR UPDATE', [tid, me.id]))
			fail('Votre vote est définitif pour ce sondage.');
		await ctx.db.q('DELETE FROM forum_votes WHERE thread_id = ? AND player_id = ?', [tid, me.id]);
		for (const c of choices) await ctx.db.q('INSERT INTO forum_votes (thread_id, player_id, choice) VALUES (?, ?, ?)', [tid, me.id, c]);
	});
	return pollOut(ctx, tid, me);
}

export async function forumReply(ctx) {
	const me = await needMember(ctx, 'écrire sur le forum.');
	const t = await ctx.db.one('SELECT id, title, sticky, locked, etwin_id FROM forum_threads WHERE id = ? AND hidden = 0', [ctx.int('id')]);
	const mod = asMod(ctx, me), E = etForum();
	const text = rollGames(rewardCodes(ctx.text('text', 4000), mod ? null : me));
	if (!t || text === '') fail('Message vide.');
	if (!E && t.etwin_id) fail(ARCHIVED);
	if (E) {
		etWriter(E, me, ctx, mod);
		if (t.locked || (!t.etwin_id && t.sticky)) fail('Sujet fermé.');
		await throttle(ctx, me, 'forum_posts');
		const pid = await etTry(E, ctx, me, () => t.etwin_id ? etReply(E, ctx.db, me, t.id, t.etwin_id.trim(), text) : etContinue(E, ctx.db, me, t, text));
		await notifyMentions(ctx, pid, me.id, text);
		await rewardsPayNow(ctx, me.id);
		return { ok: true };
	}
	if (t.sticky && !me.is_admin) fail('Sujet fermé.');
	await throttle(ctx, me, 'forum_posts');
	const pid = await ctx.db.insertId('INSERT INTO forum_posts (thread_id, player_id, text, as_mod) VALUES (?, ?, ?, ?)', [t.id, me.id, text, mod ? 1 : 0]);
	await ctx.db.q('UPDATE forum_threads SET last_post_at = CURRENT_TIMESTAMP WHERE id = ?', [t.id]);
	await notifyMentions(ctx, pid, me.id, text);
	await rewardsPayNow(ctx, me.id);
	return { ok: true };
}

// modifier son message (l'admin : n'importe lequel) ; le premier message d'un sujet peut aussi en changer le titre.
// Forum relié : un message d'Eternaltwin, seulement le sien et le dernier du sujet (règle d'Eternaltwin) ; un message de l'ancien
// forum se modifie ici, sans le titre ; un message recopié là-bas par un admin ne se modifie plus.
export async function forumEdit(ctx) {
	const me = await needMember(ctx, 'écrire sur le forum.');
	await lockPlayer(ctx, me.id);   // une modification à la fois (mentions comptées par notifyMentions)
	const p = await ctx.db.one('SELECT id, thread_id, player_id, text, as_mod, etwin_id, etwin_rev, etwin_import FROM forum_posts WHERE id = ? AND hidden = 0', [ctx.int('id')]);
	if (!p || (p.player_id !== me.id && !me.is_admin)) fail('Impossible.');
	const t = await ctx.db.one('SELECT id, sticky, locked, etwin_id FROM forum_threads WHERE id = ? AND hidden = 0', [p.thread_id]);
	const E = etForum();
	if (t && !E && t.etwin_id) fail(ARCHIVED);
	if (E && p.etwin_id && Number(p.etwin_import)) fail(FROZEN);
	if (!t || (t.sticky && !me.is_admin && !(E && t.etwin_id)) || t.locked) fail('Sujet fermé.');
	if (!me.is_admin && hasGames(p.text)) fail('Un message avec des tirages ne peut plus être modifié.');
	if (!me.is_admin && hasGames(ctx.str('text', 4000))) fail('Les tirages se font dans un nouveau message, pas en modifiant.');
	if (E && p.etwin_id) {
		etWriter(E, me, ctx, false);
		if (p.player_id !== me.id) fail('Impossible.');
		if (p.id !== await ctx.db.val('SELECT MAX(id) FROM forum_posts WHERE thread_id = ? AND hidden = 0', [t.id]))
			fail('Sur le forum d\'Eternaltwin, on ne peut modifier que le dernier message d\'un sujet (personne n\'a encore répondu).');
		const text = rollGames(rewardCodes(ctx.text('text', 4000), me), p.text);
		if (text === '') fail('Message vide.');
		await etTry(E, ctx, me, () => etEdit(E, ctx.db, me, t.id, p.etwin_id.trim(), (p.etwin_rev ?? '').trim(), text));
		await notifyMentions(ctx, p.id, me.id, text);
		return { ok: true };
	}
	// récompenses : celles de l'auteur du message (l'admin peut modifier celui d'un autre)
	const author = Number(p.as_mod) === 1 ? null : p.player_id === me.id ? me : await ctx.db.one('SELECT rewards_paid FROM players WHERE id = ?', [p.player_id]);
	const text = rollGames(rewardCodes(ctx.text('text', 4000), author), p.text);   // les tirages déjà faits restent
	if (text === '') fail('Message vide.');
	await ctx.db.q('UPDATE forum_posts SET text = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ?', [text, p.id]);
	await notifyMentions(ctx, p.id, p.player_id, text);   // les joueurs ajoutés en modifiant (les autres sont déjà prévenus)
	const title = E ? '' : ctx.text('title', 80);
	if (title && p.id === await ctx.db.val('SELECT MIN(id) FROM forum_posts WHERE thread_id = ?', [t.id]))
		await ctx.db.q('UPDATE forum_threads SET title = ? WHERE id = ?', [title, t.id]);
	return { ok: true };
}

// effacer un message. Forum relié : un message d'Eternaltwin ne s'efface pas d'ici (là-bas, seule la modération le retire) ;
// ceux de l'ancien forum restent figés (seul l'admin peut encore en retirer un).
export async function forumDelete(ctx) {
	const me = await needMe(ctx);
	const p = await ctx.db.one('SELECT id, thread_id, player_id, text, etwin_id FROM forum_posts WHERE id = ?', [ctx.int('id')]);
	if (!p || (p.player_id !== me.id && !me.is_admin)) fail('Impossible.');
	if (p.etwin_id) fail('Un message du forum d\'Eternaltwin ne s\'efface pas d\'ici : demandez-le à la modération (« Signaler » sur eternaltwin.org).');
	if (etForum() && !me.is_admin) fail('Ce message vient de l\'ancien forum de Kube : il ne s\'efface plus.');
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
	const rows = await ctx.db.all(`SELECT z.id, z.text, z.created_at, p.id AS pid, p.pseudo, p.avatar, p.avatar_px, p.avatar40, p.avatar24, p.title_key, p.title_icon FROM zone_posts z JOIN players p ON p.id = z.player_id
		WHERE z.zx = ? AND z.zy = ? AND z.hidden = 0 ORDER BY z.id`, [zx, zy]);
	const titleOut = await titleOf(ctx);
	return { posts: rows.map(r => ({ id: r.id, author: r.pseudo, pid: r.pid, avatar: avatarUrl({ ...r, id: r.pid }, 40), ...titleOut(r), date: ts(r.created_at), text: r.text })) };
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
