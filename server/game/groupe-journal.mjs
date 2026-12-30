// Vie d'un groupe : ce qui est nouveau pour chaque membre (icône du lien « Groupes », sujets en gras), sujets suivis, et journal du
// groupe (table groupe_journal, onglet « Journal », pour ses adjoints, admins et chefs). Lecture du forum : la table du forum de Kube (forum_reads), sous
// -id du sujet, comme les sondages. lu_from et log_seen (groupe_membres) : ce qui existait avant compte comme lu, à la mise à jour
// comme à l'entrée d'un membre. Un vote prend un numéro dans la même suite que les messages (groupe_sujets.vote_id) : une seule
// comparaison pour les deux.
//   topic : nouveau sujet (ref = sujet, text = titre) ; msg : réponse, une seule ligne par sujet, la dernière
//   page  : nouvelle page (ref = page, text = titre)
//   join, leave, kick, chef : membre entré, parti, exclu (actor_id : par qui), devenu chef (target_id : le membre) ;
//   chefend : n'est plus chef, d'autres restent
//   administration (actor_id : qui ; text : nouvelle valeur, was : l'ancienne) : create, name, tag, desc, color, theme, entry, pages,
//   banner, logo, slot, home ; invite, uninvite, askno (demande refusée), rank, title (target_id : le membre) ; diss, dissback, dissno
//   (dissolution) ; pageedit, pagedel, topicdel ; pin, unpin, lock, unlock, postedit, postdel (ref = sujet, target_id : son auteur)
//   zone  : une zone louée s'ouvre au groupe ; prolong : sa location est prolongée ; zoneend : elle se termine dans moins de 2 jours
//           (zx, zy, ref = fin, secondes Unix). Montrées seulement tant que le groupe y a des droits, relus à chaque lecture.
import { jdec, vals, isObj, bool, ts, tsSec, time, ymdhis, sameName, str } from '../core/values.mjs';
import { rentalsAll, GROUP_RE } from './zones.mjs';
import { notifPrefs } from './notifs.mjs';

const ZONE_KINDS = ['zone', 'prolong', 'zoneend'], END_WARN = 2 * 86400;
// lignes sur un sujet du forum, sur une page du groupe
const TOPIC_KINDS = ['topic', 'msg', 'pin', 'unpin', 'lock', 'unlock', 'postdel', 'postedit'], PAGE_KINDS = ['page', 'pageedit'];
export const LOG_DAYS = 60;   // journal gardé 60 jours (maintenance.mjs)
const PER_PAGE = 40;

// ------------------------------------------------------------------ nouveautés
const NEVER = 2147483647;   // repère pas encore posé : rien n'est nouveau
// dernier message d'un autre, ou dernier vote d'un autre, après ce que le membre a lu (s : groupe_sujets, m : groupe_membres, x : forum_reads)
const TOPIC_NEW = `GREATEST(CASE WHEN s.last_player_id IS DISTINCT FROM m.player_id THEN s.last_id ELSE 0 END, CASE WHEN s.vote_by IS DISTINCT FROM m.player_id THEN s.vote_id ELSE 0 END)
	> GREATEST(COALESCE(m.lu_from, ${NEVER}), COALESCE(x.last_id, 0))`;
