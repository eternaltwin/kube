// Groupes de joueurs (server/controllers/groupes.mjs) : ce dont le reste du jeu a besoin. Un joueur fait partie de
// plusieurs groupes (grp_per_player au plus) ; le tag d'un seul (players.groupe_main : ce groupe, ou 0 s'il le cache) s'affiche devant son pseudo, au chat et au-dessus de son personnage.
import { dropGroupImage } from './photos.mjs';
import { topicsForget, groupLog } from './groupe-journal.mjs';

// tag de son groupe principal devant le pseudo d'un joueur (ligne de players), ou null
export async function mainTag(ctx, p) {
	if (!p?.groupe_main) return null;
	if (p.gtag === undefined) p.gtag = (await ctx.db.val('SELECT tag FROM groupes WHERE id = ?', [p.groupe_main])) ?? null;
	return p.gtag;
}

// ordre des groupes d'un joueur (m : groupe_membres, p : players) : celui dont il montre le tag, puis les plus anciens
export const MINE_ORDER = 'CASE WHEN m.groupe_id = p.groupe_main THEN 0 ELSE 1 END, m.joined_at, m.groupe_id';
// ses groupes (barre du haut, Ma page), en une requête : { groups : [{ id, tag, name, color }] dans cet ordre, group : le premier ou
// null, showTag : son tag s'affiche (pas caché), asks : demandes d'entrée en attente, comptées là où il est chef ou adjoint }
export async function groupBrief(ctx, pid) {
	const l = await ctx.db.all(`SELECT p.groupe_main, g.id, g.tag, g.name, g.color, CASE WHEN m.rank >= 1 THEN (SELECT COUNT(*) FROM groupe_demandes d WHERE d.groupe_id = m.groupe_id AND d.invite = 0) ELSE 0 END AS asks
		FROM groupe_membres m JOIN groupes g ON g.id = m.groupe_id JOIN players p ON p.id = m.player_id WHERE m.player_id = ? ORDER BY ${MINE_ORDER}`, [pid]);
	const groups = l.map(r => ({ id: r.id, tag: r.tag, name: r.name, color: r.color }));
	return { groups, group: groups[0] ?? null, showTag: l.length > 0 && l[0].groupe_main !== 0, asks: l.reduce((n, r) => n + Number(r.asks), 0) };
}
// après un départ du groupe gid (quitté, exclu, groupe dissous) : si c'était son tag, celui du plus ancien groupe qui lui reste, ou
// aucun. Le tag d'un autre de ses groupes ne change pas ; 0 (tag caché, choisi par le joueur) : gardé.
export async function mainFix(ctx, pid, gid) {
	await ctx.db.q(`UPDATE players SET groupe_main = (SELECT m.groupe_id FROM groupe_membres m WHERE m.player_id = players.id ORDER BY m.joined_at, m.groupe_id LIMIT 1)
		WHERE id = ? AND groupe_main = ?`, [pid, gid]);
}
// entrée dans un groupe : son tag s'affiche, sauf s'il en montre déjà un autre (le premier rejoint) ou a choisi de le cacher
export async function mainJoin(ctx, pid, gid) {
	await ctx.db.q('UPDATE players SET groupe_main = ? WHERE id = ? AND groupe_main IS NULL', [gid, pid]);
}
// sujets du groupe qui vont disparaître : leurs sondages (rangés sous -id du sujet, voir schema.sql), leur lecture et leur suivi
export async function pollsDrop(ctx, col, v) {
	await topicsForget(ctx, col, v);
	for (const t of ['forum_votes', 'forum_polls']) await ctx.db.q(`DELETE FROM ${t} WHERE thread_id IN (SELECT -id FROM groupe_sujets WHERE ${col} = ?)`, [v]);
}
// groupe dissous : ses pages, son forum, son chat, ses demandes, ses membres et ses notifications disparaissent ; ses anciens membres
// ne montrent plus son tag (mainFix).
// Les lignes du groupe dans les droits des zones louées restent (page Louer : « groupe dissous », à retirer) : elles ne donnent plus rien.
export async function groupDrop(ctx, gid) {
	const pids = (await ctx.db.all('SELECT player_id FROM groupe_membres WHERE groupe_id = ? ORDER BY player_id', [gid])).map(r => r.player_id);
	await ctx.db.q('DELETE FROM groupe_messages WHERE sujet_id IN (SELECT id FROM groupe_sujets WHERE groupe_id = ?)', [gid]);
	await pollsDrop(ctx, 'groupe_id', gid);
	for (const t of ['groupe_journal', 'groupe_sujets', 'groupe_pages', 'groupe_demandes', 'groupe_membres']) await ctx.db.q(`DELETE FROM ${t} WHERE groupe_id = ?`, [gid]);
	await ctx.db.q('DELETE FROM groupes WHERE id = ?', [gid]);
	await dropGroupImage(ctx.db, 'banners', gid);
	await dropGroupImage(ctx.db, 'logos', gid);
	await ctx.db.q("DELETE FROM notifs WHERE kind IN ('ginvite', 'gask', 'gok', 'gno', 'gchef', 'gdiss', 'gdissno') AND ref = ?", [gid]);
	await ctx.db.q("DELETE FROM chat_messages WHERE channel = 'c' AND zx = ?", [gid]);   // son chat
	for (const pid of pids) await mainFix(ctx, pid, gid);
}
// chefs du groupe : [{ player_id, dissout }] (dissout : d'accord pour dissoudre), dans l'ordre d'entrée
export const chefsOf = (ctx, gid) => ctx.db.all('SELECT player_id, dissout FROM groupe_membres WHERE groupe_id = ? AND rank = 2 ORDER BY joined_at, player_id', [gid]);
// après un changement de chefs ou un accord retiré : les accords pour dissoudre ne valent que pour les chefs en place, et à plusieurs ;
// plus de demande (aucun accord) : ses notifications s'en vont. Ne dissout jamais rien. Renvoie un chef d'accord si une demande reste, ou null.
export async function dissTidy(ctx, gid) {
	const chefs = await chefsOf(ctx, gid), by = chefs.length > 1 ? chefs.find(c => Number(c.dissout)) : null;
	await ctx.db.q(`UPDATE groupe_membres SET dissout = 0 WHERE groupe_id = ? AND dissout <> 0${by ? ' AND rank <> 2' : ''}`, [gid]);
	await ctx.db.q("DELETE FROM notifs WHERE kind = 'gdiss' AND ref = ? AND NOT (player_id = ANY(?::int[]))", [gid, by ? chefs.map(c => c.player_id) : []]);
	return by?.player_id ?? null;
}
// qui prend la suite du seul chef pid : le plus ancien des admins, sinon des adjoints, sinon des membres ({ player_id, admin }, ou null)
export const groupHeir = (ctx, gid, pid) => ctx.db.one('SELECT player_id, admin FROM groupe_membres WHERE groupe_id = ? AND player_id <> ? ORDER BY rank DESC, admin DESC, joined_at, player_id LIMIT 1', [gid, pid]);
export const chefSet = (ctx, gid, pid) => ctx.db.q(`UPDATE groupe_membres SET rank = 2, admin = 0, dissout = 0,
	log_seen = CASE WHEN rank = 0 THEN (SELECT COALESCE(MAX(id), 0) FROM groupe_journal) ELSE log_seen END WHERE groupe_id = ? AND player_id = ?`, [gid, pid]);
