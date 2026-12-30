// Panneau admin : ce qui demandait jusqu'ici un accès à la base ou au serveur (une fois hébergé par Eternaltwin, il n'y en a plus).
//   rollback   : annuler les kubes posés / pris par un joueur (dégâts), d'après le journal des kubes (30 jours)
//   rentals    : locations de zones (prolonger, terminer, donner à un autre joueur)
//   status     : état du serveur, dernières erreurs (30 jours) et corrections uniques
//   tokensAll  : des jetons pour tous les joueurs (ou les actifs seulement)
//   musee      : Monde d'origine, état et fabrication depuis l'archive d'Eternaltwin (game/musee.mjs)
//   forumImport : anciens sujets du forum recopiés sur le forum d'Eternaltwin (forum relié, game/etforum.mjs)
import { fail } from '../../core/context.mjs';
import { int, sameName, ts, tsSec, time } from '../../core/values.mjs';
import { lockWorld } from '../../game/players.mjs';
import { rentSpan, rentClose } from '../../game/rentlog.mjs';
import { worldBase } from '../../game/world.mjs';
import { connected } from '../../realtime.mjs';
import { lastMaintenance } from '../../maintenance.mjs';
import { recentErrors, clearErrors, startedAt } from '../../core/errlog.mjs';
import { onceTasksStatus } from '../../game/once.mjs';
import { museeEtat, museeFabriquer } from '../../game/musee.mjs';
import { importState, importStart, importUndo } from '../../game/etforum.mjs';

// ------------------------------------------------------------------ annuler les dégâts d'un joueur
const MAX_CELLS = 20000;   // au-delà : réduire la période ou la zone (une seule requête raisonnable)
const BATCH = 500;

// cases modifiées par le joueur depuis `hours` heures (dans la zone [zx][zy] ± r, si donnée), avec ce qu'elles valaient avant
// sa première modification. Une seule requête : index edit_log_player pour ses modifications, edit_log_cell pour l'état d'avant.
async function damage(ctx) {
	const pid = ctx.int('player'), hours = ctx.int('hours');
	if (!pid) fail('Joueur ?');
	if (hours < 1 || hours > 720) fail('Période : de 1 heure à 30 jours (720 heures).');
	const args = [pid, hours];
	let zone = '';
	if (ctx.in.zx !== undefined && ctx.in.zx !== null && ctx.in.zx !== '') {
		const zx = ctx.int('zx'), zy = ctx.int('zy'), r = Math.max(0, Math.min(10, ctx.int('r')));
		zone = ' AND ((e.gx * 256 + (e.addr & 255)) >> 5) BETWEEN ? AND ? AND ((e.gy * 256 + ((e.addr >> 8) & 255)) >> 5) BETWEEN ? AND ?';
		args.push(zx - r, zx + r, zy - r, zy + r);
	}
	const rows = await ctx.db.all(`WITH mine AS (
			SELECT DISTINCT ON (e.gx, e.gy, e.addr) e.gx, e.gy, e.addr, e.id AS first_id
			FROM edit_log e
			WHERE e.player_id = ? AND e.created_at >= CURRENT_TIMESTAMP - (? * INTERVAL '1 hour')${zone}
			ORDER BY e.gx, e.gy, e.addr, e.id
			LIMIT ${MAX_CELLS + 1})
		SELECT m.gx, m.gy, m.addr, w.block AS cur, w.player_id AS cur_pid,
			(SELECT p.block FROM edit_log p WHERE p.gx = m.gx AND p.gy = m.gy AND p.addr = m.addr AND p.id < m.first_id
				ORDER BY p.id DESC LIMIT 1) AS prev
		FROM mine m LEFT JOIN world_edits w ON w.gx = m.gx AND w.gy = m.gy AND w.addr = m.addr`, args);
	if (rows.length > MAX_CELLS) fail(`Plus de ${MAX_CELLS} kubes touchés : choisissez une période plus courte ou une zone.`);
	const todo = [];
	let others = 0, same = 0, natural = 0, taken = 0, put = 0;
	for (const r of rows) {
		// changée depuis par quelqu'un d'autre : on n'y touche pas (on effacerait son travail)
		if (r.cur_pid === null || int(r.cur_pid) !== pid) { others++; continue; }
		const x = r.gx * 256 + (r.addr & 255), y = r.gy * 256 + ((r.addr >> 8) & 255), z = r.addr >> 16;
		let to = r.prev;
		if (to === null) { to = await worldBase(x, y, z); natural++; }   // rien avant dans le journal : le terrain d'origine
		to = int(to);
		if (to === int(r.cur)) { same++; continue; }
		if (int(r.cur) === 0) taken++; else put++;
		todo.push({ gx: r.gx, gy: r.gy, addr: r.addr, x, y, z, b: to });
	}
	return { todo, total: rows.length, others, same, natural, taken, put };
}

