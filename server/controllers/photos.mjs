// Photos prises dans le jeu (Appareil photo) : envoi, galerie, photos d'un joueur, « j'aime », commentaires.
// Images dans le S3 ou en base, servies à uploads/photos/<id>.jpg et <id>_t.jpg (miniature) : game/photos.mjs.
import { fail } from '../core/context.mjs';
import { pool } from '../core/db.mjs';
import { jdec, int, isObj, ts } from '../core/values.mjs';
import { titleOf } from '../game/titres.mjs';
import { me as meOf, avatarUrl, needMe, needMember, lockMe, throttle } from '../game/players.mjs';
import { rewardCodes } from '../game/jeux.mjs';
import { notifyLike, unnotifyLike, notifyComment, unnotifyComment, notifSeenPhoto } from '../game/notifs.mjs';
import { jpegData, jpegSize, photoThumb, savePhotoFiles } from '../game/photos.mjs';
import { parseShot, verifyLater, reserveSlot, releaseSlot } from '../game/photoverif.mjs';
import { gameCfg } from '../game/settings.mjs';

// taille la plus grande selon le niveau de l'Appareil photo (src/js/save.js PHOTO_SIZES) ; les admins : 2048 x 2048
// réseau d'une adresse : IPv4 entière ; IPv6, les 4 premiers groupes (/64 : la box d'une maison, dont la fin change souvent)
export function ipKey(ip) {
	ip = String(ip || '').replace(/^::ffff:/i, '');
	if (!ip) return null;
	return ip.includes(':') ? ip.toLowerCase().split(':').slice(0, 4).join(':') : ip;
}
const CAMERA_SIZES = { 1: [400, 300], 2: [800, 600], 3: [1024, 768] };
// « J'aime » : sans ceux de l'auteur sur sa propre photo (refusés depuis le 2026-12-04 ; les anciens restent en base)
const COUNTS = `(SELECT COUNT(*) FROM photo_likes l WHERE l.photo_id = ph.id AND l.player_id <> ph.player_id) AS likes,
	(SELECT COUNT(*) FROM photo_comments c WHERE c.photo_id = ph.id AND c.hidden = 0) AS comments`;
const THUMB_MAX = [200, 150];   // miniature : 100 x 75 envoyée par le jeu (une image annoncée en 65000 x 65000 bloquait le navigateur de ceux qui ouvrent la galerie)
const thumbOf = id => `uploads/photos/${id}_t.jpg`;

