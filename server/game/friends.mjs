// Amis Eternaltwin : la ligne « Mes amis » des droits d'une zone louée (game/zones.mjs) vaut pour les amis Eternaltwin du
// locataire qui jouent à Kube. Eternaltwin ne donne cette liste qu'avec la permission « friends:read » (KUBE_ETWIN_FRIENDS=1,
// à autoriser d'abord pour le canal de l'application chez Eternaltwin), demandée à la connexion du joueur (controllers/etwin.mjs) :
// GET <api>api/v1/friends/in_app, avec son jeton d'accès, rend ses amis qui ont déjà relié leur compte à Kube.
// La liste est gardée en base (players.etwin_friends : identifiants Eternaltwin), avec le jeton pour la relire plus tard :
//   - à chaque connexion par Eternaltwin ;
//   - quand le locataire ouvre la gestion de sa zone (controllers/rent.mjs, etwinFriends), si elle a plus de FRESH_PAGE ;
//   - pendant le jeu, quand un ami entre dans sa zone et que la liste a plus de FRESH_PLAY (en arrière-plan : la vérification
//     se fait tout de suite avec la liste gardée).
// Une amitié retirée chez Eternaltwin ne compte donc plus au plus tard FRESH_PLAY après. La liste d'amis du locataire n'est jamais
// envoyée aux autres joueurs : chacun reçoit seulement ses propres droits (rentalsFor).
import { etwinCfg } from '../config.mjs';
import { pool } from '../core/db.mjs';
import { jdec, jenc, str, vals, isObj, tsSec, time } from '../core/values.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const FRESH_PAGE = 120;          // secondes
const FRESH_PLAY = 30 * 60;
const MAX_FRIENDS = 2000;

export const friendsOn = () => !!etwinCfg()?.friends;

// identifiants Eternaltwin de la liste gardée (texte JSON de players.etwin_friends)
export const friendIds = v => new Set(vals(jdec(v ?? null, [])).filter(x => typeof x === 'string' && UUID_RE.test(x)));

// liste lue chez Eternaltwin avec ce jeton : identifiants ; 'revoked' (jeton refusé : retiré chez Eternaltwin) ; null (jeton
// sans la permission friends:read : il peut servir au forum, game/etforum.mjs) ; erreur si Eternaltwin ne répond pas
async function fetchFriends(E, token) {
	const res = await fetch(E.api + 'api/v1/friends/in_app', {
		signal: AbortSignal.timeout(8000), redirect: 'error', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
	});
	if (res.status === 401) return 'revoked';
	if (res.status === 403) return null;
	if (!res.ok) throw new Error(`amis Eternaltwin : réponse ${res.status}`);
	const j = await res.json();
	if (!isObj(j) || !Array.isArray(j.items)) throw new Error('amis Eternaltwin : réponse illisible');
	return j.items.map(it => str(it?.user?.id)).filter(id => UUID_RE.test(id)).slice(0, MAX_FRIENDS);
}

// relit la liste d'un joueur et la garde ; jeton refusé : jeton et liste effacés (plus d'amis jusqu'à sa prochaine connexion) ;
// jeton sans la permission : liste effacée (relue au plus tôt FRESH_PLAY après). Renvoie la liste, ou null. Une seule lecture à la
// fois par joueur.
const running = new Map();
export function refreshFriends(pid, token = null) {
	if (running.has(pid)) return running.get(pid);
	const job = (async () => {
		const E = etwinCfg();
		if (!E?.friends) return null;
		if (token === null) token = (await pool.query('SELECT etwin_token FROM players WHERE id = $1', [pid])).rows[0]?.etwin_token ?? null;
		if (!token) return null;
		const ids = await fetchFriends(E, token);
		if (ids === 'revoked') {
			await pool.query('UPDATE players SET etwin_token = NULL, etwin_friends = NULL, etwin_friends_at = NULL WHERE id = $1 AND etwin_token = $2', [pid, token]);
			return null;
		}
		if (ids === null) {
			await pool.query("UPDATE players SET etwin_friends = NULL, etwin_friends_at = (now() AT TIME ZONE 'utc') WHERE id = $1", [pid]);
			return null;
		}
		await pool.query("UPDATE players SET etwin_friends = $1, etwin_friends_at = (now() AT TIME ZONE 'utc') WHERE id = $2", [jenc(ids), pid]);
		return ids;
	})().catch(e => { console.error('Kube amis :', e.message); return null; }).finally(() => running.delete(pid));
	running.set(pid, job);
	return job;
}

// connexion par Eternaltwin (controllers/etwin.mjs) : jeton gardé s'il a une permission dont Kube se sert (scopes de
// api/v1/auth/self : friends, amis ; forum, écrire sur le forum relié, game/etforum.mjs), effacé sinon ; liste d'amis relue avec la
// permission, effacée sans elle (accord refusé, ou permission retirée chez Eternaltwin).
export async function friendsAtLogin(pid, token, { friends = false, forum = false } = {}) {
	const withFriends = friendsOn() && friends;
	await pool.query('UPDATE players SET etwin_token = $1 WHERE id = $2', [withFriends || (forum && !!etwinCfg()?.forum) ? token : null, pid]);
	if (withFriends) await refreshFriends(pid, token);
	else await pool.query('UPDATE players SET etwin_friends = NULL, etwin_friends_at = NULL WHERE id = $1', [pid]);
}

// liste du joueur pid (avec un jeton gardé : token) lue à at, vieille de plus de FRESH_PLAY : relue en arrière-plan
export function friendsMaybeStale(pid, token, at) {
	if (!token || !friendsOn()) return;
	if (at !== null && time() - tsSec(at) < FRESH_PLAY) return;
	refreshFriends(pid);
}