export async function rollback(ctx, me) {
	const go = !!ctx.int('go');
	const d = await damage(ctx);
	const pseudo = await ctx.db.val('SELECT pseudo FROM players WHERE id = ?', [ctx.int('player')]);
	if (!pseudo) fail('Joueur introuvable.', 404);
	const out = { pseudo, cells: d.todo.length, total: d.total, others: d.others, same: d.same, natural: d.natural, taken: d.taken, put: d.put };
	if (!go || !d.todo.length) return { ...out, done: false };
	await ctx.transaction(async () => {
		for (let i = 0; i < d.todo.length; i += BATCH) {
			const part = d.todo.slice(i, i + BATCH);
			const vals = part.map(() => '(?, ?, ?, ?, ?)').join(', ');
			const args = part.flatMap(c => [c.gx, c.gy, c.addr, c.b, me.id]);
			await ctx.db.q(`WITH w AS (INSERT INTO world_edits (gx, gy, addr, block, player_id) VALUES ${vals}
				ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block, player_id = EXCLUDED.player_id, updated_at = CURRENT_TIMESTAMP)
				INSERT INTO edit_log (gx, gy, addr, block, player_id) VALUES ${vals}`, [...args, ...args]);
		}
	});
	// joueurs connectés : tout de suite par le temps réel s'il n'y en a pas trop, sinon à leur prochaine lecture du journal (2 s)
	if (d.todo.length <= 3000) for (const c of d.todo) ctx.rtEdit(me.id, c.x, c.y, c.z, c.b);
	return { ...out, done: true };
}

// ------------------------------------------------------------------ locations de zones
export async function rentals(ctx) {
	const old = !!ctx.int('old');   // aussi celles finies depuis moins de 30 jours
	const rows = await ctx.db.all(`SELECT r.zx, r.zy, r.until, r.name, r.exile, r.secret, r.player_id, p.pseudo
		FROM rentals r JOIN players p ON p.id = r.player_id
		WHERE r.until > CURRENT_TIMESTAMP ${old ? "- INTERVAL '30' DAY" : ''} ORDER BY r.until DESC LIMIT 1000`);
	return { list: rows.map(r => ({ zx: r.zx, zy: r.zy, until: ts(r.until),
		name: r.name, exile: !!r.exile, secret: int(r.secret), pid: r.player_id, pseudo: r.pseudo })) };
}

export async function rentalSet(ctx) {
	const zx = ctx.int('zx'), zy = ctx.int('zy');
	await lockWorld(ctx);   // comme les locations des joueurs (historique, game/rentlog.mjs)
	const r = await ctx.db.one('SELECT * FROM rentals WHERE zx = ? AND zy = ?', [zx, zy]);
	if (!r) fail('Pas de location sur cette zone.', 404);
	switch (ctx.str('do', 20)) {
		case 'extend': {   // jours en plus (ou en moins) ; une location finie repart d'aujourd'hui
			const days = ctx.int('days');
			if (!days || Math.abs(days) > 3650) fail('Nombre de jours : de -3650 à 3650, sauf 0.');
			// jours offerts : pas comptés dans les récompenses du locataire
			const { end } = await rentSpan(ctx, r.player_id, zx, zy, tsSec(r.until) > time() ? r : null, days, true);
			await ctx.db.q(`UPDATE rentals SET until = GREATEST(until, CURRENT_TIMESTAMP) + (? * INTERVAL '1 day'), end_day = ? WHERE zx = ? AND zy = ?`, [days, end, zx, zy]);
			break;
		}
		case 'end':
			await rentClose(ctx, r);
			await ctx.db.q("UPDATE rentals SET until = CURRENT_TIMESTAMP - INTERVAL '1' SECOND WHERE zx = ? AND zy = ?", [zx, zy]);
			break;
		case 'give': {   // à un autre joueur (les droits donnés aux autres restent)
			const pseudo = ctx.str('pseudo', 20);
			const p = await ctx.db.one('SELECT id, pseudo, is_guest, banned FROM players WHERE LOWER(pseudo) = LOWER(?)', [pseudo]);
			if (!p || !sameName(p.pseudo, pseudo)) fail(`Aucun joueur « ${pseudo} ».`, 404);
			if (p.is_guest) fail('Un visiteur ne peut pas louer de zone.');
			if (p.banned) fail('Ce joueur est banni.');
			await rentClose(ctx, r);
			await ctx.db.q('UPDATE rentals SET player_id = ? WHERE zx = ? AND zy = ?', [p.id, zx, zy]);
			break;
		}
		default: fail('Action inconnue.');
	}
	return { ok: true };
}

