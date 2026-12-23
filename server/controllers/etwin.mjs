// Connexion avec Eternaltwin (OAuth 2, https://eternaltwin.org/docs/app/etwin-oauth). Le navigateur vient ici deux fois :
//   1. <base>auth/etwin            -> renvoyé vers Eternaltwin (/oauth/authorize), avec un « state » gardé dans la session ;
//   2. <base>auth/etwin?code=...   -> retour d'Eternaltwin : le serveur échange le code contre un jeton (/oauth/token), lit le
//                                     compte (/api/v1/auth/self), puis connecte le joueur Kube lié à ce compte.
// Liaison : un compte Eternaltwin = un joueur Kube (players.etwin_id). Au premier passage, la partie de visiteur de ce navigateur
// (bouton « Relier ma partie ») devient le compte du joueur (pseudo d'Eternaltwin). Sinon, s'il existe d'anciens comptes Kube
// (pseudo + mot de passe, d'avant Eternaltwin), le site demande d'abord « nouveau joueur, ou ancien compte ? » (etwinChoice) :
// l'ancien compte se relie avec son pseudo et son mot de passe, une dernière fois (etwinClaim), sinon un joueur est créé
// (etwinNew). Le mot de passe ne connecte jamais au site : il prouve seulement qu'un ancien compte est à soi.
// Configuration : variables ETERNALTWIN_* (écrites par Katal) ou KUBE_ETWIN_* (.env.example).
import crypto from 'node:crypto';
import { BASE, etwinCfg, etwinCallback } from '../config.mjs';
import { Binary, HttpError } from '../core/context.mjs';
import { jenc, int, str, bool, isObj, trim, mbLen, mbSubstr, time } from '../core/values.mjs';
import { fail } from '../core/context.mjs';
import { gameCfg } from '../game/settings.mjs';
import { logIn, addTokens, verifyPassword, NO_PASSWORD, guestCookiePlayer, guestCookieClear, loginLimit } from '../game/players.mjs';
import { isConfigAdmin } from '../game/admins.mjs';
import { autoSeedBeton } from '../game/beton.mjs';
import { friendsAtLogin } from '../game/friends.mjs';