// verrous de ses groupes, avant la suppression de son compte (à prendre avant la transaction, toujours dans le même ordre)
export async function groupsLock(ctx, pid) {
	for (const { groupe_id: gid } of await ctx.db.all('SELECT groupe_id FROM groupe_membres WHERE player_id = ? ORDER BY groupe_id', [pid]))
		if (!(await ctx.lock('kube_g' + gid))) return false;
	return true;
}
// compte supprimé : ses groupes gardent leurs autres chefs ; ceux dont il était le seul chef passent au plus ancien de leurs admins (sinon de leurs adjoints, sinon de leurs membres), ou sont dissous s'il était seul
export async function groupsForget(ctx, pid) {
	for (const { groupe_id: gid } of await ctx.db.all('SELECT groupe_id FROM groupe_membres WHERE player_id = ? AND rank = 2', [pid])) {
		if ((await chefsOf(ctx, gid)).length > 1) {   // d'autres chefs restent
			await ctx.db.q('DELETE FROM groupe_membres WHERE groupe_id = ? AND player_id = ?', [gid, pid]);
			await dissTidy(ctx, gid);
			continue;
		}
		const next = await groupHeir(ctx, gid, pid);
		if (next) {
			await chefSet(ctx, gid, next.player_id);
			await groupLog(ctx, gid, 'chef', null, { target: next.player_id });
		} else await groupDrop(ctx, gid);
	}
	await ctx.db.q('DELETE FROM groupe_membres WHERE player_id = ?', [pid]);
	await ctx.db.q('DELETE FROM groupe_demandes WHERE player_id = ?', [pid]);
	await ctx.db.q('DELETE FROM groupe_suivis WHERE player_id = ?', [pid]);
	await ctx.db.q('DELETE FROM groupe_journal WHERE actor_id = ? OR target_id = ?', [pid, pid]);
	await ctx.db.q('UPDATE groupe_demandes SET by_id = NULL WHERE by_id = ?', [pid]);
	// forum des groupes : ses sujets (avec leurs réponses) et ses messages disparaissent ; les sujets touchés se recomptent
	await ctx.db.q('DELETE FROM groupe_messages WHERE sujet_id IN (SELECT id FROM groupe_sujets WHERE player_id = ?)', [pid]);
	await pollsDrop(ctx, 'player_id', pid);
	await ctx.db.q('DELETE FROM groupe_sujets WHERE player_id = ?', [pid]);
	const touched = (await ctx.db.all('DELETE FROM groupe_messages WHERE player_id = ? RETURNING sujet_id', [pid])).map(r => r.sujet_id);
	for (const sid of new Set(touched)) await topicCount(ctx, sid);
}
// forum d'un groupe : nombre de messages et dernier message d'un sujet, relus après un effacement
export async function topicCount(ctx, sid) {
	await ctx.db.q(`UPDATE groupe_sujets s SET n = c.n, last_id = c.lid, last_player_id = c.pid, last_post_at = c.at FROM (SELECT COUNT(*) AS n, MAX(id) AS lid,
		(SELECT player_id FROM groupe_messages WHERE sujet_id = ? ORDER BY id DESC LIMIT 1) AS pid, MAX(created_at) AS at
		FROM groupe_messages WHERE sujet_id = ?) c WHERE s.id = ? AND c.n > 0`, [sid, sid, sid]);
}
