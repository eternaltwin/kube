// Admin : tableau de bord (chiffres et courbes), liste et fiche des joueurs, positions sur la carte.
import { fail } from '../../core/context.mjs';
import { jdec, isObj, vals, ts, ymd, time } from '../../core/values.mjs';
import { ONLINE_SECONDS } from '../../game/constants.mjs';
import { RENTAL_SELECT, rentalOut, rentalsAll } from '../../game/zones.mjs';
import { avatarUrl, history } from '../../game/players.mjs';
import { DIR as WORLD_DIR, KEEP_FILE } from '../../game/world.mjs';
import { ipKey } from '../photos.mjs';
import fs from 'node:fs';
import path from 'node:path';

// en jeu = le jeu ouvert envoie sa position toutes les 2 s ; jeu fermé depuis 30 s = hors ligne
export const ONLINE = `pos_at > CURRENT_TIMESTAMP(3) - INTERVAL '${ONLINE_SECONDS}' SECOND`;

export function playerRow(r) {
	return {
		id: r.id, pseudo: r.pseudo, admin: !!r.is_admin, guest: !!r.is_guest, banned: !!r.banned, tokens: r.tokens,
		x: r.px, y: r.py, z: r.pz, zone: r.px === null ? null : [Math.floor(r.px / 32), Math.floor(r.py / 32)],
		taken: r.kubes_taken, placed: r.kubes_placed, found: r.kubes_found, power: r.power,
		created: ts(r.created_at), seen: ts(r.last_seen), online: !!r.online, score: r.cheat_score ?? 0,
	};
}

const DAYS = 30;
// nombre de lignes par jour sur les 30 derniers jours (jours sans rien compris) : [["2026-01-31", n], …]
async function series(ctx, table, col = 'created_at') {
	const rows = await ctx.db.rows(`SELECT CAST(${col} AS DATE) AS d, COUNT(*) AS n FROM ${table}
		WHERE ${col} >= CURRENT_DATE - INTERVAL '${DAYS}' DAY GROUP BY CAST(${col} AS DATE)`);
	const m = new Map(rows);
	const out = [], now = time();
	for (let i = DAYS; i >= 0; i--) { const d = ymd(now - i * 86400); out.push([d, m.get(d) ?? 0]); }
	return out;
}

export async function stats(ctx) {
	// une seule lecture de la table players pour ses compteurs
	const p = await ctx.db.one(`SELECT
		COUNT(*) FILTER (WHERE is_guest = 0) AS players, COUNT(*) FILTER (WHERE is_guest = 1) AS guests,
		COUNT(*) FILTER (WHERE ${ONLINE}) AS online, COUNT(*) FILTER (WHERE last_seen >= CURRENT_DATE) AS today,
		COUNT(*) FILTER (WHERE last_seen >= CURRENT_DATE - INTERVAL '7' DAY) AS week, COUNT(*) FILTER (WHERE banned = 1) AS banned,
		COALESCE(SUM(kubes_taken), 0) AS taken, COALESCE(SUM(kubes_placed), 0) AS placed, COALESCE(SUM(tokens), 0) AS tokens FROM players`);
	const [edits, editsToday, photos, forumPosts, zonePosts, rentals, top, ...curves] = await Promise.all([
		ctx.db.val('SELECT COUNT(*) FROM edit_log'),
		ctx.db.val('SELECT COUNT(*) FROM edit_log WHERE created_at >= CURRENT_DATE'),
		ctx.db.val('SELECT COUNT(*) FROM photos WHERE hidden = 0'),
		ctx.db.val('SELECT COUNT(*) FROM forum_posts WHERE hidden = 0'),
		ctx.db.val('SELECT COUNT(*) FROM zone_posts WHERE hidden = 0'),
		ctx.db.val('SELECT COUNT(*) FROM rentals WHERE until > CURRENT_TIMESTAMP'),
		ctx.db.all('SELECT id, pseudo, kubes_taken + kubes_placed AS n FROM players ORDER BY n DESC LIMIT 10'),
		series(ctx, 'players'), series(ctx, 'players', 'last_seen'), series(ctx, 'edit_log'), series(ctx, 'photos'), series(ctx, 'forum_posts'),
	]);
	return {
		players: p.players, guests: p.guests, online: p.online, today: p.today, week: p.week, banned: p.banned,
		edits, editsToday, taken: p.taken, placed: p.placed, photos, posts: forumPosts + zonePosts, rentals, tokens: p.tokens,
		series: { inscriptions: curves[0], actifs: curves[1], kubes: curves[2], photos: curves[3], messages: curves[4] },
		top,
	};
}