// dans chacun de ses groupes : { id: { forum: sujets avec du nouveau, journal: événements } } (sans ceux où rien n'est nouveau).
// Une requête, appelée à chaque page (« me ») ; les messages ne comptent pas deux fois (ni « topic » ni « msg » du journal) ;
// journal : 0 pour un simple membre, qui ne le lit pas
export async function groupNews(ctx, pid) {
	const out = {};
	for (const r of await ctx.db.all(`SELECT m.groupe_id AS id,
		(SELECT COUNT(*) FROM groupe_sujets s LEFT JOIN forum_reads x ON x.player_id = m.player_id AND x.thread_id = -s.id WHERE s.groupe_id = m.groupe_id AND ${TOPIC_NEW}) AS forum,
		(SELECT COUNT(*) FROM (SELECT 1 FROM groupe_journal j WHERE m.rank > 0 AND j.groupe_id = m.groupe_id AND j.id > COALESCE(m.log_seen, ${NEVER}) AND j.actor_id IS DISTINCT FROM m.player_id
			AND j.kind NOT IN ('topic', 'msg') LIMIT 100) q) AS journal
		FROM groupe_membres m WHERE m.player_id = ?`, [pid]))
		if (Number(r.forum) || Number(r.journal)) out[r.id] = { forum: Number(r.forum), journal: Number(r.journal) };
	return out;
}
// pour le lien « Groupes » : le total de ses groupes, et lesquels (ids) ; rien si le joueur a coupé l'icône (réglage gnews des notifications)
export async function groupNewsBar(ctx, me) {
	const news = notifPrefs(me).gnews ? await groupNews(ctx, me.id) : {};
	return { groupNews: Object.values(news).reduce((n, g) => n + g.forum + g.journal, 0), groupNewsIn: Object.keys(news).map(Number) };
}
// nouveau membre : tout ce qui existe déjà compte comme lu
const LAST_ID = 'GREATEST((SELECT COALESCE(MAX(id), 0) FROM groupe_messages), (SELECT COALESCE(MAX(vote_id), 0) FROM groupe_sujets))';
export async function newsStart(ctx, gid, pid) {
	await ctx.db.q(`UPDATE groupe_membres SET lu_from = ${LAST_ID}, log_seen = (SELECT COALESCE(MAX(id), 0) FROM groupe_journal) WHERE groupe_id = ? AND player_id = ?`, [gid, pid]);
}
// simple membre qui prend un rang (avant de changer son rang) : le journal s'ouvre à lui, ce qui y est déjà compte comme vu
export async function journalStart(ctx, gid, pid) {
	await ctx.db.q('UPDATE groupe_membres SET log_seen = (SELECT COALESCE(MAX(id), 0) FROM groupe_journal) WHERE groupe_id = ? AND player_id = ? AND rank = 0', [gid, pid]);
}
// membre parti ou exclu : plus de sujets suivis, ni leurs notifications, ni ses repères de lecture
export async function newsStop(ctx, gid, pid) {
	const ids = 'SELECT id FROM groupe_sujets WHERE groupe_id = ?';
	await ctx.db.q(`DELETE FROM groupe_suivis WHERE player_id = ? AND sujet_id IN (${ids})`, [pid, gid]);
	await ctx.db.q(`DELETE FROM notifs WHERE player_id = ? AND kind = 'gtopic' AND ref IN (${ids})`, [pid, gid]);
	await ctx.db.q('DELETE FROM forum_reads WHERE player_id = ? AND thread_id IN (SELECT -id FROM groupe_sujets WHERE groupe_id = ?)', [pid, gid]);
}
// liste des sujets : lu jusqu'où (from), ou null pour qui n'est pas membre (administrateur du site)
export const readFrom = async (ctx, gid, pid) => { const v = await ctx.db.val(`SELECT COALESCE(lu_from, ${NEVER}) FROM groupe_membres WHERE groupe_id = ? AND player_id = ?`, [gid, pid]); return v === null ? null : Number(v); };
// tout le forum du groupe marqué comme lu
export async function newsReadAll(ctx, gid, pid) {
	await ctx.db.q(`UPDATE groupe_membres SET lu_from = ${LAST_ID} WHERE groupe_id = ? AND player_id = ?`, [gid, pid]);
	await ctx.db.q('DELETE FROM forum_reads WHERE player_id = ? AND thread_id IN (SELECT -id FROM groupe_sujets WHERE groupe_id = ?)', [pid, gid]);
	await ctx.db.q("UPDATE notifs SET seen = 1 WHERE player_id = ? AND kind = 'gtopic' AND seen = 0 AND ref IN (SELECT id FROM groupe_sujets WHERE groupe_id = ?)", [pid, gid]);
}
// un sujet ouvert : lu jusqu'à last, et sa notification aussi
export async function topicRead(ctx, sid, pid, last) {
	await ctx.db.q(`INSERT INTO forum_reads (player_id, thread_id, last_id) VALUES (?, ?, ?)
		ON CONFLICT (player_id, thread_id) DO UPDATE SET last_id = GREATEST(forum_reads.last_id, EXCLUDED.last_id)`, [pid, -sid, last]);
	await ctx.db.q("UPDATE notifs SET seen = 1 WHERE player_id = ? AND kind = 'gtopic' AND ref = ? AND seen = 0", [pid, sid]);
}
// réponse dans un sujet : ceux qui le suivent, encore membres, sauf son auteur et ceux qui l'ont bloqué ; une seule notification non
// lue par sujet : les réponses suivantes n'en ajoutent pas tant que le sujet n'est pas ouvert
export async function notifyFollowers(ctx, s, actorId) {
	await ctx.db.q(`INSERT INTO notifs (player_id, kind, actor_id, ref) SELECT f.player_id, 'gtopic', CAST(? AS INTEGER), f.sujet_id FROM groupe_suivis f
		JOIN groupe_membres m ON m.player_id = f.player_id AND m.groupe_id = ? WHERE f.sujet_id = ? AND f.player_id <> ?
			AND NOT EXISTS (SELECT 1 FROM notifs n WHERE n.player_id = f.player_id AND n.kind = 'gtopic' AND n.ref = f.sujet_id AND n.seen = 0)
			AND NOT EXISTS (SELECT 1 FROM msg_blocks b WHERE b.player_id = f.player_id AND b.blocked_id = ?)`, [actorId, s.groupe_id, s.id, actorId, actorId]);
}
// sujets effacés (col : colonne de groupe_sujets, avant leur effacement) : lecture, suivi, notifications et lignes du journal
export async function topicsForget(ctx, col, v) {
	const ids = `SELECT id FROM groupe_sujets WHERE ${col} = ?`;
	await ctx.db.q(`DELETE FROM forum_reads WHERE thread_id IN (SELECT -id FROM groupe_sujets WHERE ${col} = ?)`, [v]);
	await ctx.db.q(`DELETE FROM groupe_suivis WHERE sujet_id IN (${ids})`, [v]);
	await ctx.db.q(`DELETE FROM notifs WHERE kind = 'gtopic' AND ref IN (${ids})`, [v]);
	await ctx.db.q(`DELETE FROM groupe_journal WHERE kind IN ('topic', 'msg') AND ref IN (${ids})`, [v]);
}

