// Connexion temps réel au serveur (WebSocket, server/realtime.mjs, adresse ../ws à côté du site) :
// positions des joueurs proches ~10 fois par seconde, kubes posés / pris et chat dès qu'ils sont validés par l'API.
// Si le relais ne répond pas, le jeu continue avec le polling de l'API (toutes les 2 s).
import { net, api } from './net.js';

const WS_URL = (() => {
	const u = new URL('ws', document.baseURI);   // à côté des pages
	u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
	return u.href;
})();

export class Realtime {
	// handlers : { players(list, gone), edits(list), chat(msg), chatdel(id), kick() }
	// opts.renew : action de l'API qui redonne un jeton (rt_token pour la partie, rt_museum pour le musée)
	constructor(token, handlers, opts = {}) {
		this.renew = opts.renew || 'rt_token';
		this.token = token;
		this.h = handlers;
		this.ws = null;
		this.ready = false;
		this.retry = 0;
		this.closed = false;
		this.last = null;
		this.lastSent = 0;
		if (token) this.connect();
	}

	connect() {
		if (this.closed || net.kicked) return;
		let ws;
		try { ws = new WebSocket(WS_URL); } catch (e) { this.later(); return; }
		this.ws = ws;
		ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', token: this.token }));
		ws.onmessage = e => {
			let m;
			try { m = JSON.parse(e.data); } catch (err) { return; }
			switch (m.t) {
				case 'welcome': this.ready = true; this.retry = 0; this.last = null; break;
				case 'ps': this.h.players(m.l || [], m.gone || []); break;
				case 'e': this.h.edits(m.l || []); break;
				case 'chat': this.h.chat(m); break;
				case 'chatdel': this.h.chatdel(m.id); break;
				case 'act': if (this.h.act) this.h.act(m.id); break;
				case 'kick': this.closed = true; this.h.kick(m.why); break;
				case 'fix': if (this.h.fix) this.h.fix([+m.x, +m.y, +m.z]); break;   // trop rapide : retour à la dernière position acceptée
				case 'inv': if (this.h.inv) this.h.inv(m.inv || {}, m.locked || {}); break;   // achat ou mise en vente au Marché
				case 'denied': this.token = null; break;   // jeton périmé : on en redemande un
			}
		};
		ws.onclose = () => { this.ready = false; this.ws = null; this.later(); };
		ws.onerror = () => { };
	}

	// reconnexion de plus en plus espacée (2, 4, 8... 30 s), avec un jeton neuf si besoin
	later() {
		if (this.closed || net.kicked) return;
		const wait = Math.min(30000, 2000 * 2 ** this.retry++);
		setTimeout(async () => {
			if (!this.token) {
				try { this.token = (await api(this.renew, { play: net.play })).rt; } catch (e) { }
				if (!this.token) { this.later(); return; }
			}
			this.connect();
		}, wait);
	}

	// position du joueur : jusqu'à 12 fois par seconde quand il bouge, une fois par seconde à l'arrêt
	// p : regard haut / bas (angleZ), s : 1 si le joueur se baisse (marche lente)
	sendPos(x, y, z, a, p = 0, s = 0, b = 0) {
		if (!this.ready) return;
		const now = performance.now(), l = this.last;
		const moved = !l || Math.abs(l[0] - x) > 0.01 || Math.abs(l[1] - y) > 0.01 || Math.abs(l[2] - z) > 0.01 || Math.abs(l[3] - a) > 0.01
			|| Math.abs(l[4] - p) > 0.02 || l[5] !== s || l[6] !== b;
		if (l && l[5] !== s) this.lastSent = 0;   // changement d'état (caché, sneak…) : envoyé tout de suite
		if (now - this.lastSent < (moved ? 80 : 1000)) return;
		this.lastSent = now;
		this.last = [x, y, z, a, p, s, b];
		this.ws.send(JSON.stringify({ t: 'pos', x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3), a: +a.toFixed(3), p: +p.toFixed(3), s, b }));   // b : kube en main
	}

	// geste (pose / prise de kube) : les joueurs proches voient le bras frapper
	act() {
		const now = performance.now();
		if (!this.ready || now - (this.lastAct || 0) < 120) return;
		this.lastAct = now;
		this.ws.send('{"t":"act"}');
	}

	close() { this.closed = true; if (this.ws) this.ws.close(); }
}
