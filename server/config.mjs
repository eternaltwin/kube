// Configuration du serveur : variables d'environnement (liste et explications : .env.example). Un fichier .env à la racine est lu
// au démarrage s'il existe ; les variables déjà posées par le système passent avant lui.
//   PORT / WSS_PORT : ports du serveur (pages, API, et WebSocket du temps réel si WSS_PORT n'est pas donné ou est le même)
//   KUBE_<CLÉ>      : réglages du jeu (base de données, secrets, chemins...)
// Valeurs : « true » / « false » -> booléen, nombre entier -> nombre, sinon texte. Vide = valeur par défaut.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

export function cfg(key, def = null) {
	const v = process.env['KUBE_' + key.toUpperCase()];
	if (v === undefined || v === '') return def;
	if (v === 'true' || v === 'false') return v === 'true';
	return /^-?\d{1,9}$/.test(v) ? parseInt(v, 10) : v;
}

// chemin du site sur le domaine (« / » ou « /kube/ ») : toutes les adresses du serveur partent de là
export const BASE = ('/' + String(cfg('base_path', '/')).replace(/^\/+|\/+$/g, '') + '/').replace('//', '/');

export const PORT = parseInt(process.env.PORT || cfg('port', 8080), 10);
// WebSocket du temps réel : sur son propre port si WSS_PORT est donné (le serveur web y relaie /ws), sinon sur PORT (adresse <base>ws)
export const WSS_PORT = process.env.WSS_PORT ? parseInt(process.env.WSS_PORT, 10) : null;
export const HOST = process.env.HOST || cfg('host', '127.0.0.1');

// dossiers de données : à garder hors du dossier du site quand celui-ci est recloné à chaque mise en ligne
const dir = (k, def) => path.resolve(ROOT, String(cfg(k, def)));
export const UPLOADS = dir('uploads', 'uploads');             // ancien dossier des photos et avatars (tools/import_uploads.mjs) : ils sont en base
export const WORLD_CACHE = dir('world_cache', 'cache/world');  // grandes zones générées
// musée (Monde d'origine), facultatif : KUBE_ARCHIVE, sinon archive/ du site s'il existe (installation à la main, tools/musee),
// sinon <KUBE_WORLD_CACHE>/musee, où le panneau admin le fabrique (onglet Serveur) : hors du dossier du site, gardé d'une version à l'autre
export const ARCHIVE = cfg('archive') ? dir('archive', 'archive')
	: fs.existsSync(path.join(ROOT, 'archive', 'zones.json')) ? path.join(ROOT, 'archive') : path.join(WORLD_CACHE, 'musee');

// connexion avec Eternaltwin : null si elle n'est pas remplie. Avec elle, les comptes se créent seulement par Eternaltwin.
// Variables écrites par Katal (outil de mise en ligne d'Eternaltwin) : ETERNALTWIN_URL, ETERNALTWIN_CLIENT_ID et
// ETERNALTWIN_CLIENT_SECRET ; à défaut, les anciennes KUBE_ETWIN_URI, KUBE_ETWIN_CLIENT et KUBE_ETWIN_SECRET.
//   uri : Eternaltwin vu par le navigateur ; api (KUBE_ETWIN_API) : vu par ce serveur (par défaut uri) ; client, secret :
//   application OAuth ; callback (KUBE_ETWIN_CALLBACK, facultative) : adresse de <base>auth/etwin, exactement celle déclarée chez
//   Eternaltwin ; absente, elle est déduite de la requête (etwinCallback)
const env = k => { const v = process.env[k]; return v === undefined || v === '' ? null : String(v); };
export function etwinCfg() {
	const pick = (katal, k) => env(katal) ?? (cfg('etwin_' + k) === null ? null : String(cfg('etwin_' + k)));
	const e = {
		uri: pick('ETERNALTWIN_URL', 'uri'), client: pick('ETERNALTWIN_CLIENT_ID', 'client'), secret: pick('ETERNALTWIN_CLIENT_SECRET', 'secret'),
		api: pick(null, 'api'), callback: pick(null, 'callback'),
	};
	if (!e.uri || !e.client || !e.secret) return null;
	e.uri = e.uri.replace(/\/+$/, '') + '/';
	e.api = (e.api || e.uri).replace(/\/+$/, '') + '/';
	return e;
}
// adresse de retour d'Eternaltwin : KUBE_ETWIN_CALLBACK, sinon <site>auth/etwin d'après la requête (schéma et hôte vus par le
// navigateur, relayés par le serveur web devant : X-Forwarded-Proto, X-Forwarded-Host ou Host). Une adresse fausse (Host imposé)
// ne mène nulle part : Eternaltwin n'accepte que celle déclarée pour l'application.
export const etwinCallback = (E, req) => E.callback || `${req.protocol}://${req.host}${BASE}auth/etwin`;