const SORTS = {
	cheat: 'cheat_score DESC', seen: 'last_seen DESC', new: 'id DESC', kubes: '(kubes_taken + kubes_placed) DESC', tokens: 'tokens DESC', pseudo: 'pseudo ASC',
};
// activité, d'après la dernière visite
const SEEN = d => `last_seen >= CURRENT_TIMESTAMP - INTERVAL '${d}' DAY`;
const ACTIVITY = {
	day: SEEN(1), week: SEEN(7), month: SEEN(30),
	idle: `last_seen < CURRENT_TIMESTAMP - INTERVAL '30' DAY`, idle90: `last_seen < CURRENT_TIMESTAMP - INTERVAL '90' DAY`, never: 'last_seen IS NULL',
};
const FILTERS = { online: ONLINE, admin: 'is_admin = 1', banned: 'banned = 1', guest: 'is_guest = 1', member: 'is_guest = 0', ...ACTIVITY };
export async function players(ctx) {
	let where = '1 = 1';
	const args = [];
	const q = ctx.str('q', 20);
	if (q !== '') { where += " AND LOWER(pseudo) LIKE LOWER(?) ESCAPE '\\'"; args.push('%' + q.replace(/[\\%_]/g, c => '\\' + c) + '%'); }
	const f = FILTERS[ctx.str('filter', 10)];
	if (f) where += ' AND ' + f;
	const order = SORTS[ctx.str('sort', 10)] ?? SORTS.seen;
	const page = Math.max(0, ctx.int('page'));
	const [total, rows] = await Promise.all([
		ctx.db.val(`SELECT COUNT(*) FROM players WHERE ${where}`, args),
		ctx.db.all(`SELECT id, pseudo, is_admin, is_guest, banned, tokens, px, py, pz, kubes_taken, kubes_placed, kubes_found, power, cheat_score,
			created_at, last_seen, (${ONLINE}) AS online FROM players WHERE ${where} ORDER BY ${order}, id LIMIT 50 OFFSET ?`, [...args, page * 50]),
	]);
	return { total, players: rows.map(playerRow) };
}

