// Admin : journal des actions des administrateurs, « qui a touché à cette zone ? », annonce générale, maintenance.
import { fail } from '../../core/context.mjs';
import { int, ts, jdec, isObj, mbSubstr } from '../../core/values.mjs';
import { setting, setSetting } from '../../game/settings.mjs';
import { maintenanceGet, MAINTENANCE_TEXT } from '../../game/maintenance-mode.mjs';
import { publish } from '../../realtime.mjs';

// ------------------------------------------------------------------ journal des actions admin
// actions qui changent quelque chose (les aperçus et les lectures ne sont pas notés) : condition sur ce qui a été envoyé
const WRITES = {
	act: () => true, shop_set: () => true, prices_set: () => true, game_set: () => true, rewards_set: () => true, titles_set: () => true,
	cheat_clear: () => true, mod_set: () => true, gifts_drop: () => true, gifts_clear: () => true,
	rollback: i => !!int(i.go ?? 0), tokens_all: i => !!int(i.go ?? 0), rental_set: () => true, announce_set: () => true,
	maintenance_set: () => true,
	musee_build: () => true, forum_import_start: () => true, forum_import_undo: () => true,
	patchnote_save: () => true, patchnote_delete: () => true,
	status: i => !!int(i.clear ?? 0),
};
const HIDE = new Set(['pass']);   // jamais écrit dans le journal

// joueur visé, lu avant l'action (après une suppression de compte, il n'existe plus)
export async function adminTarget(ctx, k) {
	const id = k === 'act' ? int(ctx.in.id ?? 0) : k === 'rollback' ? int(ctx.in.player ?? 0) : 0;
	if (!id) return null;
	const pseudo = await ctx.db.val('SELECT pseudo FROM players WHERE id = ?', [id]);
	return { id, pseudo: pseudo ?? null };
}

export async function adminLog(ctx, me, k, target, out) {
	if (!WRITES[k] || !WRITES[k](ctx.in)) return;
	const d = {};
	for (const [key, v] of Object.entries(ctx.in)) if (!HIDE.has(key) && key !== 'go') d[key] = v;
	if (k === 'rollback' && out) d.cells = out.cells;
	if (k === 'tokens_all' && out) d.count = out.count;
	if (k === 'rental_set' && !target) {
		const r = await ctx.db.one('SELECT r.player_id, p.pseudo FROM rentals r LEFT JOIN players p ON p.id = r.player_id WHERE zx = ? AND zy = ?', [int(ctx.in.zx ?? 0), int(ctx.in.zy ?? 0)]);
		if (r) target = { id: r.player_id, pseudo: r.pseudo };
	}
	await ctx.db.q('INSERT INTO admin_log (admin_id, admin_name, action, target_id, target_name, detail) VALUES (?, ?, ?, ?, ?, ?)', [
		me.id, me.pseudo, k, target?.id ?? null, target?.pseudo ?? null, mbSubstr(JSON.stringify(d), 0, 2000)]);
}

export async function log(ctx) {
	const page = Math.max(0, ctx.int('page')), target = ctx.int('target'), q = ctx.str('q', 20);
	let where = '1 = 1';
	const args = [];
	if (target) { where += ' AND target_id = ?'; args.push(target); }
	if (q) { where += ' AND (LOWER(admin_name) = LOWER(?) OR LOWER(target_name) = LOWER(?))'; args.push(q, q); }
	const rows = await ctx.db.all(`SELECT * FROM admin_log WHERE ${where} ORDER BY id DESC LIMIT 50 OFFSET ?`, [...args, page * 50]);
	return { list: rows.map(r => ({ id: r.id, date: ts(r.created_at), admin: r.admin_name, adminId: r.admin_id, action: r.action,
		target: r.target_name, targetId: r.target_id, detail: jdec(r.detail, {}) })) };
}

// ------------------------------------------------------------------ qui a touché à cette zone ?
// Zone de 32 x 32 kubes : une seule grande zone (gx, gy) de 256 x 256, lue par l'index edit_log_cell.
export async function zoneWho(ctx) {
	const zx = ctx.int('zx'), zy = ctx.int('zy'), hours = ctx.int('hours') || 720;
	if (hours < 1 || hours > 720) fail('Période : de 1 heure à 30 jours.');
	const gx = Math.floor(zx / 8), gy = Math.floor(zy / 8), lx = (zx - gx * 8) * 32, ly = (zy - gy * 8) * 32;
	const where = `e.gx = ? AND e.gy = ? AND (e.addr & 255) BETWEEN ? AND ? AND ((e.addr >> 8) & 255) BETWEEN ? AND ?
		AND e.created_at >= CURRENT_TIMESTAMP - (? * INTERVAL '1 hour')`;
	const args = [gx, gy, lx, lx + 31, ly, ly + 31, hours];
	const [who, last] = await Promise.all([
		ctx.db.all(`SELECT e.player_id, p.pseudo, COUNT(*) FILTER (WHERE e.block > 0) AS put, COUNT(*) FILTER (WHERE e.block = 0) AS taken,
			MIN(e.created_at) AS first, MAX(e.created_at) AS last FROM edit_log e LEFT JOIN players p ON p.id = e.player_id
			WHERE ${where} GROUP BY e.player_id, p.pseudo ORDER BY MAX(e.id) DESC LIMIT 200`, args),
		ctx.db.all(`SELECT e.addr, e.block, e.created_at, p.pseudo FROM edit_log e LEFT JOIN players p ON p.id = e.player_id
			WHERE ${where} ORDER BY e.id DESC LIMIT 100`, args),
	]);
	return {
		players: who.map(r => ({ id: r.player_id, pseudo: r.pseudo, put: int(r.put), taken: int(r.taken), first: ts(r.first), last: ts(r.last) })),
		last: last.map(r => ({ x: gx * 256 + (r.addr & 255), y: gy * 256 + ((r.addr >> 8) & 255), z: r.addr >> 16, block: r.block, pseudo: r.pseudo, date: ts(r.created_at) })),
	};
}

// ------------------------------------------------------------------ annonce générale (site et jeu)
export async function announce(ctx) {
	const a = await setting(ctx, 'announce', null);
	return { announce: isObj(a) ? a : null };
}
export async function announceSet(ctx) {
	const text = ctx.str('text', 600), hours = ctx.int('hours');
	if (!text) { await setSetting(ctx, 'announce', null); return { ok: true }; }
	if (hours < 0 || hours > 24 * 365) fail('Durée invalide.');
	await setSetting(ctx, 'announce', { text, until: hours ? Date.now() + hours * 3600000 : 0, at: Date.now() });
	return { ok: true };
}

// ------------------------------------------------------------------ mode maintenance (server/game/maintenance-mode.mjs)
export async function maintenance(ctx) {
	return { maintenance: await maintenanceGet(ctx), standard: MAINTENANCE_TEXT };
}
export async function maintenanceSet(ctx) {
	if (!ctx.in.on) { await setSetting(ctx, 'maintenance', null); return { ok: true }; }
	await setSetting(ctx, 'maintenance', { text: ctx.str('text', 600) || MAINTENANCE_TEXT, at: Date.now() });
	publish({ t: 'maintenance' });   // les joueurs déjà en jeu sont coupés du temps réel
	return { ok: true };
}