const NO_STORE = { 'Cache-Control': 'no-store' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REFUSALS = {
	Q1012: 'Acceptez d\'abord les conditions d\'utilisation d\'Eternaltwin.', Q1013: 'Ce compte Eternaltwin est banni.',
	Q1014: 'Confirmez d\'abord votre adresse e-mail sur Eternaltwin.', Q1011: 'La demande de connexion a expiré : recommencez.',
};

// page où revenir après la connexion : une page du site, la gestion d'une zone (louer?zx=..&zy=..) ou un sujet du forum
// (forums?t=..), liens « Reconnectez-vous »
const BACK_RE = /^[a-z]{2,20}(\?zx=-?\d{1,6}&zy=-?\d{1,6}|\?t=\d{1,9})?$/;
const redirect = url => new Binary('', { ...NO_STORE, Location: url }, 302);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]);
// page d'erreur (ouverte par le navigateur, pas par le jeu : pas de JSON)
function page(msg, retry = false) {
	const b = esc(BASE);
	return new Binary('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Kube</title>'
		+ '<style>body{font:11pt Verdana,sans-serif;background:#2b4a7a;color:#fff;text-align:center;padding-top:15vh}a{color:#ffe46b}</style></head><body>'
		+ `<p>${esc(msg)}</p><p>` + (retry ? `<a href="${b}auth/etwin">Réessayer</a> · ` : '') + `<a href="${b}">Retour à Kube</a></p></body></html>`,
	{ ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8' }, 400);
}

// requête vers Eternaltwin : JSON en réponse (aussi pour les refus : { code, message })
async function etwinHttp(method, url, headers, body = null) {
	const res = await fetch(url, {
		method, signal: AbortSignal.timeout(10000), redirect: 'error',
		headers: { ...headers, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
		body: body ? JSON.stringify(body) : undefined,
	});
	const text = await res.text();
	let j;
	try { j = JSON.parse(text); } catch { j = null; }
	if (!isObj(j)) throw new Error(`${url} : réponse ${res.status} illisible`);
	if (res.status >= 500) throw new Error(`${url} : erreur ${res.status} ${text.slice(0, 200)}`);
	return j;
}

// Pseudo Kube tiré du nom d'Eternaltwin (mêmes règles que les pseudos du site : 3 à 20 lettres latines, chiffres, - ou _),
// rendu unique avec un nombre au bout s'il est déjà pris par un autre joueur.
async function etwinPseudo(ctx, name, self) {
	let s = trim(name).replace(/[^A-Za-z0-9À-ÖØ-öø-ÿ_-]+/gu, '_').replace(/^_+|_+$/g, '');
	if (/^visiteur/i.test(s) || /^mod[eéè]ration$/i.test(s)) s = 'ET_' + s;   // « Visiteur... » : parties sans compte ; « Modération » : messages des admins au forum
	if (mbLen(s) < 3) s = 'Joueur' + (s !== '' ? '_' + s : '');
	s = mbSubstr(s, 0, 20);
	let tryName = s;
	for (let i = 0; await ctx.db.val('SELECT id FROM players WHERE LOWER(pseudo) = LOWER(?) AND id <> ?', [tryName, self]); i++) {
		const n = String(i < 20 ? crypto.randomInt(2, 100) : crypto.randomInt(100, 100000));
		tryName = mbSubstr(s, 0, 20 - n.length) + n;
	}
	return tryName;
}

// page ouverte par le navigateur : une erreur imprévue donne une page, pas du JSON
export async function etwinAuth(ctx) {
	try {
		return await flow(ctx);
	} catch (e) {
		if (e instanceof HttpError) return page(e.body.error, true);
		console.error('Kube etwin :', e?.stack || e);
		return page('Erreur du serveur : réessayez dans un moment.', true);
	}
}

async function flow(ctx) {
	const E = etwinCfg();
	if (!E) return page('La connexion avec Eternaltwin n\'est pas configurée sur ce serveur.');
	const s = await ctx.session();
	const q = ctx.in;

	// ------------------------------------------------------------ 1. départ vers Eternaltwin
	if (q.code === undefined && q.error === undefined) {
		const state = crypto.randomBytes(16).toString('hex');
		// page où revenir : seulement une page du site (pas une adresse donnée par un lien d'ailleurs), ou la gestion d'une zone
		const back = BACK_RE.test(str(q.back)) ? str(q.back) : '';
		// link : bouton « Relier ma partie » (partie de visiteur de ce navigateur à relier à ce compte Eternaltwin)
		s.set('etwin', { state, at: time(), back, link: bool(q.link) });
		return redirect(E.uri + 'oauth/authorize?' + new URLSearchParams({
			// friends:read : amis Eternaltwin qui jouent à Kube (droits « Mes amis » des zones louées, game/friends.mjs) ; forum:write :
			// écrire sur le forum relié à celui d'Eternaltwin (game/etforum.mjs)
			response_type: 'code', client_id: E.client, redirect_uri: etwinCallback(E, ctx.req), state,
			scope: ['base', E.friends && 'friends:read', E.forum && 'forum:write'].filter(Boolean).join(' '),
		// espaces en %20 et non en « + » : la page d'accord d'Eternaltwin relit la demande sans changer les « + » en espaces, et refuse
		// alors « base+friends:read » comme un droit inconnu. URLSearchParams écrit un « + » voulu en %2B : seuls les espaces changent.
		}).toString().replace(/\+/g, '%20'));
	}

	// ------------------------------------------------------------ 2. retour d'Eternaltwin
	const req = s.get('etwin');
	s.del('etwin');   // un « state » ne sert qu'une fois
	// state différent : retour qui ne vient pas d'une demande de ce navigateur (connexion imposée par un autre site), ou trop vieux
	const st = str(q.state);
	if (!isObj(req) || typeof req.state !== 'string' || req.state.length !== st.length
		|| !crypto.timingSafeEqual(Buffer.from(req.state), Buffer.from(st)) || time() - int(req.at) > 900)
		return page('La demande de connexion a expiré : recommencez.', true);
	if (q.error !== undefined) return page('Connexion avec Eternaltwin annulée.', true);

	let self, token;
	await ctx.db.release();   // Eternaltwin peut mettre des secondes à répondre
	try {
		const tok = await etwinHttp('POST', E.api + 'oauth/token',
			{ Authorization: 'Basic ' + Buffer.from(`${E.client}:${E.secret}`).toString('base64') },
			{ code: str(q.code), grant_type: 'authorization_code' });
		if (!tok.access_token) {
			// autre refus : le code d'Eternaltwin est montré au joueur (à transmettre aux admins) et noté dans le journal du serveur
			// (onglet Serveur du panneau admin). Par exemple Q0002 : application non reconnue (identifiant ou clé secrète)
			const code = /^[A-Za-z0-9_]{1,16}$/.test(str(tok.code)) ? str(tok.code) : '';
			if (REFUSALS[code]) return page(REFUSALS[code], true);
			console.warn(`Kube etwin : échange du code refusé par Eternaltwin (${code || 'sans code'}) : ${str(tok.message).slice(0, 200)}`);
			return page(`Eternaltwin a refusé la connexion${code ? ` (${code})` : ''}.`, true);
		}
		token = String(tok.access_token);
		self = await etwinHttp('GET', E.api + 'api/v1/auth/self', { Authorization: 'Bearer ' + token });
	} catch (e) {
		console.error('Kube etwin :', e.message);
		return page('Eternaltwin ne répond pas : réessayez dans un moment.', true);
	}
	const uid = str(self.user?.id);
	if (self.type !== 'AccessToken' || !UUID_RE.test(uid)) return page('Réponse inattendue d\'Eternaltwin.', true);
	const name = str(self.user?.display_name?.current?.value);
	// permissions accordées par le joueur : friends:read, forum:write
	const friends = { token, friends: self.scopes?.friends_read === true, forum: self.scopes?.forum_write === true };

	// partie à relier : la partie de visiteur de ce navigateur (clé de reprise, cookie KUBEGUEST), seulement avec le bouton
	// « Relier ma partie » (link). Le visiteur n'est jamais connecté au site avant d'avoir relié sa partie. « Connexion » seul ne
	// relie aucune partie de visiteur.
	s.del('etwinNew');
	const cur = req.link ? await guestCookiePlayer(ctx) : null;
	let p = await ctx.db.one('SELECT * FROM players WHERE etwin_id = ?', [uid]);
	let isNew = false;
	if (p) {
		// « Relier ma partie » avec un compte Eternaltwin qui a déjà son joueur Kube : refusé (pas de doublon, pas de partie écrasée).
		// Le visiteur n'est pas connecté : sa partie attend toujours d'être reliée à un compte Eternaltwin sans joueur Kube.
		if (req.link)
			return page(`Ce compte Eternaltwin a déjà un joueur Kube (« ${p.pseudo} ») : votre partie de visiteur ne peut être reliée `
				+ 'qu\'à un compte Eternaltwin qui n\'a pas encore joué à Kube. Déconnectez-vous d\'Eternaltwin pour en choisir un autre.');
	} else if (cur && cur.is_guest && cur.etwin_id === null) {
		// première connexion : la partie de visiteur devient ce compte, avec le pseudo d'Eternaltwin. « AND etwin_id IS NULL » :
		// deux retours en même temps ne relient pas la partie deux fois.
		const r = await ctx.db.q('UPDATE players SET etwin_id = ?, pseudo = ?, is_guest = 0, guest_key = NULL WHERE id = ? AND etwin_id IS NULL',
			[uid, await etwinPseudo(ctx, name, cur.id), cur.id]);
		if (!r.rowCount) return page('La demande de connexion a expiré : recommencez.', true);
		guestCookieClear(ctx);
		p = await ctx.db.one('SELECT * FROM players WHERE id = ?', [cur.id]);
	} else if ((await gameCfg(ctx)).etwin_ask !== false && await oldAccounts(ctx)) {
		// pas encore de joueur Kube, et il reste d'anciens comptes à relier : le site demande lequel (page d'accueil, etwinChoice),
		// sauf si l'admin a coupé la question (Réglages, etwin_ask)
		// friends : jeton gardé le temps du choix (30 minutes au plus), pour lire ses amis une fois son joueur Kube choisi
		s.set('etwinNew', { uid, name, at: time(), back: req.back, friends });
		return redirect(BASE + '#bienvenue');
	} else {
		p = await createPlayer(ctx, uid, name);
		if (!p) return page('La demande de connexion a expiré : recommencez.', true);
		isNew = true;
	}
	if (p.banned) return page('Ce compte a été banni.', true);
	await enter(ctx, p, uid, friends);
	return redirect(BASE + (isNew ? 'choisir' : (req.back || 'play')));
}

// nouveau joueur (sans mot de passe : il se connecte seulement par Eternaltwin) ; null si un autre retour l'a créé au même instant
async function createPlayer(ctx, uid, name) {
	const id = await ctx.db.insertId(`INSERT INTO players (pseudo, pass_hash, etwin_id, items, last_seen, last_ip)
		VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?)`,
		[await etwinPseudo(ctx, name, 0), NO_PASSWORD, uid, jenc({ bag: 0, camera: 0 }), ctx.ip || null]).catch(e => {
		if (e.code === '23505') return null;   // pseudo pris entre-temps, ou compte créé par un autre retour au même instant
		throw e;
	});
	if (!id) return null;
	await addTokens(ctx, id, int((await gameCfg(ctx)).welcome), 'Cadeau de bienvenue');
	return ctx.db.one('SELECT * FROM players WHERE id = ?', [id]);
}

// connexion au site du joueur relié à ce compte Eternaltwin ; friends : { token, friends, forum } (jeton d'accès et permissions
// accordées : amis Eternaltwin, game/friends.mjs ; forum, game/etforum.mjs)
async function enter(ctx, p, uid, friends) {
	// administrateur de départ (KUBE_ADMINS) : nommé à sa connexion, puis le béton des zones de départ est posé s'il manque
	if (!p.is_admin && isConfigAdmin(uid)) {
		await ctx.db.q('UPDATE players SET is_admin = 1 WHERE id = ?', [p.id]);
		p.is_admin = 1;
		autoSeedBeton();
	}
	await logIn(ctx, p);
	await ctx.db.q('UPDATE players SET last_seen = CURRENT_TIMESTAMP, last_ip = ? WHERE id = ?', [ctx.ip || null, p.id]);
	// amis Eternaltwin : une panne de ce côté n'empêche jamais d'entrer
	await ctx.db.release();
	if (isObj(friends) && typeof friends.token === 'string')
		await friendsAtLogin(p.id, friends.token, { friends: !!friends.friends, forum: !!friends.forum }).catch(e => console.error('Kube amis :', e.message));
}

// ------------------------------------------------------------ « nouveau joueur, ou ancien compte ? »
// anciens comptes encore à relier : avec un mot de passe, pas visiteur, pas encore liés
const OLD = 'etwin_id IS NULL AND is_guest = 0 AND pass_hash <> ?';
const oldAccounts = async ctx => !!(await ctx.db.val(`SELECT 1 FROM players WHERE ${OLD} LIMIT 1`, [NO_PASSWORD]));
// leurs pseudos (panneau admin, Réglages)
export const oldAccountNames = async ctx => (await ctx.db.rows(`SELECT pseudo FROM players WHERE ${OLD} ORDER BY LOWER(pseudo)`, [NO_PASSWORD])).map(r => r[0]);

// retour d'Eternaltwin en attente de ce choix (session), 30 minutes au plus ; null sinon
export async function etwinPending(ctx) {
	const s = await ctx.session(), v = s.get('etwinNew');
	if (!isObj(v)) return null;
	if (time() - int(v.at) > 1800 || !UUID_RE.test(str(v.uid))) { s.del('etwinNew'); return null; }
	return v;
}
// maintenance : un compte de KUBE_ADMINS qui revient d'Eternaltwin sans joueur Kube passe quand même, le temps de choisir
// « nouveau » ou « ancien compte » (sinon le premier administrateur ne peut pas entrer sur un site en maintenance)
export async function pendingConfigAdmin(ctx) {
	const v = await etwinPending(ctx);
	return !!v && isConfigAdmin(v.uid);
}
async function pendingOrFail(ctx) {
	const v = await etwinPending(ctx);
	if (!v) fail('La demande de connexion a expiré : reconnectez-vous avec Eternaltwin.', 403);
	// ce compte Eternaltwin a eu son joueur entre-temps (autre onglet) : plus rien à choisir
	if (await ctx.db.val('SELECT id FROM players WHERE etwin_id = ?', [v.uid])) {
		(await ctx.session()).del('etwinNew');
		fail('Ce compte Eternaltwin a déjà son joueur Kube : reconnectez-vous avec Eternaltwin.', 409);
	}
	return v;
}

// « Je suis nouveau »
export async function etwinNew(ctx) {
	const v = await pendingOrFail(ctx);
	const p = await createPlayer(ctx, v.uid, str(v.name));
	if (!p) fail('La demande de connexion a expiré : reconnectez-vous avec Eternaltwin.', 409);
	(await ctx.session()).del('etwinNew');
	await enter(ctx, p, v.uid, v.friends);
	return { ok: true, go: 'choisir' };
}

// « J'avais déjà un compte Kube » : son pseudo et son mot de passe, une dernière fois. Le compte est relié, son mot de passe
// effacé (il se connecte ensuite seulement par Eternaltwin). Essais limités comme l'ancienne connexion (table login_fails).
export async function etwinClaim(ctx) {
	const v = await pendingOrFail(ctx);
	const pseudo = ctx.str('pseudo', 20);
	await loginLimit(ctx, pseudo);
	const p = await ctx.db.one('SELECT * FROM players WHERE LOWER(pseudo) = LOWER(?)', [pseudo]);
	if (!p || !(await verifyPassword(str(ctx.in.pass), p.pass_hash))) {
		await ctx.db.q('INSERT INTO login_fails (ip, pseudo) VALUES (?, ?)', [ctx.ip, pseudo]);
		fail('Pseudo ou mot de passe incorrect.');
	}
	if (p.etwin_id !== null) fail('Ce compte Kube est déjà relié à un autre compte Eternaltwin.', 409);
	if (p.banned) fail('Ce compte a été banni.', 403);
	// « AND etwin_id IS NULL » : deux envois en même temps ne le relient pas deux fois ; sess_ver + 1 : ses anciennes sessions
	// (connexions par mot de passe) sont fermées
	const r = await ctx.db.q('UPDATE players SET etwin_id = ?, pass_hash = ?, sess_ver = sess_ver + 1 WHERE id = ? AND etwin_id IS NULL',
		[v.uid, NO_PASSWORD, p.id]).catch(e => { if (e.code === '23505') return { rowCount: 0 }; throw e; });
	if (!r.rowCount) fail('Ce compte Kube vient d\'être relié à un autre compte Eternaltwin.', 409);
	(await ctx.session()).del('etwinNew');
	await enter(ctx, await ctx.db.one('SELECT * FROM players WHERE id = ?', [p.id]), v.uid, v.friends);
	return { ok: true, go: BACK_RE.test(str(v.back)) ? str(v.back) : 'play' };
}
