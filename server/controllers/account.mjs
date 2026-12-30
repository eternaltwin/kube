// Comptes : état de la connexion, inscription et connexion par mot de passe (seulement sans Eternaltwin : avec elle, un ancien
// compte se relie après la connexion Eternaltwin, controllers/etwin.mjs), partie de visiteur, avatar, mot de passe.
import crypto from 'node:crypto';
import { etwinCfg } from '../config.mjs';
import { etForum, etSectionUrl } from '../game/etforum.mjs';
import { fail } from '../core/context.mjs';
import { jenc, mbLen, str, int } from '../core/values.mjs';
import { heldCount } from './admin/moderation.mjs';
import { PASS_MIN } from '../game/constants.mjs';
import { gameCfg, announceGet } from '../game/settings.mjs';
import { maintenanceGet } from '../game/maintenance-mode.mjs';
import {
	me, logIn, needMe, needMember, accountOut, avatarsOut, addTokens, hashPassword, verifyPassword, NO_PASSWORD,
	guestCookieIssue, guestCookiePlayer, guestCookieClear, loginLimit, lockSignup, traceSeen,
} from '../game/players.mjs';
import { AVATAR_SIZES, jpegData, jpegSize, pngData, saveAvatar, removeAvatar } from '../game/photos.mjs';
import { notifCount } from '../game/notifs.mjs';
import { etwinPending, pendingConfigAdmin } from './etwin.mjs';
import { groupBrief } from '../game/groupes.mjs';

const PSEUDO_RE = /^[A-Za-z0-9À-ÖØ-öø-ÿ_-]{3,20}$/u;   // lettres latines : pas de « а » cyrillique qui imite un pseudo existant

// forum relié à celui d'Eternaltwin (game/etforum.mjs) : adresse de la section Kube là-bas
const forumEt = () => (E => E ? { forumEt: etSectionUrl(E) } : {})(etForum());
export async function meAction(ctx) {
	let p = await me(ctx);
	const etwin = etwinCfg() !== null;   // connexion avec Eternaltwin : le site n'offre plus l'inscription par mot de passe
	// avec Eternaltwin, une partie de visiteur n'est plus une connexion au site : seulement une partie à relier
	if (p && p.is_guest && etwin) p = null;
	// maintenance : rien du compte n'est envoyé ni modifié, seulement le message (les administrateurs entrent normalement)
	const maintenance = await maintenanceGet(ctx);
	if (maintenance && !p?.is_admin && !(!p && etwin && await pendingConfigAdmin(ctx)))
		return { logged: false, maintenance: { text: maintenance.text, etwin } };
	const announce = await announceGet(ctx);
	if (!p) {
		const g = await guestCookiePlayer(ctx);
		// retour d'Eternaltwin sans joueur Kube : « nouveau joueur, ou ancien compte ? » (page d'accueil)
		const pend = etwin ? await etwinPending(ctx) : null;
		return { logged: false, guestBack: g ? g.pseudo : null, etwin, announce, ...forumEt(), ...(pend ? { etwinChoice: { name: str(pend.name) } } : {}) };
	}
	// visiteur sans clé de reprise (parties commencées avant elle) : on lui en donne une
	if (p.is_guest && (await guestCookiePlayer(ctx))?.id !== p.id) await guestCookieIssue(ctx, p.id);
	await ctx.db.q('UPDATE players SET last_seen = CURRENT_TIMESTAMP, last_ip = ? WHERE id = ?', [ctx.ip || null, p.id]);
	await traceSeen(ctx, p);
	return { ...(await accountOut(ctx, p)), ...(maintenance ? { maintenanceOn: true } : {}), etwin, etwinLinked: p.etwin_id !== null, announce, ...forumEt(), ...(p.is_guest ? {} : { nf: await notifCount(ctx, p) }),
		// admins : photos retenues à modérer (pastille du lien Admin)
		...(p.is_admin ? { modPhotos: int(await heldCount(ctx.db)) } : {}),
		// chef ou adjoint d'un groupe : demandes d'entrée à lire (pastille du lien Groupes)
		// son groupe (Ma page ; lien « Groupes » de la barre du haut : réglage « directement à mon groupe ») et les demandes qui y attendent
		...(p.is_guest ? {} : await groupBrief(ctx, p.id).then(b => ({ group: b.group, groupAsks: b.asks }))) };
}

