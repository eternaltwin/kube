// Groupes de joueurs (server/controllers/groupes.mjs) : ce dont le reste du jeu a besoin. Un joueur fait partie d'un groupe au plus ;
// son tag (players.groupe_main : le groupe, ou 0 s'il le cache) s'affiche devant son pseudo, au chat et au-dessus de son personnage.
import { dropGroupImage } from './photos.mjs';

// tag de son groupe devant le pseudo d'un joueur (ligne de players), ou null
export async function mainTag(ctx, p) {
	if (!p?.groupe_main) return null;
	if (p.gtag === undefined) p.gtag = (await ctx.db.val('SELECT tag FROM groupes WHERE id = ?', [p.groupe_main])) ?? null;
	return p.gtag;
}

// son groupe (barre du haut, Ma page), en une requête : { group : { tag, name, color } ou null, asks : demandes d'entrée
// en attente, comptées pour le chef et les adjoints }
export async function groupBrief(ctx, pid) {
	const r = await ctx.db.one(`SELECT g.tag, g.name, g.color, CASE WHEN m.rank >= 1 THEN (SELECT COUNT(*) FROM groupe_demandes d WHERE d.groupe_id = m.groupe_id AND d.invite = 0) ELSE 0 END AS asks
		FROM groupe_membres m JOIN groupes g ON g.id = m.groupe_id WHERE m.player_id = ?`, [pid]);
	return { group: r ? { tag: r.tag, name: r.name, color: r.color } : null, asks: Number(r?.asks ?? 0) };
}
// demandes d'entrée qui attendent le chef ou un adjoint (pastille du lien Groupes, carte « Mon groupe ») ; 0 pour un simple membre
export async function groupAsks(ctx, pid) {
	return Number(await ctx.db.val(`SELECT COUNT(*) FROM groupe_membres m JOIN groupe_demandes d ON d.groupe_id = m.groupe_id AND d.invite = 0
		WHERE m.player_id = ? AND m.rank >= 1`, [pid]));
}
// après un départ (quitté, exclu, groupe dissous) : plus de tag. 0 (tag caché, choisi par le joueur) : gardé pour son prochain groupe.
export async function mainFix(ctx, pid) {
	await ctx.db.q('UPDATE players SET groupe_main = NULL WHERE id = ? AND groupe_main <> 0', [pid]);
}
// entrée dans un groupe : son tag s'affiche, sauf s'il a choisi de le cacher
export async function mainJoin(ctx, pid, gid) {
	await ctx.db.q('UPDATE players SET groupe_main = ? WHERE id = ? AND groupe_main IS NULL', [gid, pid]);
}
// sondages des sujets du groupe qui vont disparaître (rangés sous -id du sujet, voir schema.sql)
async function pollsDrop(ctx, col, v) {
	for (const t of ['forum_votes', 'forum_polls']) await ctx.db.q(`DELETE FROM ${t} WHERE thread_id IN (SELECT -id FROM groupe_sujets WHERE ${col} = ?)`, [v]);
}
// groupe dissous : ses pages, son forum, son chat, ses demandes, ses membres et ses notifications disparaissent ; ses anciens membres
// n'ont plus de tag (sauf ceux qui l'avaient caché : leur choix est gardé pour leur prochain groupe).
// Les lignes du groupe dans les droits des zones louées restent (page Louer : « groupe dissous », à retirer) : elles ne donnent plus rien.
export async function groupDrop(ctx, gid) {
	const pids = (await ctx.db.all('SELECT player_id FROM groupe_membres WHERE groupe_id = ?', [gid])).map(r => r.player_id);
	await ctx.db.q('DELETE FROM groupe_messages WHERE sujet_id IN (SELECT id FROM groupe_sujets WHERE groupe_id = ?)', [gid]);
	await pollsDrop(ctx, 'groupe_id', gid);
	for (const t of ['groupe_sujets', 'groupe_pages', 'groupe_demandes', 'groupe_membres']) await ctx.db.q(`DELETE FROM ${t} WHERE groupe_id = ?`, [gid]);
	await ctx.db.q('DELETE FROM groupes WHERE id = ?', [gid]);
	await dropGroupImage(ctx.db, 'banners', gid);
	await dropGroupImage(ctx.db, 'logos', gid);
	await ctx.db.q("DELETE FROM notifs WHERE kind IN ('ginvite', 'gask', 'gok', 'gno') AND ref = ?", [gid]);
	await ctx.db.q("DELETE FROM chat_messages WHERE channel = 'c' AND zx = ?", [gid]);   // son chat
	for (const pid of pids) await mainFix(ctx, pid);
}
// compte supprimé : ses groupes passent au plus ancien de leurs adjoints (sinon de leurs membres), ou sont dissous s'il était seul
export async function groupsForget(ctx, pid) {
	for (const { groupe_id: gid } of await ctx.db.all('SELECT groupe_id FROM groupe_membres WHERE player_id = ? AND rank = 2', [pid])) {
		const next = await ctx.db.val('SELECT player_id FROM groupe_membres WHERE groupe_id = ? AND player_id <> ? ORDER BY rank DESC, joined_at, player_id LIMIT 1', [gid, pid]);
		if (next) await ctx.db.q('UPDATE groupe_membres SET rank = 2 WHERE groupe_id = ? AND player_id = ?', [gid, next]);
		else await groupDrop(ctx, gid);
	}
	await ctx.db.q('DELETE FROM groupe_membres WHERE player_id = ?', [pid]);
	await ctx.db.q('DELETE FROM groupe_demandes WHERE player_id = ?', [pid]);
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
	await ctx.db.q(`UPDATE groupe_sujets s SET n = c.n, last_player_id = c.pid, last_post_at = c.at FROM (SELECT COUNT(*) AS n,
		(SELECT player_id FROM groupe_messages WHERE sujet_id = ? ORDER BY id DESC LIMIT 1) AS pid, MAX(created_at) AS at
		FROM groupe_messages WHERE sujet_id = ?) c WHERE s.id = ? AND c.n > 0`, [sid, sid, sid]);
}
