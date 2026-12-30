// Chat du jeu (touche T) : général, de proximité (50 zones autour), de la zone où l'on se trouve, d'un de ses groupes, ou du musée.
// Chat d'un groupe (canal c, zx : id du groupe) : réservé à ses membres d'aujourd'hui. L'appartenance est relue à chaque envoi et à
// chaque lecture de l'historique : qui quitte le groupe (ou en est renvoyé, ou le voit dissous) ne le lit plus et n'y écrit plus.
import { fail } from '../core/context.mjs';
import { ts, tsSec } from '../core/values.mjs';
import { playCheck, setMark } from '../game/anticheat.mjs';
import { needMe, needMember, lockMe, chatColor } from '../game/players.mjs';
import { publish } from '../realtime.mjs';
import { mainTag, MINE_ORDER } from '../game/groupes.mjs';
import { rollGames } from '../game/jeux.mjs';
import { randomInt } from 'node:crypto';
import { CHAT_PROX } from '../game/constants.mjs';
import { gameCfg } from '../game/settings.mjs';

export async function chatSend(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'écrire dans le chat.'));
	playCheck(me, ctx.in);
	// dés et petits jeux ({d20}, {pf}...) tirés ici, comme aux forums ; « /me danse » : action (jeu de rôle), affichée par le jeu
	const text = rollGames(ctx.text('text', 200).replace(/\s+/gu, ' ').trim());
	if (text === '' || /^\/me$/.test(text)) fail('Message vide.');
	if (/^\/(mort|succes)\b/i.test(text)) fail('Commande inconnue.');   // réservés aux annonces de mort (chatDeath) et de succès (rewardsPay)
	// m : salon du musée (Monde d'origine), à part ; p : proximité (zone de l'auteur gardée, voir chatHistory et le relais)
	const ch = { z: 'z', m: 'm', p: 'p', c: 'c' }[ctx.str('ch', 1)] ?? 'g';
	let zone = null, grp = null;
	if (ch === 'c' && !(await gameCfg(ctx)).grp_chat) fail('Le chat des groupes est fermé pour le moment.');
	if (ch === 'c' && !(grp = await myGroup(ctx, me.id, ctx.int('g')))) fail(ctx.int('g') ? 'Vous ne faites plus partie de ce groupe.' : 'Vous ne faites partie d\'aucun groupe.');
	if (ch === 'z' || ch === 'p') {
		if (me.px === null) fail('Vous n\'êtes dans aucune zone.');
		zone = [Math.floor(me.px / 32), Math.floor(me.py / 32)];
	}
	// anti-spam : un message toutes les 2 secondes, dix par minute, compté en base (toutes les sessions du compte)
	if (!me.is_admin) {
		const r = await ctx.db.one("SELECT COUNT(*) AS n, MAX(created_at) AS last FROM chat_messages WHERE player_id = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '60' SECOND", [me.id]);
		if (r.n >= 10 || (r.last !== null && Math.floor(Date.now() / 1000) - tsSec(r.last) < 2)) fail('Doucement ! Attendez un peu avant d\'écrire à nouveau.');
	}
	const id = await ctx.db.insertId('INSERT INTO chat_messages (channel, zx, zy, player_id, text) VALUES (?, ?, ?, ?, ?)', [ch, grp?.id ?? zone?.[0] ?? null, zone?.[1] ?? null, me.id, text]);
	const m = { id, pid: me.id, author: me.pseudo, tag: await mainTag(ctx, me), admin: !!me.is_admin, color: chatColor(me), date: Math.floor(Date.now() / 1000) * 1000, text };
	// groupe : seulement ses membres (relus ici, au moment du message)
	const to = grp ? (await ctx.db.all('SELECT player_id FROM groupe_membres WHERE groupe_id = ?', [grp.id])).map(r => r.player_id) : undefined;
	publish({ t: 'chat', ch, zone, grp: grp?.id, m, to, from: me.px === null ? null : [me.px, me.py] });
	return { ok: true, ch, zone, ...(grp ? { grp: grp.id } : {}), m };
}
// ses groupes : [{ id, tag }], le principal en premier
const myGroups = (ctx, pid) => ctx.db.all(`SELECT g.id, g.tag FROM groupe_membres m JOIN groupes g ON g.id = m.groupe_id JOIN players p ON p.id = m.player_id WHERE m.player_id = ? ORDER BY ${MINE_ORDER}`, [pid]);
// celui où il écrit (gid ; 0 : le premier), ou null s'il n'en fait pas partie
const myGroup = async (ctx, pid, gid) => { const l = await myGroups(ctx, pid); return (gid ? l.find(g => g.id === gid) : l[0]) ?? null; };

