// Jetons d'accès personnels (PAT) : pour les applications non officielles (client natif kube-rs…), qui ne passent pas par la
// connexion Eternaltwin. Le joueur crée un jeton sur « Ma page » (connecté au site, par cookie), le copie une fois dans
// l'application, qui l'envoie ensuite avec chaque requête : en-tête « Authorization: Bearer kube_pat_… », à la place du cookie.
//
// - Jeton : « kube_pat_ » + 32 octets au hasard (base64url, 43 caractères). Montré une seule fois, à sa création. La base ne garde
//   que son empreinte SHA-256 (table api_tokens) : une copie de la base ne permet pas de jouer à la place d'un joueur.
// - Mêmes contrôles qu'avec le cookie : compte banni (players.banned), partie ouverte ailleurs (jeton de partie, other_game)…
//   Le jeton ne dépend pas du mot de passe : seul le joueur (page « Ma page ») ou le bannissement l'arrêtent.
// - Une session sans cookie lui correspond, gardée en mémoire (pas en base) : « undo » et « rate » (cadence des kubes) suivent le
//   jeton d'une requête à l'autre, comme avec le cookie.
// - Essais ratés (jeton inconnu ou révoqué) : au plus PAT_FAILS en 15 minutes par adresse IP (table login_fails, pseudo « #pat »),
//   au-delà, 429. Compté seulement quand le jeton est inconnu : un bon jeton ne coûte aucune lecture de plus (l'application
//   interroge le serveur toutes les 2 s) et passe toujours, même si d'autres se trompent derrière la même adresse IP.
// - Compte administrateur : refusé (game/players.mjs, me) ; il ne peut pas non plus créer de jeton.
// - Jeton de développement : une ligne de api_tokens écrite à la main dans la base de dev, avec l'empreinte d'un texte choisi
//   (docs/PAT.md). Le format kube_pat_ n'est donc pas exigé : tout jeton de PAT_LEN caractères au plus est cherché par son empreinte.
// - Un jeton ne crée, ne liste ni ne révoque de jetons, et n'ouvre aucun droit d'administrateur : seulement le jeu.
import crypto from 'node:crypto';
import { fail } from './context.mjs';

export const PAT_PREFIX = 'kube_pat_';
export const PAT_MAX = 20;          // jetons actifs par joueur
const PAT_FAILS = 10;               // essais ratés par adresse IP en 15 minutes
const FAIL_TAG = '#pat';            // dans login_fails.pseudo
const USED_EVERY = 60 * 1000;       // « dernière utilisation » écrite au plus une fois par minute et par jeton
const MEM_MAX = 10000;

const PAT_LEN = 200;           // au-delà, refusé sans le chercher
export const patHash = token => crypto.createHash('sha256').update(token).digest('hex');
export function patNew() { return PAT_PREFIX + crypto.randomBytes(32).toString('base64url'); }

// jeton de l'en-tête Authorization (Bearer), ou null s'il n'y en a pas. Un en-tête Bearer présent mais mal formé compte comme un
// jeton faux (refusé, essai raté).
export function bearer(req) {
	const h = req.get?.('Authorization') ?? req.headers?.authorization;
	if (typeof h !== 'string') return null;
	const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
	return m ? m[1] : null;
}

const vols = new Map();   // empreinte -> { vol, used } : données volatiles de la session du jeton, dernière écriture de last_used_at
function volOf(id) {
	let v = vols.get(id);
	if (v) { vols.delete(id); vols.set(id, v); return v; }
	v = { vol: {}, used: 0 };
	vols.set(id, v);
	if (vols.size > MEM_MAX) vols.delete(vols.keys().next().value);
	return v;
}
export function patForget(hash) { vols.delete(hash); }

const badToken = () => fail('Jeton d\'accès invalide ou révoqué.', 401, { code: 'bad_token' });

// joueur du jeton (pid, version de session) et données volatiles ; refus 401 / 429 sinon
export async function patOpen(db, ip, token) {
	const id = token.length > 0 && token.length <= PAT_LEN ? patHash(token) : null;
	const r = id && await db.one(`SELECT t.id, t.player_id, p.sess_ver FROM api_tokens t JOIN players p ON p.id = t.player_id
		WHERE t.hash = ? AND t.revoked_at IS NULL`, [id]);
	if (!r) {
		// essais ratés : la limite ne se lit que pour un jeton inconnu (deviner un jeton de 256 bits est de toute façon impossible)
		if (await db.val("SELECT COUNT(*) FROM login_fails WHERE ip = ? AND pseudo = ? AND at > CURRENT_TIMESTAMP - INTERVAL '15' MINUTE", [ip, FAIL_TAG]) >= PAT_FAILS)
			fail('Trop d\'essais : réessayez dans un quart d\'heure.', 429, { code: 'too_many' });
		await db.q('INSERT INTO login_fails (ip, pseudo) VALUES (?, ?)', [ip, FAIL_TAG]);
		if (id) patForget(id);
		badToken();
	}
	const v = volOf(id);
	const now = Date.now();
	if (now - v.used > USED_EVERY) {
		v.used = now;
		await db.q('UPDATE api_tokens SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?', [r.id]);
	}
	return { pid: r.player_id, sv: r.sess_ver, vol: v.vol, tokenId: r.id };
}
