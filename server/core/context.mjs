// Contexte d'une requête de l'API : corps JSON reçu, connexion à la base, session, verrous tenus, petits caches
// (réglages, zones louées... lus une seule fois par requête) et kubes modifiés à envoyer au temps réel à la fin.
import { Db } from './db.mjs';
import * as sessions from './session.mjs';
import { bearer, patOpen } from './pat.mjs';
import { acquire, release, isLocked } from './locks.mjs';
import { int, str, trim, mbSubstr } from './values.mjs';
import { cleanText } from '../game/insultes.mjs';

// refus : réponse JSON { error, ...extra } avec ce code HTTP
export class HttpError extends Error {
	constructor(status, body) { super(body.error); this.status = status; this.body = body; }
}
export function fail(msg, status = 400, extra = {}) { throw new HttpError(status, { error: msg, ...extra }); }

// réponse brute d'une action (grandes zones du monde, carte ; pages et redirections de la connexion Eternaltwin)
export class Binary {
	constructor(data, headers = {}, status = 200) { this.data = data; this.headers = headers; this.status = status; }
}

export class Ctx {
	constructor(req, res, input = {}) {
		this.req = req;
		this.res = res;
		this.in = input;
		this.db = new Db();
		this.ip = (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
		this.secure = !!req.secure;
		this.cache = {};        // lectures gardées le temps de la requête
		this.flags = {};        // remarques de l'anti-triche pendant la requête (start_needs_dtc, dtc_spent)
		this.rtEdits = [];      // kubes modifiés : un seul envoi au temps réel, à la fin
		this.rtBy = 0;
		this.held = [];         // verrous tenus
		this.sess = undefined;  // session, lue au premier besoin
		this.pat = null;        // jeton d'accès personnel (en-tête Authorization: Bearer) à la place du cookie : { pid, tokenId… }
		this.meDone = false;
		this.mePlayer = null;
	}

	// valeurs du corps JSON : entier (défaut si absente), texte nettoyé et coupé à max caractères
	int(k, d = 0) { const v = this.in[k]; return v === undefined || v === null ? d : int(v); }
	str(k, max = 1000) { return mbSubstr(trim(str(this.in[k])), 0, max); }
	// texte écrit par un joueur et lu par les autres : insultes masquées (game/insultes.mjs)
	text(k, max = 1000) { return cleanText(this.str(k, max)); }

	cookie(name) { return this.req.cookies?.[name]; }
	setCookie(name, value, opts) {
		if (value === null) this.res.clearCookie(name, { path: opts.path, httpOnly: true, sameSite: 'lax', secure: opts.secure });
		else this.res.cookie(name, value, opts);
	}

	// session du cookie, ou celle du jeton d'accès personnel (core/pat.mjs) s'il y a un en-tête Authorization: Bearer (jeton faux : 401)
	async session() {
		if (this.sess === undefined) {
			const tok = bearer(this.req);
			if (tok !== null) {
				this.pat = await patOpen(this.db, this.ip, tok);
				this.sess = sessions.patSession(this.pat);
			} else this.sess = await sessions.open(this.db, this.cookie(sessions.COOKIE));
		}
		return this.sess;
	}

	// verrou nommé, gardé jusqu'à la fin de la requête ; false s'il est toujours pris après 10 s
	async lock(name) {
		if (this.held.includes(name)) return true;
		// il faudra attendre : connexion à la base rendue en attendant (sauf dans une transaction)
		if (isLocked(name) && !this.db.tx) await this.db.release();
		if (!(await acquire(name))) return false;
		this.held.push(name);
		return true;
	}

	rtEdit(pid, x, y, z, b) {
		if (!this.rtEdits.length) this.rtBy = pid;
		this.rtEdits.push([x, y, z, b]);
	}
	// tout ou rien : fn() dans une transaction ; en cas d'erreur, rien n'est gardé, ni envoyé au temps réel
	async transaction(fn) {
		const mark = this.rtEdits.length;
		await this.db.begin();
		try {
			const r = await fn();
			await this.db.commit();
			return r;
		} catch (e) {
			this.rtEdits.length = mark;
			await this.db.release();   // ROLLBACK, connexion rendue (une requête suivante en reprend une)
			throw e;
		}
	}

	// avant la réponse : session enregistrée (son cookie doit partir avec la réponse)
	async commit() {
		if (this.sess) await sessions.commit(this.db, this.sess, v => this.setCookie(sessions.COOKIE, v, sessions.cookieOptions(this.secure)));
	}
	// connexion à la base et verrous rendus avant la fin de la requête, pour une action qui attend ensuite longtemps sans eux
	// (photo_add attend le verdict de la vérification) : ni un joueur bloqué, ni une connexion à la base gardée pour rien.
	// Une lecture suivante reprend une connexion
	async letGo() {
		await this.db.release();
		for (const name of this.held.splice(0)) release(name);
	}
	// après : connexion à la base rendue, verrous rendus
	async close() {
		try { await this.db.release(); } catch (e) { console.error('Kube base :', e.message); }
		for (const name of this.held.splice(0)) release(name);
	}
}