export async function chatHistory(ctx) {
	const me = await needMe(ctx);
	// tag : celui de son groupe principal aujourd'hui (pas celui du jour du message)
	const rows = async (where, args) => (await ctx.db.all(`SELECT c.*, p.pseudo, p.is_admin, p.chat_color, p.rewards_paid, gr.tag FROM chat_messages c JOIN players p ON p.id = c.player_id
		LEFT JOIN groupes gr ON gr.id = p.groupe_main WHERE c.hidden = 0 AND ${where} ORDER BY c.id DESC LIMIT 40`, args))
		.reverse().map(r => ({ id: r.id, pid: r.player_id, author: r.pseudo, tag: r.tag ?? null, admin: !!r.is_admin, color: chatColor(r), date: ts(r.created_at), text: r.text }));
	const zone = me.px === null ? null : [Math.floor(me.px / 32), Math.floor(me.py / 32)];
	const grps = me.is_guest || !(await gameCfg(ctx)).grp_chat ? [] : await myGroups(ctx, me.id), grp = grps[0];   // chat des groupes fermé : pas d'onglet
	const others = async l => { const out = []; for (const g of l) out.push({ id: g.id, tag: g.tag, m: await rows("c.channel = 'c' AND c.zx = ?", [g.id]) }); return out; };
	return {
		g: await rows("c.channel = 'g'", []), m: await rows("c.channel = 'm'", []), zone,
		// grp : son groupe (null : aucun, l'onglet « Groupe » disparaît) ; c : ses derniers messages ; grps : ses autres groupes, avec les leurs (m)
		grp: grp ? { id: grp.id, tag: grp.tag } : null, c: grp ? await rows("c.channel = 'c' AND c.zx = ?", [grp.id]) : [], grps: await others(grps.slice(1)),
		z: zone ? await rows("c.channel = 'z' AND c.zx = ? AND c.zy = ?", zone) : [],
		p: zone ? await rows("c.channel = 'p' AND c.zx BETWEEN ? AND ? AND c.zy BETWEEN ? AND ?", [zone[0] - CHAT_PROX, zone[0] + CHAT_PROX, zone[1] - CHAT_PROX, zone[1] + CHAT_PROX]) : [],
	};
}

// mort du joueur (noyade, lave) : annoncée à tous dans le chat général (ou du musée). Le texte « /mort lava 123 » désigne
// une phrase de src/js/morts.js (123 % nombre de phrases), la même pour tous. Au plus une annonce toutes les 10 à 20 minutes.
export async function chatDeath(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'mourir en public.'));
	playCheck(me, ctx.in);
	const reason = ctx.str('reason', 5) === 'lava' ? 'lava' : 'water';
	const ch = ctx.str('ch', 1) === 'm' ? 'm' : 'g';
	// repère de la carte (vrai monde seulement) : la dernière position connue du serveur, d'où il est tombé
	if (ch === 'g' && me.px !== null) await setMark(ctx, me, 'death', { x: Math.round(me.px * 10) / 10, y: Math.round(me.py * 10) / 10, z: Math.round(me.pz ?? 0), r: reason, t: Date.now() });
	if (ctx.in.announce === 0 || me.chat_quiet & 1) return { ok: true };   // près de la zone de départ, ou coupé dans Réglages : pas d'annonce
	// au plus une annonce toutes les 10 à 20 minutes : 10 min + (nombre tiré de la dernière annonce % 601) secondes
	const r = await ctx.db.one("SELECT text, created_at FROM chat_messages WHERE player_id = ? AND text LIKE '/mort %' ORDER BY id DESC LIMIT 1", [me.id]);
	if (r && Math.floor(Date.now() / 1000) - tsSec(r.created_at) < 600 + (+r.text.split(' ').pop() % 601)) return { ok: true };
	const text = `/mort ${reason} ${randomInt(1000)}`;
	const id = await ctx.db.insertId('INSERT INTO chat_messages (channel, zx, zy, player_id, text) VALUES (?, ?, ?, ?, ?)', [ch, null, null, me.id, text]);
	const m = { id, pid: me.id, author: me.pseudo, admin: !!me.is_admin, color: chatColor(me), date: Math.floor(Date.now() / 1000) * 1000, text };
	publish({ t: 'chat', ch, zone: null, m, from: me.px === null ? null : [me.px, me.py] });
	return { ok: true, ch, m };
}