export async function register(ctx) {
	if (etwinCfg()) fail('Les comptes se créent avec Eternaltwin.', 403);
	const pseudo = ctx.str('pseudo', 20), pass = str(ctx.in.pass);
	if (!PSEUDO_RE.test(pseudo)) fail('Pseudo invalide : 3 à 20 lettres, chiffres, - ou _.');
	if (/^visiteur/i.test(pseudo) || /^mod[eéè]ration$/i.test(pseudo)) fail('Ce pseudo est réservé : choisissez-en un autre.');   // « Modération » : messages des admins au forum
	if (mbLen(pass) < PASS_MIN) fail(`Le mot de passe doit faire au moins ${PASS_MIN} caractères.`);
	const guest = await me(ctx);
	await lockSignup(ctx);
	if (await ctx.db.val('SELECT id FROM players WHERE LOWER(pseudo) = LOWER(?) AND id <> ?', [pseudo, guest?.id ?? 0])) fail('Ce pseudo est déjà pris.');
	// nouveaux comptes (jetons de bienvenue) : 5 par connexion et par heure
	if (!(guest && guest.is_guest) && await ctx.db.val("SELECT COUNT(*) FROM players WHERE last_ip = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '1' HOUR", [ctx.ip]) >= 5)
		fail('Trop de comptes créés depuis votre connexion : réessayez plus tard.', 429);
	if (guest && guest.is_guest) {
		await ctx.db.q('UPDATE players SET pseudo = ?, pass_hash = ?, is_guest = 0, guest_key = NULL WHERE id = ?', [pseudo, await hashPassword(pass), guest.id]);
		guestCookieClear(ctx);   // le compte a maintenant un mot de passe : plus de clé de visiteur
		await logIn(ctx, guest);
		return { ok: true, converted: true };
	}
	const id = await ctx.db.insertId('INSERT INTO players (pseudo, pass_hash, items, last_seen, last_ip) VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)',
		[pseudo, await hashPassword(pass), jenc({ bag: 0, camera: 0 }), ctx.ip]);
	await addTokens(ctx, id, (await gameCfg(ctx)).welcome, 'Cadeau de bienvenue');
	await logIn(ctx, { id });
	return { ok: true };
}

// jouer sans compte (seulement sans Eternaltwin) : un compte « Visiteur » est créé, lié à ce navigateur (clé de reprise)
export async function guest(ctx) {
	if (etwinCfg()) fail('Connectez-vous avec votre compte Eternaltwin pour jouer.', 403);
	if (await me(ctx)) return { ok: true };
	// partie de visiteur déjà commencée dans ce navigateur : on la reprend (après une déconnexion par exemple)
	const g = await guestCookiePlayer(ctx);
	if (g) { await logIn(ctx, g); return { ok: true, resumed: true }; }
	await lockSignup(ctx);
	if (await ctx.db.val("SELECT COUNT(*) FROM players WHERE is_guest = 1 AND last_ip = ? AND created_at > CURRENT_TIMESTAMP - INTERVAL '1' HOUR", [ctx.ip]) >= 5)
		fail('Trop de parties de visiteur depuis votre connexion : créez plutôt un compte.', 429);
	let pseudo;
	do pseudo = 'Visiteur' + crypto.randomInt(1000, 1000000);
	while (await ctx.db.val('SELECT id FROM players WHERE LOWER(pseudo) = LOWER(?)', [pseudo]));
	const id = await ctx.db.insertId('INSERT INTO players (pseudo, pass_hash, is_guest, items, last_seen, last_ip) VALUES (?, ?, 1, ?, CURRENT_TIMESTAMP, ?)',
		[pseudo, NO_PASSWORD, jenc({ bag: 0, camera: 0 }), ctx.ip]);
	await addTokens(ctx, id, (await gameCfg(ctx)).welcome, 'Cadeau de bienvenue');
	await guestCookieIssue(ctx, id);
	await logIn(ctx, { id });
	return { ok: true };
}

