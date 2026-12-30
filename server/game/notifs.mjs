// Notifications (enveloppe de la barre du haut) : une ligne par événement dans la table notifs ; les « j'aime » d'une même photo
// sont regroupés à la lecture (« Moa et 2 autres aiment votre photo »). Pour le forum, seulement les mentions (@pseudo) : pas de
// notification des réponses (choix du 2026-12-05).
//   mention : quelqu'un écrit @pseudo dans un message du forum (actor_id, ref = message du forum)
//   like    : quelqu'un aime une photo du joueur              (photo_id, actor_id)
//   comment : quelqu'un commente une photo du joueur          (photo_id, actor_id, ref = commentaire)
//   follow  : quelqu'un commente une photo qu'il a commentée  (photo_id, actor_id, ref = commentaire)
//   rent    : sa location se termine dans moins de 2 jours    (zx, zy, ref = fin de la location, secondes Unix)
//   top     : sa photo entre dans les 5 plus aimées des photos de la semaine (photo_id)
//   patch   : un nouveau patchnote est publié (ref = patchnotes.id), pour tous les joueurs inscrits
//   ginvite : quelqu'un l'invite dans un groupe ; gask : quelqu'un demande à entrer dans son groupe (chef et adjoints) ;
//   gok     : sa demande est acceptée (actor_id, ref = groupe) ; réglage commun « group »
//   gno     : sa demande est refusée (actor_id, ref = groupe) ; réglage commun « group »
//   gchef   : il devient chef d'un groupe (actor_id : par qui, ref = groupe) ; gdiss : un autre chef demande la dissolution du groupe, son
//             accord est attendu ; gdissno : un chef l'a refusée ; réglage commun « group »
//   gtopic  : une réponse dans un sujet de son groupe qu'il suit (actor_id, ref = sujet) ; réglage « gfollow » ; une seule non lue par sujet
// Le réglage « gnews » n'est pas une notification : l'icône du lien « Groupes » quand il y a du nouveau (game/groupe-journal.mjs).
// Chaque joueur choisit lesquelles il reçoit (players.notif_prefs) ; « game » : rappel pendant qu'il joue (bandeau et panneau).
import { jdec, jenc, isObj, ts, tsSec, time, ymdhis } from '../core/values.mjs';
import { msgCount } from './messages.mjs';
import { excerpt } from './jeux.mjs';