// ------------------------------------------------------------------ journal
export async function groupLog(ctx, gid, kind, actorId, { target = null, ref = null, zx = null, zy = null, text = '', was = '' } = {}) {
	if (kind === 'msg') await ctx.db.q("DELETE FROM groupe_journal WHERE groupe_id = ? AND kind = 'msg' AND ref = ?", [gid, ref]);
	await ctx.db.q(`INSERT INTO groupe_journal (groupe_id, kind, actor_id, target_id, ref, zx, zy, text, was)
		SELECT id, ?, CAST(? AS INTEGER), CAST(? AS INTEGER), CAST(? AS INTEGER), CAST(? AS INTEGER), CAST(? AS INTEGER), ?, ? FROM groupes WHERE id = ?`,
		[kind, actorId, target, ref, zx, zy, String(text).slice(0, 80), String(was).slice(0, 80), gid]);
}
// groupes qui ont au moins un droit dans une location (rights : texte JSON ou liste)
export function rightGroups(rights) {
	const out = new Set();
	for (const g of vals(typeof rights === 'string' ? jdec(rights) : rights)) {
		const m = isObj(g) && GROUP_RE.exec(str(g.name));
		if (m && (bool(g.put) || bool(g.take) || bool(g.sleep) || bool(g.manage))) out.add(+m[1]);
	}
	return out;
}
// droits d'une zone modifiés : les groupes qui viennent d'en recevoir le voient au journal, ceux qui n'en ont plus n'y voient plus la zone
export async function logRights(ctx, me, zx, zy, before, after) {
	const a = rightGroups(before), b = rightGroups(after);
	for (const gid of b) if (!a.has(gid)) await groupLog(ctx, gid, 'zone', me.id, { zx, zy });
	for (const gid of a) if (!b.has(gid)) await ctx.db.q('DELETE FROM groupe_journal WHERE groupe_id = ? AND zx = ? AND zy = ?', [gid, zx, zy]);
}
// location payée (kind : zone, de nouveau louée par le même joueur, ses droits gardés ; prolong) : les groupes qui y ont des droits
export async function logRent(ctx, me, zx, zy, kind) {
	const r = await ctx.db.one('SELECT rights, until FROM rentals WHERE zx = ? AND zy = ?', [zx, zy]);
	for (const gid of rightGroups(r?.rights)) await groupLog(ctx, gid, kind, me.id, { zx, zy, ref: tsSec(r.until) });
}
// locations ouvertes à un groupe qui se terminent dans moins de 2 jours : une ligne par fin de location (toutes les 30 minutes,
// maintenance.mjs, et à l'ouverture du journal)
export async function logRentEnds(db) {
	for (const r of await db.all(`SELECT zx, zy, until, rights FROM rentals WHERE until > ? AND until < ? AND rights LIKE '%"#%'`, [ymdhis(time()), ymdhis(time() + END_WARN)]))
		for (const gid of rightGroups(r.rights)) {
			const end = tsSec(r.until);
			if (!(await db.val("SELECT 1 FROM groupe_journal WHERE groupe_id = ? AND kind = 'zoneend' AND zx = ? AND zy = ? AND ref = ?", [gid, r.zx, r.zy, end])))
				await groupLog({ db }, gid, 'zoneend', null, { zx: r.zx, zy: r.zy, ref: end });
		}
}
// une page du journal, la plus récente d'abord ; tout est vu (log_seen) en l'ouvrant
export async function journalPage(ctx, gid, me, page) {
	await logRentEnds(ctx.db);
	const seen = Number(await ctx.db.val(`SELECT COALESCE(log_seen, ${NEVER}) FROM groupe_membres WHERE groupe_id = ? AND player_id = ?`, [gid, me.id]));
	const rows = await ctx.db.all(`SELECT j.*, a.pseudo AS actor, t.pseudo AS target FROM groupe_journal j LEFT JOIN players a ON a.id = j.actor_id LEFT JOIN players t ON t.id = j.target_id
		WHERE j.groupe_id = ? ORDER BY j.id DESC LIMIT ${PER_PAGE + 1} OFFSET ${(page - 1) * PER_PAGE}`, [gid]);
	if (page === 1 && rows.length) await ctx.db.q('UPDATE groupe_membres SET log_seen = GREATEST(COALESCE(log_seen, 0), ?) WHERE groupe_id = ? AND player_id = ?', [rows[0].id, gid, me.id]);
	// zones : seulement si le groupe y a encore des droits, et si une ligne au nom du joueur (qui passe avant celle du groupe) ne les lui retire pas
	const at = rows.some(r => ZONE_KINDS.includes(r.kind)) ? new Map((await rentalsAll(ctx)).map(r => [`${r.zx},${r.zy}`, r])) : null;
	const zoneOf = r => {
		const z = at.get(`${r.zx},${r.zy}`);
		if (!z || !rightGroups(z.rights).has(gid)) return null;
		const own = z.ownerId !== me.id && z.rights.find(g => g && sameName(g.name ?? '', me.pseudo));
		return own && !(own.put || own.take || own.sleep || own.manage) ? null : z;
	};
	// sujets et pages effacés depuis : la ligne reste, sans lien
	const alive = async (table, kinds) => { const ids = rows.filter(r => kinds.includes(r.kind)).map(r => r.ref); return new Set(ids.length ? (await ctx.db.all(`SELECT id FROM ${table} WHERE groupe_id = ? AND id = ANY(?::int[])`, [gid, ids])).map(r => r.id) : []); };
	const topics = await alive('groupe_sujets', TOPIC_KINDS), pagesLeft = await alive('groupe_pages', PAGE_KINDS);
	const list = [];
	for (const r of rows.slice(0, PER_PAGE)) {
		const it = { kind: r.kind, date: ts(r.created_at), new: r.id > seen && r.actor_id !== me.id };
		if (r.actor_id !== null) Object.assign(it, { actor: r.actor ?? 'Ancien joueur', actorId: r.actor_id });
		if (r.target_id !== null) Object.assign(it, { target: r.target ?? 'Ancien joueur', targetId: r.target_id });
		if (r.text) it.text = r.text;
		if (r.was) it.was = r.was;
		if (TOPIC_KINDS.includes(r.kind) ? topics.has(r.ref) : PAGE_KINDS.includes(r.kind) && pagesLeft.has(r.ref)) it.ref = r.ref;
		if (ZONE_KINDS.includes(r.kind)) {
			const z = zoneOf(r);
			if (!z || (r.kind === 'zoneend' && Math.floor(z.until / 1000) !== r.ref)) continue;   // plus de droits ; ou prolongée depuis
			Object.assign(it, { zx: r.zx, zy: r.zy, zone: z.name ?? '', owner: z.owner, ...(r.kind === 'zone' ? {} : { until: r.ref * 1000 }) });
		}
		list.push(it);
	}
	return { list, page, more: rows.length > PER_PAGE };
}