// nombre de joueurs inscrits (sans les visiteurs) par activité : une seule lecture de la table
export async function activity(ctx) {
	const r = await ctx.db.one(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE ${ONLINE}) AS online,
		${Object.entries(ACTIVITY).map(([k, w]) => `COUNT(*) FILTER (WHERE ${w}) AS ${k}`).join(', ')},
		COUNT(*) FILTER (WHERE created_at >= CURRENT_TIMESTAMP - INTERVAL '7' DAY) AS new7
		FROM players WHERE is_guest = 0`);
	const o = {};
	for (const [k, v] of Object.entries(r)) o[k] = Number(v);
	return o;
}

export async function player(ctx) {
	const p = await ctx.db.one(`SELECT *, (${ONLINE}) AS online FROM players WHERE id = ?`, [ctx.int('id')]);
	if (!p) fail('Joueur introuvable.', 404);
	const s0 = jdec(p.state, {}), s = isObj(s0) ? s0 : {};
	const [hist, photos, posts, edits, rentals] = await Promise.all([
		history(ctx, p.id),
		ctx.db.val('SELECT COUNT(*) FROM photos WHERE player_id = ? AND hidden = 0', [p.id]),
		ctx.db.val('SELECT COUNT(*) FROM forum_posts WHERE player_id = ? AND hidden = 0', [p.id]),
		ctx.db.val('SELECT COUNT(*) FROM edit_log WHERE player_id = ?', [p.id]),
		ctx.db.all(RENTAL_SELECT + ' WHERE r.player_id = ? AND r.until > CURRENT_TIMESTAMP', [p.id]),
	]);
	return {
		player: {
			...playerRow(p),
			items: jdec(p.items), lastIp: p.last_ip, avatar: avatarUrl(p),
			inv: p.is_admin || p.inv === null ? s.inv ?? [] : jdec(p.inv, []), stats: s.stats ?? [], discovered: vals(s.discovered).length,
			history: hist, photos, posts, edits, rentals: rentals.map(rentalOut),
		},
	};
}

// doubles comptes : même navigateur (cookie KUBEDEV) ou même réseau (IP, /64 en IPv6), sur 90 jours + la dernière IP connue.
// Au-delà de SHARED comptes, un réseau est marqué partagé (opérateur, lycée...)
const SHARED = 8;
export async function doubles(ctx) {
	const traces = await ctx.db.all('SELECT player_id, ip, device, ua, last_at FROM player_traces');
	const last = await ctx.db.all("SELECT id, last_ip, last_seen FROM players WHERE last_ip IS NOT NULL AND last_ip <> ''");
	const groups = new Map();
	const add = (kind, key, pid, at, ua, ip) => {
		if (!key) return;
		const k = kind + ':' + key;
		let g = groups.get(k);
		if (!g) groups.set(k, g = { kind, key, ips: new Set(), members: new Map() });
		if (ip) g.ips.add(ip);
		const m = g.members.get(pid), t = ts(at);
		if (!m || t > m.last) g.members.set(pid, { last: t, ua: ua || m?.ua || '' });
	};
	for (const r of traces) {
		add('device', r.device?.trim(), r.player_id, r.last_at, r.ua, r.ip);
		add('ip', ipKey(r.ip), r.player_id, r.last_at, r.ua, r.ip);
	}
	for (const r of last) add('ip', ipKey(r.last_ip), r.id, r.last_seen, '', r.last_ip);
	const shared = [...groups.values()].filter(g => g.members.size > 1);
	const ids = [...new Set(shared.flatMap(g => [...g.members.keys()]))];
	const players = new Map();
	for (let i = 0; i < ids.length; i += 500) {
		const part = ids.slice(i, i + 500);
		for (const p of await ctx.db.all(`SELECT id, pseudo, is_guest, is_admin, banned, etwin_id, created_at, last_seen FROM players WHERE id IN (${part.map(() => '?').join(', ')})`, part))
			players.set(p.id, p);
	}
	const out = shared.map(g => ({
		kind: g.kind,
		key: g.kind === 'device' ? g.key.slice(0, 8) : g.key,
		ips: g.kind === 'device' ? [...g.ips].slice(0, 10) : [],
		shared: g.kind === 'ip' && g.members.size > SHARED,
		last: Math.max(...[...g.members.values()].map(m => m.last || 0)),
		players: [...g.members].filter(([id]) => players.has(id)).map(([id, m]) => {
			const p = players.get(id);
			return { id, pseudo: p.pseudo, guest: !!p.is_guest, admin: !!p.is_admin, banned: !!p.banned, etwin: !!p.etwin_id,
				created: ts(p.created_at), seen: m.last || ts(p.last_seen), ua: m.ua };
		}).sort((a, b) => a.created - b.created),
	})).filter(g => g.players.length > 1);
	out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'device' ? -1 : 1) || a.shared - b.shared || b.players.length - a.players.length || b.last - a.last);
	return { groups: out.slice(0, 300), total: out.length, shared: SHARED };
}

export async function positions(ctx) {
	const rows = await ctx.db.all(`SELECT id, pseudo, px, py, pz, is_admin, (${ONLINE}) AS online, last_seen FROM players
		WHERE px IS NOT NULL AND last_seen >= CURRENT_TIMESTAMP - INTERVAL '30' DAY ORDER BY id`);
	return {
		players: rows.map(r => ({ id: r.id, pseudo: r.pseudo, x: r.px, y: r.py, z: r.pz, admin: !!r.is_admin, online: !!r.online, seen: ts(r.last_seen) })),
		rentals: await rentalsAll(ctx),
	};
}

// rendu des joueurs vus sur 7 jours (montre Kwatch, Mode HD) : une seule lecture, quand l'admin ouvre le tableau de bord
export async function gfx(ctx) {
	const rows = await ctx.db.all(`SELECT id, pseudo, gfx, last_seen, CASE WHEN ${ONLINE} THEN 1 ELSE 0 END AS online FROM players
		WHERE gfx >= 8 AND last_seen >= CURRENT_TIMESTAMP - INTERVAL '7' DAY ORDER BY online DESC, last_seen DESC LIMIT 500`);
	const online = {}, week = {};
	for (const r of rows) for (const c of r.online ? [online, week] : [week]) {
		const k = r.gfx & 16 ? 4 : r.gfx & 3;   // 16 : Montre en temps réel
		c[k] = (c[k] || 0) + 1;
		if (r.gfx & 4) c.hd = (c.hd || 0) + 1;
		c.all = (c.all || 0) + 1;
	}
	return { online, week, list: rows.map(r => ({ id: r.id, pseudo: r.pseudo, gfx: r.gfx, online: !!r.online, seen: ts(r.last_seen) })) };
}

// ------------------------------------------------------------------ taille du monde (carte du tableau de bord)
// Une grande zone a un fichier .bin.gz (son terrain d'origine, la référence) dès qu'elle est créée : sa date dit quand. Le reste du
// dossier (.z, .t, .land, bruts .bin) se refait tout seul depuis ce .gz. Lire la date de chaque fichier coûte quand il y en a des
// centaines de milliers : chiffres gardés 10 minutes.
let storageMemo = null;
async function scanDir(dir, each) {
	let names;
	try { names = await fs.promises.readdir(dir); } catch { return; }
	for (let i = 0; i < names.length; i += 256)
		await Promise.all(names.slice(i, i + 256).map(async n => { try { each(n, await fs.promises.stat(path.join(dir, n))); } catch { } }));
}
export async function storage(ctx) {
	if (storageMemo && storageMemo.at > Date.now() - 600000) return storageMemo.r;
	let zones = 0, terrain = 0, cache = 0, raw = 0, kept = 0;
	const perDay = new Map();
	await scanDir(WORLD_DIR, (n, st) => {
		if (n.endsWith('.bin.gz')) {
			zones++; terrain += st.size;
			const d = ymd(Math.floor(st.mtimeMs / 1000));
			perDay.set(d, (perDay.get(d) ?? 0) + 1);
		} else if (n.endsWith('.bin')) raw += st.size;   // brut de 2 Mo : raccourci des zones qui servent, effacé quand elles ne servent plus
		else if (/\.bin\.(z|t|ta|land)$/.test(n)) cache += st.size;
	});
	// îles de l'ancien monde gardées (u0.keep et u0-v1) : irremplaçables aussi
	await scanDir(WORLD_DIR + '-v1', (n, st) => { if (n.endsWith('.bin.gz')) kept += st.size; else if (n.endsWith('.bin')) raw += st.size; });
	try { kept += (await fs.promises.stat(KEEP_FILE)).size; } catch { }
	const now = time(), series = [];
	for (let i = DAYS; i >= 0; i--) { const d = ymd(now - i * 86400); series.push([d, perDay.get(d) ?? 0]); }
	// rythme : moyenne des 7 derniers jours complets (pas aujourd'hui, commencé)
	const week = series.slice(-8, -1).reduce((a, [, n]) => a + n, 0) / 7;
	const [db, edits, log] = (await Promise.all([
		ctx.db.val('SELECT pg_database_size(current_database())'),
		ctx.db.val("SELECT pg_total_relation_size('world_edits')"), ctx.db.val("SELECT pg_total_relation_size('edit_log')"),
	])).map(Number);
	const r = {
		zones, terrain, cache, raw, kept, db, edits, log, series,
		perDay: Math.round(week), terrainZone: zones ? terrain / zones : 0, cacheZone: zones ? cache / zones : 0,
	};
	storageMemo = { at: Date.now(), r };
	return r;
}

