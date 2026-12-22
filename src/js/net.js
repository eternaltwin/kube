// Accès au serveur (API : <site>api/<action>). Sans serveur (simple serveur de fichiers), le site reste en mode solo :
// tout est alors enregistré dans le navigateur.
// play : jeton de la partie ouverte (une seule à la fois par compte) ; kicked : partie ouverte ailleurs depuis
export const net = { online: false, logged: false, me: null, play: null, kicked: false, onKicked: null,
	busy: 0 };   // busy : requêtes en cours (instant.js : page complète ou non)

import { showMaintenance } from './maintenance-screen.js';

const URL_API = new URL('api/', document.baseURI).href;   // à côté des pages (toutes à la racine du site)

// requêtes lancées d'avance : une page demande ses données dès son chargement, pendant que site.js vérifie le compte
// (siteReady) ; le premier api() avec la même action et les mêmes paramètres reprend la requête déjà partie
const early = new Map();
const reqKey = (action, data) => action + ' ' + JSON.stringify(data);
export function prefetch(action, data = {}) {
	const p = send(action, data);
	p.catch(() => { });   // l'erreur éventuelle est rendue à la page quand elle reprend la requête
	early.set(reqKey(action, data), p);
}

export function api(action, data = {}, opts = {}) {
	const key = reqKey(action, data), p = early.get(key);
	if (p) { early.delete(key); return p; }
	return send(action, data, opts);
}

async function send(action, data, opts) {
	net.busy++;
	try { return await call(action, data, opts); } finally { net.busy--; }
}
async function call(action, data, { keepalive = false } = {}) {
	let r;
	try {
		r = await fetch(URL_API + action, {
			method: 'POST', credentials: 'same-origin', keepalive,
			headers: { 'Content-Type': 'application/json', 'X-Kube': '1' },
			body: JSON.stringify(data),
		});
	} catch (e) { throw Object.assign(new Error('Le serveur ne répond pas.'), { offline: true }); }
	let j = null;
	try { j = await r.json(); } catch (e) { }
	if (!j) throw Object.assign(new Error('Le serveur ne répond pas.'), { offline: true });
	// maintenance : écran plein, et la réponse n'arrive jamais à la page (rien n'est effacé ni marqué comme enregistré)
	if (j.maintenance?.text && action === 'me' || j.code === 'maintenance') {
		showMaintenance(j.maintenance || { text: j.error });
		return new Promise(() => { });
	}
	// partie arrêtée : ouverte ailleurs (other_game) ou Dématérialisateur utilisé (dtc)
	if ((j.code === 'other_game' || j.code === 'dtc') && !net.kicked) { net.kicked = true; if (net.onKicked) net.onKicked(j.code); }
	if (j.error) throw Object.assign(new Error(j.error), { status: r.status, code: j.code, wait: j.wait });
	return j;
}