export async function login(ctx) {
	// avec Eternaltwin, aucune autre connexion : un ancien compte se relie après la connexion Eternaltwin (etwinClaim)
	if (etwinCfg()) fail('Connectez-vous avec Eternaltwin.', 403);
	const pseudo = ctx.str('pseudo', 20);
	await loginLimit(ctx, pseudo);
	const p = await ctx.db.one('SELECT * FROM players WHERE LOWER(pseudo) = LOWER(?)', [pseudo]);
	if (!p || !(await verifyPassword(str(ctx.in.pass), p.pass_hash))) {
		await ctx.db.q('INSERT INTO login_fails (ip, pseudo) VALUES (?, ?)', [ctx.ip, pseudo]);
		fail('Pseudo ou mot de passe incorrect.');
	}
	if (p.banned) fail('Ce compte a été banni.', 403);
	await logIn(ctx, p);
	return { ok: true };
}

export async function logout(ctx) {
	(await ctx.session()).destroy();
	return { ok: true };
}

export function rename() {
	fail('Le pseudo ne peut pas être changé.');   // le pseudo est définitif (seul l'admin peut le changer)
}

// avatar personnalisé : format 110 (image principale, défaut), 40 ou 24. Un PNG a exactement la taille du format et est gardé sans
// perte ; l'image principale peut aussi être un petit JPEG, déjà recadré en 110 x 110 par le navigateur
const avatarFormat = ctx => {
	const size = ctx.int('format') || 110;
	if (!AVATAR_SIZES.includes(size)) fail('Format inconnu.');
	return size;
};
export async function avatarSet(ctx) {
	const p = await needMember(ctx, 'choisir un avatar.');
	const size = avatarFormat(ctx), png = pngData(ctx.in.img, size);
	if (!png) {
		if (size !== 110) fail(`Image invalide (PNG de ${size} x ${size}).`);
		const img = jpegData(ctx.in.img);
		if (!img || img.length > 80000) fail('Image invalide (JPEG de 80 Ko au plus, ou PNG de 110 x 110).');
		const d = jpegSize(img);
		if (!d || d.w > 256 || d.h > 256) fail('Image invalide.');
		await saveAvatar(ctx.db, p.id, size, img, false);
	} else await saveAvatar(ctx.db, p.id, size, png, true);
	return avatarsNow(ctx, p.id);
}
export async function avatarRemove(ctx) {
	const p = await needMe(ctx);
	// sans format : toutes ses images
	await removeAvatar(ctx.db, p.id, ctx.in.format === undefined ? AVATAR_SIZES : [avatarFormat(ctx)]);
	return avatarsNow(ctx, p.id);
}
const avatarsNow = async (ctx, pid) => ({ ok: true, ...avatarsOut(await ctx.db.one('SELECT p.id, p.avatar, p.avatar_px, p.avatar40, p.avatar24 FROM players p WHERE p.id = ?', [pid])) });

// Réglages : annonces du chat général coupées (players.chat_quiet : 1 ses morts, 2 ses succès)
export async function chatQuiet(ctx) {
	const p = await needMe(ctx);
	const v = int(ctx.in.quiet ?? 0) & 3;
	await ctx.db.q('UPDATE players SET chat_quiet = ? WHERE id = ?', [v, p.id]);
	return { ok: true, quiet: v };
}

export async function password(ctx) {
	const p = await needMe(ctx);
	if (!(await verifyPassword(str(ctx.in.old), p.pass_hash))) fail('Mot de passe actuel incorrect.');
	if (mbLen(str(ctx.in.pass)) < PASS_MIN) fail(`Le mot de passe doit faire au moins ${PASS_MIN} caractères.`);
	// les autres sessions de ce compte (autre appareil, mot de passe volé) sont déconnectées ; celle-ci reste ouverte
	await ctx.db.q('UPDATE players SET pass_hash = ?, sess_ver = sess_ver + 1 WHERE id = ?', [await hashPassword(str(ctx.in.pass)), p.id]);
	(await ctx.session()).set('sv', p.sess_ver + 1);
	return { ok: true };
}