// une photo toutes les photo_gap secondes par joueur (réglage de l'admin, 60 par défaut ; vérifié en base, sous son verrou), et
// toutes les NET_GAP par réseau au plus (en mémoire : plusieurs comptes d'une même connexion). Les admins : sans limite. La
// réponse donne le délai au jeu (gap), qui ne renvoie rien avant (src/js/game.js, takePhoto)
const NET_GAP = 20;
const netLast = new Map();   // réseau -> heure de sa dernière photo (ms)
const VERDICT_MS = 5000;     // le jeu reste figé en attendant le verdict : au-delà, la photo sera publiée plus tard
const waitText = s => s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ' ' + String(s % 60).padStart(2, '0') + ' s' : ''}` : `${s} s`;

export async function photoAdd(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'enregistrer vos photos.'));
	// 300 photos sur 24 h au plus, supprimées comprises (leurs fichiers restent)
	const items = jdec(me.items, {});
	let size = CAMERA_SIZES[int(isObj(items) ? items.camera ?? 0 : 0)] ?? null;
	if (!size && !me.is_admin) fail('Il vous faut un Appareil photo (Boutique).');
	size ??= [2048, 2048];
	const cfg = await gameCfg(ctx), net = ipKey(ctx.ip), nowMs = Date.now(), gap = Math.max(0, int(cfg.photo_gap)), netGap = Math.min(NET_GAP, gap);
	// vérification coupée dans l'admin : publiée tout de suite, comme celles des admins
	const check = !me.is_admin && cfg.photo_verif !== false;
	if (!me.is_admin) {
		// avant tout le reste (lecture de l'image) : un envoi trop tôt ne coûte presque rien
		const last = ts(await ctx.db.val('SELECT MAX(created_at) FROM photos WHERE player_id = ?', [me.id]));
		const wait = Math.max(last === null ? 0 : gap - Math.floor((nowMs - last) / 1000), Math.ceil((netGap * 1000 - (nowMs - (netLast.get(net) || 0))) / 1000));
		if (wait > 0) fail(`Patientez encore ${waitText(wait)} avant la prochaine photo.`, 429, { wait });
		if (await ctx.db.val("SELECT COUNT(*) FROM photos WHERE player_id = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '1' DAY", [me.id]) >= 300)
			fail('Limite atteinte : 300 photos par 24 h, même supprimées. Réessayez plus tard.', 429);
		// trop de photos à vérifier en ce moment : refusée avant d'être enregistrée (le délai ne compte pas). Sinon sa place dans la
		// file est prise dès maintenant (rendue si l'envoi échoue avant la vérification)
		if (check && !reserveSlot()) fail('Trop de photos en ce moment : réessayez dans quelques secondes.', 503);
	}
	const slot = { held: check };   // place prise dans la file, pas encore passée à la vérification
	try { return { ...(await photoStore(ctx, me, items, size, net, nowMs, slot, check, cfg.photo_hash !== false)), gap: me.is_admin ? 0 : gap }; }
	finally { if (slot.held) releaseSlot(); }
}
async function photoStore(ctx, me, items, size, net, nowMs, slot, check, hashCheck) {
	const img = jpegData(ctx.in.img), thumb = jpegData(ctx.in.thumb);
	if (!img || !thumb || img.length > 3_000_000 || thumb.length > 100_000) fail('Image invalide.');
	const dim = jpegSize(img), tdim = jpegSize(thumb);
	if (!dim || dim.w > size[0] || dim.h > size[1] || !tdim || tdim.w > THUMB_MAX[0] || tdim.h > THUMB_MAX[1]) fail('Image invalide.');
	// la zone où est vraiment le joueur ; photo privée (touche P) : les coordonnées restent connues du serveur (modération) mais ne
	// sont montrées à personne d'autre
	const zx = me.px !== null ? Math.floor(me.px / 32) : ctx.int('zx'), zy = me.py !== null ? Math.floor(me.py / 32) : ctx.int('zy');
	// caméra et éclairage de la photo (anti-triche : game/photoverif.mjs)
	const shot = parseShot(typeof ctx.in.shot === 'string' ? jdec(ctx.in.shot, null) : ctx.in.shot);
	// la photo et ses images ensemble : jamais de photo sans image dans la galerie. Retenue (hidden = 2) jusqu'à sa vérification
	// (game/photoverif.mjs : publiée si rien à redire, sinon à valider par la modération) ; celles des admins, publiées tout de suite
	const id = await ctx.transaction(async () => {
		const id = await ctx.db.insertId('INSERT INTO photos (player_id, w, h, zx, zy, title, private, shot, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
			[me.id, dim.w, dim.h, zx, zy, ctx.text('title', 40) || 'Sans nom', ctx.int('private') ? 1 : 0, shot && JSON.stringify(shot), check ? 2 : 0]);
		await savePhotoFiles(ctx.db, id, img, thumb);
		return id;
	});
	if (!me.is_admin) {
		netLast.set(net, nowMs);
		if (netLast.size > 5000) for (const [k, t] of netLast) if (nowMs - t > NET_GAP * 1000) netLast.delete(k);
	}
	if (!check) return { ok: true, id, state: 'ok' };
	// vérifiée tout de suite (le jeu reste figé en attendant, « Photo en cours… ») : la réponse donne le verdict, sans que le jeu
	// ait à redemander. Pendant l'attente, ni le verrou du joueur ni la connexion à la base ne sont gardés
	slot.held = false;   // (verifyLater rend la place)
	const verdict = verifyLater({ id, pid: me.id, admin: false, kwatch: !!(isObj(items) && items.kwatch), shot, img, w: dim.w, h: dim.h, hashCheck,
		saved: me.px !== null ? [me.px, me.py] : null });
	await ctx.letGo();
	const code = await Promise.race([verdict, new Promise(r => setTimeout(() => r('late'), VERDICT_MS))]);
	// 'ok' publiée, 'refused' suspecte (textures ou image pas conformes : le jeu dit seulement « Erreur », elle attend la
	// modération), 'held' pas vérifiable (retenue pour la modération), 'check' pas encore vérifiée (publiée ensuite si rien à redire)
	return { ok: true, id, state: code === 0 ? 'ok' : code === 1 ? 'refused' : code === 'late' ? 'check' : 'held' };
}

// page « Photos » : toutes les photos visibles, triées (récentes, anciennes, plus aimées, plus commentées). Ouverte aux visiteurs
// sans compte, comme la page d'une photo (photoGet) : regarder ne demande pas d'être connecté.
const SORTS = { recent: 'ph.id DESC', old: 'ph.id ASC', likes: 'likes DESC, ph.id DESC', comments: 'comments DESC, ph.id DESC' };
const SHOWN = 'FROM photos ph JOIN players p ON p.id = ph.player_id WHERE ph.hidden = 0 AND p.banned = 0';
// tris « plus aimées » et « plus commentées » : ils comptent sur toutes les photos. Ordre gardé RANK_MS, calculé une seule fois même
// si beaucoup de visiteurs le demandent ensemble ; les nombres affichés, eux, sont toujours ceux du moment
const RANK_MS = 30000;
const ranks = new Map();   // tri -> { at, ids : promesse }
function ranked(sort) {
	let r = ranks.get(sort);
	if (!r || Date.now() - r.at > RANK_MS) {
		r = { at: Date.now(), ids: pool.query(`SELECT ph.id, ${COUNTS} ${SHOWN} ORDER BY ${SORTS[sort]}`).then(q => q.rows.map(x => x.id)) };
		r.ids.catch(() => ranks.delete(sort));
		ranks.set(sort, r);
	}
	return r.ids;
}
export async function photoGallery(ctx) {
	const asked = ctx.str('sort', 10), sort = Object.hasOwn(SORTS, asked) ? asked : 'recent';
	const per = 40, page = Math.max(0, Math.min(1000, ctx.int('page')));
	const cols = `SELECT ph.id, ph.title, ph.zx, ph.zy, ph.private, ph.created_at, p.pseudo, p.id AS pid, ${COUNTS} ${SHOWN}`;
	let total, rows;
	if (sort === 'likes' || sort === 'comments') {
		await ctx.db.release();
		const all = await ranked(sort), ids = all.slice(page * per, (page + 1) * per);
		total = all.length;
		rows = ids.length ? await ctx.db.all(`${cols} AND ph.id = ANY(CAST(? AS INT[]))`, [ids]) : [];
		rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
	} else {
		total = await ctx.db.val(`SELECT COUNT(*) ${SHOWN}`);
		rows = page * per < total ? await ctx.db.all(`${cols} ORDER BY ${SORTS[sort]} LIMIT ? OFFSET ?`, [per, page * per]) : [];
	}
	// photos privées : sans leurs coordonnées, comme partout ailleurs
	return {
		total, per,
		photos: rows.map(r => ({
			id: r.id, title: r.title, author: r.pseudo, authorId: r.pid, zx: r.private ? null : r.zx, zy: r.private ? null : r.zy, date: ts(r.created_at),
			thumb: thumbOf(r.id), likes: r.likes, comments: r.comments,
		})),
	};
}

export async function photoList(ctx) {
	const me = await needMe(ctx);
	const pid = ctx.int('player') || me.id;
	// (les siennes : aussi celles qui attendent leur vérification)
	const rows = await ctx.db.all(`SELECT ph.id, ph.title, ph.zx, ph.zy, ph.private, ph.created_at, ph.hidden, ${COUNTS}
		FROM photos ph WHERE ph.player_id = ? AND (ph.hidden = 0${pid === me.id ? ' OR ph.hidden = 2' : ''}) ORDER BY ph.id DESC LIMIT 200`, [pid]);
	const seeAll = pid === me.id || !!me.is_admin;
	return {
		photos: rows.map(r => ({
			id: r.id, title: r.title, private: !!r.private, zx: r.private && !seeAll ? null : r.zx, zy: r.private && !seeAll ? null : r.zy,
			date: ts(r.created_at), thumb: r.hidden ? photoThumb(r.id, true) : thumbOf(r.id), likes: r.likes, comments: r.comments,
			...(r.hidden ? { held: true } : {}),
		})),
	};
}

// ------------------------------------------------------------------ une photo : lecture, « j'aime », commentaires, titre, suppression
const PHOTO = 'SELECT ph.*, p.pseudo FROM photos ph JOIN players p ON p.id = ph.player_id WHERE ph.id = ?';
async function photoOpen(ctx) {
	const me = await needMe(ctx);
	const ph = await ctx.db.one(PHOTO + ' AND ph.hidden = 0', [ctx.int('id')]);
	if (!ph) fail('Cette photo n\'existe pas (ou plus).', 404);
	return { me, ph, mine: ph.player_id === me.id };
}
async function photoOut(ctx, me, id) {
	const [ph, likes, comments] = await Promise.all([
		ctx.db.one(PHOTO, [id]),
		ctx.db.all('SELECT p.pseudo FROM photo_likes l JOIN players p ON p.id = l.player_id JOIN photos x ON x.id = l.photo_id WHERE l.photo_id = ? AND l.player_id <> x.player_id', [id]),
		ctx.db.all('SELECT c.id, c.text, c.created_at, p.id AS pid, p.pseudo, p.avatar, p.avatar_px, p.avatar40, p.avatar24, p.title_key, p.title_icon FROM photo_comments c JOIN players p ON p.id = c.player_id WHERE c.photo_id = ? AND c.hidden = 0 ORDER BY c.id', [id]),
	]);
	const hidePos = ph.private && ph.player_id !== me.id && !me.is_admin;
	const titleOut = await titleOf(ctx);
	return {
		photo: {
			id: ph.id, title: ph.title, private: !!ph.private, zx: hidePos ? null : ph.zx, zy: hidePos ? null : ph.zy, w: ph.w, h: ph.h,
			img: `uploads/photos/${ph.id}.jpg`, author: ph.pseudo, authorId: ph.player_id, date: ts(ph.created_at), likes: likes.map(l => l.pseudo),
			comments: comments.map(c => ({ id: c.id, author: c.pseudo, pid: c.pid, avatar: avatarUrl({ ...c, id: c.pid }, 40), ...titleOut(c), date: ts(c.created_at), text: c.text })),
		},
	};
}

// lecture d'une photo : aussi pour un visiteur sans compte (lien partagé), qui la voit comme n'importe quel autre joueur
const VISITOR = { id: 0, is_admin: 0 };
export async function photoGet(ctx) {
	const me = await meOf(ctx);
	const ph = await ctx.db.one(PHOTO + ' AND ph.hidden = 0', [ctx.int('id')]);
	if (!ph) fail('Cette photo n\'existe pas (ou plus).', 404);
	if (me) await notifSeenPhoto(ctx, me, ph.id);   // photo ouverte : ses notifications sont lues
	return photoOut(ctx, me || VISITOR, ph.id);
}
export async function photoLike(ctx) {
	const { me, ph, mine } = await photoOpen(ctx);
	if (mine) fail('Vous ne pouvez pas aimer votre propre photo.');
	// aimer / ne plus aimer, en une requête (deux clics en même temps ne font pas d'erreur)
	const r = await ctx.db.q('DELETE FROM photo_likes WHERE photo_id = ? AND player_id = ?', [ph.id, me.id]);
	if (r.rowCount) await unnotifyLike(ctx, ph, me.id);
	else {
		// même réseau que l'auteur (un autre compte de la même maison) : ne compte pas pour le classement
		const ip = ipKey(ctx.ip), author = ipKey(await ctx.db.val('SELECT last_ip FROM players WHERE id = ?', [ph.player_id]));
		await ctx.db.q('INSERT INTO photo_likes (photo_id, player_id, ip, counted) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
			[ph.id, me.id, ip, ph.player_id !== me.id && !(ip && ip === author) ? 1 : 0]);
		if (!me.is_guest) await notifyLike(ctx, ph, me.id);
	}
	return photoOut(ctx, me, ph.id);
}
export async function photoComment(ctx) {
	const { me, ph } = await photoOpen(ctx);
	await needMember(ctx, 'commenter les photos.');
	const text = rewardCodes(ctx.text('text', 1000), me);   // récompenses montrées : seulement celles qu'il a
	if (text === '') fail('Commentaire vide.');
	await throttle(ctx, me, 'photo_comments');
	const cid = await ctx.db.insertId('INSERT INTO photo_comments (photo_id, player_id, text) VALUES (?, ?, ?)', [ph.id, me.id, text]);
	await notifyComment(ctx, ph, me.id, cid);
	return photoOut(ctx, me, ph.id);
}
export async function photoUncomment(ctx) {
	const { me, ph } = await photoOpen(ctx);
	const c = await ctx.db.one('SELECT id, player_id FROM photo_comments WHERE id = ? AND photo_id = ?', [ctx.int('comment'), ph.id]);
	if (!c || (c.player_id !== me.id && !me.is_admin)) fail('Impossible.');
	await ctx.db.q('UPDATE photo_comments SET hidden = 1 WHERE id = ?', [c.id]);
	await unnotifyComment(ctx, c.id);
	return photoOut(ctx, me, ph.id);
}
export async function photoRename(ctx) {
	const { me, ph, mine } = await photoOpen(ctx);
	if (!mine) fail('Impossible.');
	await ctx.db.q('UPDATE photos SET title = ? WHERE id = ?', [ctx.text('title', 40) || 'Sans nom', ph.id]);
	return photoOut(ctx, me, ph.id);
}
export async function photoDelete(ctx) {
	const { me, ph, mine } = await photoOpen(ctx);
	if (!mine && !me.is_admin) fail('Impossible.');
	await ctx.db.q('UPDATE photos SET hidden = 1 WHERE id = ?', [ph.id]);   // l'image n'est plus accessible par son adresse
	return { ok: true };
}