// aperçu d'un patchnote dans la liste des notifications : le nombre de lignes « - » de chaque section (Nouveautés, Changements, Corrections)
export function patchSections(body) {
	const n = { n: 0, c: 0, f: 0 }; let cur = null;
	for (const l of String(body ?? '').split('\n')) {
		const h = l.match(/^## (.*)/);
		if (h) cur = /^nouveaut/i.test(h[1].trim()) ? 'n' : /^changement/i.test(h[1].trim()) ? 'c' : /^correct/i.test(h[1].trim()) ? 'f' : null;
		else if (cur && /^- \S/.test(l)) n[cur]++;
	}
	return n;
}
export const NOTIF_KINDS = ['like', 'comment', 'follow', 'mention', 'rent', 'top', 'patch', 'group', 'gfollow', 'gnews', 'game'];
const PREFS_DEFAULT = { like: 1, comment: 1, follow: 0, mention: 1, rent: 1, top: 1, patch: 1, group: 1, gfollow: 1, gnews: 1, game: 1 };
const PREF_OF = { ginvite: 'group', gask: 'group', gok: 'group', gno: 'group', gchef: 'group', gdiss: 'group', gdissno: 'group', gtopic: 'gfollow' };   // réglage commun à plusieurs sortes
const TOP_MIN_LIKES = 3, TOP_RANK = 5, RENT_WARN = 2 * 86400;

export function notifPrefs(p) {
	const v = jdec(p.notif_prefs, {}), out = {};
	for (const k of NOTIF_KINDS) out[k] = isObj(v) && k in v ? (v[k] ? 1 : 0) : PREFS_DEFAULT[k];
	return out;
}
export async function notifPrefsSet(ctx, me, input) {
	const cur = notifPrefs(me);
	if (isObj(input)) for (const k of NOTIF_KINDS) if (k in input) cur[k] = input[k] ? 1 : 0;
	await ctx.db.q('UPDATE players SET notif_prefs = ? WHERE id = ?', [jenc(cur), me.id]);
	return cur;
}

// ------------------------------------------------------------------ événements
export async function notifyLike(ctx, ph, actorId) {
	if (ph.player_id === actorId) return;
	await ctx.db.q('INSERT INTO notifs (player_id, kind, actor_id, photo_id) VALUES (?, ?, ?, ?)', [ph.player_id, 'like', actorId, ph.id]);
	// la photo entre-t-elle dans les plus aimées de la semaine ? (une seule fois par photo)
	const recent = await ctx.db.val("SELECT 1 FROM photos WHERE id = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '7' DAY", [ph.id]);
	if (!recent || await ctx.db.val("SELECT 1 FROM notifs WHERE kind = 'top' AND photo_id = ?", [ph.id])) return;
	const LIKES = 'SELECT COUNT(*) FROM photo_likes l WHERE l.photo_id = x.id AND l.player_id <> x.player_id';
	const n = await ctx.db.val(`SELECT (${LIKES}) FROM photos x WHERE x.id = ?`, [ph.id]);
	if (n < TOP_MIN_LIKES) return;
	const better = await ctx.db.val(`SELECT COUNT(*) FROM photos x JOIN players p ON p.id = x.player_id WHERE x.hidden = 0 AND p.banned = 0
		AND x.created_at > CURRENT_TIMESTAMP - INTERVAL '7' DAY AND x.id <> ? AND (${LIKES}) > ?`, [ph.id, n]);
	if (better < TOP_RANK) await ctx.db.q("INSERT INTO notifs (player_id, kind, photo_id) VALUES (?, 'top', ?)", [ph.player_id, ph.id]);
}
export async function unnotifyLike(ctx, ph, actorId) {
	await ctx.db.q("DELETE FROM notifs WHERE kind = 'like' AND photo_id = ? AND actor_id = ?", [ph.id, actorId]);
}
// commentaire : l'auteur de la photo (comment), et ceux qui l'avaient déjà commentée (follow), jamais soi-même
export async function notifyComment(ctx, ph, actorId, commentId) {
	if (ph.player_id !== actorId)
		await ctx.db.q("INSERT INTO notifs (player_id, kind, actor_id, photo_id, ref) VALUES (?, 'comment', ?, ?, ?)", [ph.player_id, actorId, ph.id, commentId]);
	await ctx.db.q(`INSERT INTO notifs (player_id, kind, actor_id, photo_id, ref)
		SELECT DISTINCT c.player_id, 'follow', CAST(? AS INTEGER), CAST(? AS INTEGER), CAST(? AS INTEGER) FROM photo_comments c WHERE c.photo_id = ? AND c.hidden = 0 AND c.player_id <> ? AND c.player_id <> ?`,
		[actorId, ph.id, commentId, ph.id, actorId, ph.player_id]);
}
export async function unnotifyComment(ctx, commentId) {
	await ctx.db.q("DELETE FROM notifs WHERE kind IN ('comment', 'follow') AND ref = ?", [commentId]);
}
// @pseudo d'un message (en minuscules, 10 au plus) : après un espace, une ponctuation ou en début de ligne (pas dans une adresse e-mail)
export const mentionNames = text => [...new Set([...String(text ?? '').matchAll(/(?:^|[^\p{L}\p{N}_@-])@([A-Za-z0-9À-ÖØ-öø-ÿ_-]{3,20})/gu)].map(m => m[1].toLowerCase()))].slice(0, 10);
// mentions d'un message du forum : une notification par joueur mentionné (une seule par message, même s'il est modifié),
// pas soi-même, ni un joueur qui a bloqué l'auteur. 10 joueurs au plus par message, modifications comprises (sinon on prévenait tout
// le monde en changeant les pseudos d'un même message)
const MENTIONS_MAX = 10;
export async function notifyMentions(ctx, postId, actorId, text) {
	const names = mentionNames(text);
	if (!names.length) return;
	const left = MENTIONS_MAX - Number(await ctx.db.val("SELECT COUNT(*) FROM notifs WHERE kind = 'mention' AND ref = ?", [postId]));
	if (left <= 0) return;
	await ctx.db.q(`INSERT INTO notifs (player_id, kind, actor_id, ref)
		SELECT p.id, 'mention', CAST(? AS INTEGER), CAST(? AS INTEGER) FROM players p WHERE p.is_guest = 0 AND p.banned = 0 AND p.id IS DISTINCT FROM CAST(? AS INTEGER)
			AND LOWER(p.pseudo) IN (${names.map(() => '?').join(', ')})
			AND NOT EXISTS (SELECT 1 FROM notifs n WHERE n.player_id = p.id AND n.kind = 'mention' AND n.ref = ?)
			AND NOT EXISTS (SELECT 1 FROM msg_blocks b WHERE b.player_id = p.id AND b.blocked_id = ?) LIMIT ?`,
		[actorId, postId, actorId, ...names, postId, actorId, left]);
}
// photo ouverte : ses notifications sont lues
export async function notifSeenPhoto(ctx, me, photoId) {
	await ctx.db.q('UPDATE notifs SET seen = 1 WHERE player_id = ? AND photo_id = ? AND seen = 0', [me.id, photoId]);
}
// locations qui finissent bientôt : une notification par fin de location (une location prolongée en redonnera une)
async function rentCheck(ctx, me) {
	const rows = await ctx.db.all('SELECT zx, zy, until FROM rentals WHERE player_id = ? AND until > ? AND until < ?',
		[me.id, ymdhis(time()), ymdhis(time() + RENT_WARN)]);
	for (const r of rows) {
		const end = tsSec(r.until);
		if (!(await ctx.db.val("SELECT 1 FROM notifs WHERE player_id = ? AND kind = 'rent' AND zx = ? AND zy = ? AND ref = ?", [me.id, r.zx, r.zy, end])))
			await ctx.db.q("INSERT INTO notifs (player_id, kind, zx, zy, ref) VALUES (?, 'rent', ?, ?, ?)", [me.id, r.zx, r.zy, end]);
	}
}

// ------------------------------------------------------------------ lecture
// liste regroupée, la plus récente d'abord : [{ ids, kind, unread, date, actors, photo, title, thumb, text, zx, zy, until }]
export async function notifList(ctx, me, { unreadOnly = false, limit = 30 } = {}) {
	await rentCheck(ctx, me);
	const prefs = notifPrefs(me);
	const rows = await ctx.db.all(`SELECT n.id, n.kind, n.photo_id, n.ref, n.zx, n.zy, n.seen, n.created_at, n.actor_id, a.pseudo AS actor, a.banned,
			ph.title, ph.hidden AS ph_hidden, c.text, c.hidden AS c_hidden, fp.text AS fp_text, fp.thread_id, fp.as_mod AS fp_mod, fp.etwin_author AS fp_author, ft.title AS ft_title,
			CASE WHEN fp.hidden = 1 OR ft.hidden = 1 THEN 1 ELSE 0 END AS fp_hidden, pn.title AS pn_title, pn.body AS pn_body,
			gr.tag AS gr_tag, gr.name AS gr_name, gs.title AS gs_title
		FROM notifs n LEFT JOIN players a ON a.id = n.actor_id LEFT JOIN photos ph ON ph.id = n.photo_id
			LEFT JOIN photo_comments c ON c.id = n.ref AND n.kind IN ('comment', 'follow')
			LEFT JOIN forum_posts fp ON fp.id = n.ref AND n.kind = 'mention' LEFT JOIN forum_threads ft ON ft.id = fp.thread_id
			LEFT JOIN patchnotes pn ON pn.id = n.ref AND n.kind = 'patch'
			LEFT JOIN groupe_sujets gs ON gs.id = n.ref AND n.kind = 'gtopic'
			LEFT JOIN groupes gr ON gr.id = CASE WHEN n.kind = 'gtopic' THEN gs.groupe_id WHEN n.kind IN ('ginvite', 'gask', 'gok', 'gno', 'gchef', 'gdiss', 'gdissno') THEN n.ref END
		WHERE n.player_id = ? ${unreadOnly ? 'AND n.seen = 0' : ''} AND n.created_at > CURRENT_TIMESTAMP - INTERVAL '30' DAY
		ORDER BY n.id DESC LIMIT 300`, [me.id]);
	const out = [], likes = new Map();
	for (const r of rows) {
		if (!prefs[PREF_OF[r.kind] ?? r.kind]) continue;
		if (r.photo_id !== null && (r.title === null || r.ph_hidden)) continue;   // photo supprimée
		if (r.actor_id !== null && (r.actor === null || r.banned)) continue;     // compte supprimé ou banni
		if ((r.kind === 'comment' || r.kind === 'follow') && (r.text === null || r.c_hidden)) continue;
		if (r.kind === 'mention' && (r.fp_text === null || r.fp_hidden)) continue;   // message ou sujet effacé
		if (r.kind === 'patch' && r.pn_title === null) continue;   // patchnote effacé
		if (PREF_OF[r.kind] && r.gr_tag === null) continue;   // groupe dissous, ou sujet effacé
		if (r.kind === 'like') {   // « j'aime » d'une même photo, lus ou non : une seule ligne
			const k = r.photo_id + ':' + r.seen;
			const g = likes.get(k);
			if (g) { g.ids.push(r.id); if (!g.actors.includes(r.actor)) g.actors.push(r.actor); continue; }
		}
		const it = { ids: [r.id], kind: r.kind, unread: !r.seen, date: ts(r.created_at) };
		if (r.actor_id !== null) Object.assign(it, { actors: [r.actor], actorId: r.actor_id });   // actorId : le premier, pour le lien vers sa fiche
		if (r.photo_id !== null) Object.assign(it, { photo: r.photo_id, title: r.title, thumb: `uploads/photos/${r.photo_id}_t.jpg` });
		if (r.text !== null && r.text !== undefined) it.text = excerpt(r.text, 80);
		if (r.kind === 'rent') Object.assign(it, { zx: r.zx, zy: r.zy, until: r.ref * 1000 });
		if (r.kind === 'patch') Object.assign(it, { patch: r.ref, title: r.pn_title, secs: patchSections(r.pn_body) });
		if (r.gr_tag !== null && r.gr_tag !== undefined) it.group = { tag: r.gr_tag, name: r.gr_name };
		if (r.kind === 'gtopic') Object.assign(it, { topic: r.ref, title: r.gs_title });
		if (r.kind === 'mention') {
			Object.assign(it, { thread: r.thread_id, post: r.ref, title: r.ft_title, text: excerpt(r.fp_text.replace(/\{(?!r=)\w+=([^}]*)\}/g, '$1'), 80) });
			if (Number(r.fp_mod) === 1) { Object.assign(it, { actors: ['Modération'], mod: true }); delete it.actorId; }   // écrit au nom de la modération : pas le pseudo de l'admin
			else if (r.actor_id === null && r.fp_author) Object.assign(it, { actors: [r.fp_author], ext: true });   // auteur Eternaltwin sans joueur Kube (game/etforum.mjs)
		}
		if (r.kind === 'like') likes.set(r.photo_id + ':' + r.seen, it);
		out.push(it);
		if (out.length >= limit) break;
	}
	return out;
}
// nombre de nouvelles (lignes regroupées non lues) et la plus récente, pour l'enveloppe et le rappel en jeu
export async function notifCount(ctx, me) {
	const list = await notifList(ctx, me, { unreadOnly: true, limit: 99 });
	// m : messagerie (enveloppe), à part des notifications (cloche)
	// p : un patchnote parmi les non lues (cloche bleue)
	return { n: list.length, p: list.some(i => i.kind === 'patch'), top: list.length ? Math.max(...list[0].ids) : 0, last: list[0] ?? null, game: notifPrefs(me).game, m: await msgCount(ctx, me) };
}
export async function notifRead(ctx, me, ids) {
	if (ids === 'all') await ctx.db.q('UPDATE notifs SET seen = 1 WHERE player_id = ? AND seen = 0', [me.id]);
	else if (ids.length) await ctx.db.q(`UPDATE notifs SET seen = 1 WHERE player_id = ? AND id IN (${ids.map(() => '?').join(', ')})`, [me.id, ...ids]);
}