// ------------------------------------------------------------------ état du serveur
export async function status(ctx) {
	if (ctx.int('clear')) await clearErrors(ctx.db);
	const mem = process.memoryUsage();
	const [size, tables, online] = await Promise.all([
		ctx.db.val('SELECT pg_database_size(current_database())'),
		ctx.db.all(`SELECT relname AS name, GREATEST(reltuples, 0)::bigint AS n, pg_total_relation_size(oid) AS bytes FROM pg_class
			WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY pg_total_relation_size(oid) DESC LIMIT 12`),
		ctx.db.val("SELECT COUNT(*) FROM players WHERE pos_at > CURRENT_TIMESTAMP - INTERVAL '2' MINUTE"),
	]);
	return {
		startedAt, now: Date.now(), node: process.version, rss: mem.rss, heap: mem.heapUsed,
		dbSize: int(size), tables: tables.map(t => ({ name: t.name, n: int(t.n), bytes: int(t.bytes) })),
		realtime: connected(), online: int(online),
		maintenance: lastMaintenance.at ? { at: lastMaintenance.at, summary: lastMaintenance.summary } : null,
		errors: await recentErrors(ctx.db), once: await onceTasksStatus(ctx.db),
	};
}

// ------------------------------------------------------------------ jetons pour tous
// Inscrits seulement (ni visiteurs ni bannis), tous ou ceux venus depuis `days` jours. Une requête pour les jetons, une pour
// l'historique et une pour le message en jeu, quel que soit le nombre de joueurs.
export async function tokensAll(ctx) {
	const n = ctx.int('n'), days = ctx.int('days'), go = !!ctx.int('go');
	if (n < 1 || n > 100000) fail('Nombre de jetons : de 1 à 100 000.');
	if (days < 0 || days > 3650) fail('Période invalide.');
	const label = ctx.str('label', 120) || "Cadeau de l'administration";
	const text = ctx.str('text', 200);
	const where = `is_guest = 0 AND banned = 0${days ? ` AND last_seen >= CURRENT_TIMESTAMP - INTERVAL '${days}' DAY` : ''}`;
	const count = int(await ctx.db.val(`SELECT COUNT(*) FROM players WHERE ${where}`));
	if (!go) return { count, done: false };
	await ctx.transaction(async () => {
		await ctx.db.q(`WITH p AS (UPDATE players SET tokens = tokens + ? WHERE ${where} RETURNING id)
			INSERT INTO wallet_history (player_id, n, label) SELECT id, ?, ? FROM p`, [n, n, label]);
		if (text) await ctx.db.q(`UPDATE players SET pending = (COALESCE(pending::jsonb, '[]'::jsonb) || ?::jsonb)::text WHERE ${where}`,
			[JSON.stringify([{ type: 'message', text }])]);
	});
	return { count, done: true };
}

// ------------------------------------------------------------------ Monde d'origine (musée)
export async function musee() { return museeEtat(); }
export async function museeBuild() {
	try { museeFabriquer(); } catch (e) { fail(e.message); }
	return museeEtat();
}

// ------------------------------------------------------------------ anciens sujets du forum -> forum d'Eternaltwin
export async function forumImport(ctx) { return importState(ctx.db); }
export async function forumImportStart(ctx, me) {
	try { importStart(me); } catch (e) { fail(e.message); }
	return importState(ctx.db);
}
// annulation : les sujets recopiés redeviennent des archives d'ici (une fois supprimés sur eternaltwin.org)
export async function forumImportUndo(ctx) {
	let r;
	try { r = await importUndo(ctx.db); } catch (e) { fail(e.message); }
	return { ...(await importState(ctx.db)), annule: r };
}
