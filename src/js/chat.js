// Chat du jeu (touche T) : un canal général, un de proximité (les joueurs à 50 zones au plus), celui de la zone 32 x 32 où l'on se trouve,
// et ceux de ses groupes (onglet « Groupe », avec le choix du groupe s'il en a plusieurs ; seulement pour leurs membres : le serveur le
// vérifie à chaque message).
// Les messages passent par l'API (anti-spam, modération, historique) puis arrivent à tous par le relais temps réel.
import { net, api } from './net.js';
import { SMILEY_BAR, smileySrc, GAMES, formatPost, REWARDS } from './save.js';
import { esc } from './text.js';
import { ChatCommands } from './chatcmd.js';
import { DEATHS } from './morts.js';

const PROX = 50;   // chat de proximité : 50 zones autour de soi (CHAT_PROX du serveur)

const SHOW_MS = 12000;   // chat fermé : durée d'affichage d'un nouveau message
const SOUND_KEY = 'kube.chatSound', NOTIF_KEY = 'kube.chatNotif';

// petit « pop » quand un autre joueur parle (Web Audio, sans fichier), au plus un toutes les 0,7 s
let actx = null, lastPop = 0;
function pop() {
	const now = performance.now();
	if (now - lastPop < 700) return;
	lastPop = now;
	try {
		actx = actx || new (window.AudioContext || window.webkitAudioContext)();
		if (actx.state === 'suspended') actx.resume();
		const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
		o.type = 'sine';
		o.frequency.setValueAtTime(880, t);
		o.frequency.exponentialRampToValueAtTime(1320, t + 0.06);
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
		g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
		o.connect(g).connect(actx.destination);
		o.start(t); o.stop(t + 0.18);
	} catch (e) { }
}

export class Chat {
	// opts.museum : musée (Monde d'origine), un seul salon « Musée », à part du chat du vrai monde
	constructor(game, opts = {}) {
		this.game = game;
		this.museum = !!opts.museum;
		const help = game.touchMode ? 'Touchez le décor pour fermer' : 'Entrée : envoyer · Échap : fermer';
		this.tab = opts.museum ? 'm' : 'g';
		this.msgs = { g: [], p: [], z: [], m: [] };   // ... et c<id> pour chacun de ses groupes (voir key)
		this.unread = { g: 0, p: 0, z: 0, m: 0 };
		this.zone = null;
		this.grps = [];    // ses groupes ([{ id, tag }]), donnés par le serveur avec l'historique ; aucun : pas d'onglet « Groupe »
		this.gid = 0;      // celui montré dans l'onglet « Groupe »
		this.isOpen = false;
		const el = this.el = document.createElement('div');
		el.className = 'chat';
		el.innerHTML = `<div class="chat-log"></div>
			<div class="chat-bar">
				<div class="chat-tabs"><a href="#" data-ch="g">Général</a><a href="#" data-ch="c" title="Les membres de vos groupes, où qu'ils soient" style="display:none">Groupe</a><a href="#" data-ch="p" title="Les joueurs à ${PROX} zones de vous au plus (pour les expéditions)">Proximité</a><a href="#" data-ch="z" title="Les joueurs de votre zone, et ceux tout près de vous">Zone</a><span class="chat-help">${help}</span><a href="#" class="chat-tog chat-sound"></a><a href="#" class="chat-tog chat-notif"></a></div>
				<div class="chat-groups"></div>
				<div class="chat-picker">
					<div class="chat-picker-row">${SMILEY_BAR.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" alt="">`).join('')}</div>
					<div class="chat-picker-row">${GAMES.map(([c, im, nm]) => `<img src="img/forum/${im}.png" title="${esc(nm)} : ${esc(c)}" data-c="${esc(c)}" alt="">`).join('')}
						<a href="#" data-c="/me " title="Action de votre personnage : « /me danse » s'affiche « * Vous dansez »">/me</a></div>
				</div>
				<div class="chat-input"><a href="#" class="chat-smile" title="Smileys, dés et actions"><img src="img/smile/smile.gif" alt=":)"></a><input type="text" maxlength="200" placeholder="Écrivez un message…" autocomplete="off" enterkeyhint="send"></div>
			</div>`;
		this.log = el.querySelector('.chat-log');
		if (this.museum) {   // un seul onglet : le salon du musée
			const a = el.querySelector('[data-ch="g"]');
			a.dataset.ch = 'm';
			el.querySelector('[data-ch="z"]').style.display = 'none';
			el.querySelector('[data-ch="p"]').style.display = 'none';
		}
		this.input = el.querySelector('input');
		this.hist = [];      // derniers messages et commandes envoyés (↑ ↓ dans un champ vide)
		this.histAt = -1;
		this.sysId = 0;      // messages du jeu (réponses des commandes, erreurs) : -1, -2...
		this.shown = new Set();   // messages dont on a ouvert les spoilers (la liste est redessinée à chaque message)
		this.cmd = net.me && net.me.admin ? new ChatCommands(this) : null;   // commandes « / » des administrateurs
		game.canvas.parentNode.appendChild(el);
		this.log.addEventListener('mousedown', e => { if (e.target.closest('.spoil')) e.preventDefault(); });   // le champ garde la main
		this.log.addEventListener('click', e => {
			const l = e.target.closest('.spoil')?.closest('[data-m]');
			if (l) { this.shown.add(+l.dataset.m); this.render(); }
		});
		// choix d'un smiley, d'un dé ou de /me : inséré à la place du curseur, le champ garde la main
		this.picker = el.querySelector('.chat-picker');
		el.querySelector('.chat-smile').onmousedown = e => e.preventDefault();
		el.querySelector('.chat-smile').onclick = e => { e.preventDefault(); this.picker.classList.toggle('on'); this.input.focus(); };
		this.picker.onmousedown = e => e.preventDefault();
		this.picker.querySelectorAll('[data-c]').forEach(b => b.onclick = e => {
			e.preventDefault();
			const c = b.dataset.c, inp = this.input;
			if (c === '/me ') { if (!inp.value.startsWith('/me ')) inp.value = '/me ' + inp.value; inp.setSelectionRange(inp.value.length, inp.value.length); }
			else {
				const a = inp.selectionStart ?? inp.value.length, z = inp.selectionEnd ?? a;
				const before = inp.value.slice(0, a), ins = (before && !/\s$/.test(before) ? ' ' : '') + c + ' ';
				inp.value = (before + ins + inp.value.slice(z)).slice(0, 200);
				inp.setSelectionRange(a + ins.length, a + ins.length);
			}
			this.picker.classList.remove('on');
			inp.focus();
		});
		// deux réglages, activés par défaut et gardés dans le navigateur :
		// son : un « pop » quand un autre joueur parle ; notifications : chat fermé, les nouveaux messages s'affichent par-dessus le jeu
		// (coupées : plus rien ne s'affiche ni ne sonne tant que le chat est fermé ; on lit tout en l'ouvrant avec T)
		const pref = k => { try { return localStorage.getItem(k) !== '0'; } catch (e) { return true; } };
		// son coupé par défaut : seulement si le joueur l'a activé lui-même (bouton 🔇)
		this.sound = (() => { try { return localStorage.getItem(SOUND_KEY) === '1'; } catch (e) { return false; } })();
		this.notif = pref(NOTIF_KEY);
		const sb = el.querySelector('.chat-sound'), nb = el.querySelector('.chat-notif');
		const show = () => {
			sb.textContent = this.sound ? '🔊' : '🔇';
			sb.title = this.sound ? 'Son des messages : activé (cliquer pour couper)' : 'Son des messages : coupé (cliquer pour activer)';
			sb.classList.toggle('off', !this.sound || !this.notif);
			nb.textContent = this.notif ? '🔔' : '🔕';
			nb.title = this.notif ? 'Messages affichés sur le jeu, chat fermé : activé (cliquer pour couper)' : 'Messages affichés sur le jeu, chat fermé : coupé (cliquer pour activer)';
			nb.classList.toggle('off', !this.notif);
		};
		show();
		const save = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch (err) { } };
		sb.onmousedown = nb.onmousedown = e => e.preventDefault();
		sb.onclick = e => { e.preventDefault(); this.sound = !this.sound; save(SOUND_KEY, this.sound); show(); if (this.sound && this.notif) { lastPop = 0; pop(); } };
		nb.onclick = e => { e.preventDefault(); this.notif = !this.notif; save(NOTIF_KEY, this.notif); show(); };
		// changés sur la page Réglages (autre onglet)
		addEventListener('storage', e => {
			if (e.key === SOUND_KEY) this.sound = e.newValue === '1';
			else if (e.key === NOTIF_KEY) this.notif = e.newValue !== '0';
			else return;
			show();
		});
		el.querySelectorAll('[data-ch]').forEach(a => a.onclick = e => { e.preventDefault(); this.tab = a.dataset.ch; this.unread[this.key()] = 0; this.render(true); this.input.focus(); });
		// plusieurs groupes : celui dont on lit le salon, et où l'on écrit
		const gbar = this.gbar = el.querySelector('.chat-groups');
		gbar.onmousedown = e => e.preventDefault();
		gbar.onclick = e => {
			const a = e.target.closest('[data-gid]');
			if (!a) return;
			e.preventDefault();
			this.gid = +a.dataset.gid; this.unread[this.key()] = 0; this.render(true); this.input.focus();
		};
		this.input.addEventListener('keydown', e => {
			e.stopPropagation();
			if (this.cmd && this.cmd.key(e)) return;
			if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && this.hist.length && (this.input.value === '' || this.histAt >= 0)) {
				e.preventDefault();
				this.histAt = Math.max(-1, Math.min(this.hist.length - 1, this.histAt + (e.key === 'ArrowUp' ? 1 : -1)));
				this.input.value = this.histAt < 0 ? '' : this.hist[this.hist.length - 1 - this.histAt];
				if (this.cmd) this.cmd.update();
				return;
			}
			if (e.key === 'Enter') { e.preventDefault(); this.send(); }
			else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
		});
		// clic dans le jeu : le chat se referme
		game.canvas.addEventListener('mousedown', () => { if (this.isOpen) this.close(); });
		this._fit = () => this.fit();
		window.addEventListener('resize', this._fit);
		document.addEventListener('fullscreenchange', () => {
			setTimeout(this._fit, 50);
			// chat déjà ouvert au passage en plein écran : Échap doit aussi le fermer
			if (this.isOpen && document.fullscreenElement && navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {});
		});
		setInterval(() => { if (!this.isOpen) this.render(); }, 1000);   // effacement des anciens messages
		this.load();
	}

	// le chat suit la vue du jeu (zoom, vue large, plein écran)
	fit() {
		const c = this.game.canvas;
		Object.assign(this.el.style, { left: c.offsetLeft + 'px', top: c.offsetTop + 'px', width: c.clientWidth + 'px', height: c.clientHeight + 'px' });
		// chat fermé (derniers messages par-dessus le jeu) : le texte grandit avec la vue (plein écran, zoom), de 11 px (vue de
		// 300 px de haut) à 20 px ; en plein écran, un peu plus grand (jusqu'à 24 px, environ 20 px sur un écran 1080p) ; chat ouvert : taille normale
		const fs = !!document.fullscreenElement;
		this.log.style.fontSize = this.isOpen || this.game.touchMode ? '' : Math.round(Math.min(fs ? 24 : 20, Math.max(11, c.clientHeight / (fs ? 54 : 60)))) + 'px';
	}

	async load() {
		try {
			const r = await api('chat_history');
			if (this.museum) this.merge('m', r.m || []);
			else {
				this.merge('g', r.g);
				this.setGroups(r.grp ? [{ ...r.grp, m: r.c }, ...(r.grps || [])] : []);
				this.zone ||= r.zone;
				if (this.elsewhere(r.zone)) this.loadSoon();   // le serveur nous croit encore dans la zone d'avant : on redemande
				else {
					this.merge('z', r.z.map(m => ({ ...m, zone: r.zone })));
					if (r.p) this.merge('p', r.p);   // proximité : les 50 zones autour de la nouvelle zone
				}
			}
		} catch (e) { }
		this.render();
	}
	loadSoon() {
		clearTimeout(this._zoneTimer);
		this._zoneTimer = setTimeout(() => this.load(), 2500);   // après la position envoyée au serveur
	}

	// historique du serveur ajouté à la liste d'un salon, sans toucher aux messages déjà là : il est rechargé à chaque changement
	// de zone, et ceux qui viennent d'arriver doivent rester affichés sur le jeu (chat fermé)
	merge(ch, hist) {
		const ids = new Set(hist.map(m => m.id)), first = hist[0]?.id ?? Infinity, last = hist.at(-1)?.id ?? -Infinity;
		// absent de l'historique alors qu'il devrait y être : effacé par la modération entre-temps
		const list = this.msgs[ch].filter(m => m.system || this.elsewhere(m.zone) || m.id < first || m.id > last || ids.has(m.id));
		const have = new Set(list.map(m => m.id)), at = performance.now() - SHOW_MS;   // l'historique ne s'affiche que chat ouvert
		for (const m of hist) if (!have.has(m.id)) {
			const i = list.findIndex(x => x.id > m.id);
			list.splice(i < 0 ? list.length : i, 0, { ...m, ch: ch[0], at });
		}
		this.msgs[ch] = list.slice(-100);
	}

	// ses groupes, relus avec l'historique (m : leurs messages) : le salon d'un groupe quitté s'en va ; plus aucun : l'onglet disparaît
	setGroups(l) {
		for (const k of Object.keys(this.msgs)) if (k[0] === 'c' && !l.some(g => 'c' + g.id === k)) { delete this.msgs[k]; delete this.unread[k]; }
		this.grps = l.map(({ id, tag }) => ({ id, tag }));
		for (const g of l) { this.msgs['c' + g.id] ||= []; this.unread['c' + g.id] ||= 0; this.merge('c' + g.id, g.m || []); }
		if (!l.some(g => g.id === this.gid)) this.gid = l[0]?.id || 0;
		if (!l.length && this.tab === 'c') this.tab = 'g';
	}
	// salon d'un onglet (ses messages, ses non lus) : celui du groupe gid pour l'onglet « Groupe »
	key(ch = this.tab, gid = this.gid) { return ch === 'c' ? 'c' + gid : ch; }

	// zone [zx, zy] autre que celle où l'on est
	elsewhere(z) { return !!(z && this.zone) && (z[0] !== this.zone[0] || z[1] !== this.zone[1]); }

	// appelée par le jeu quand le joueur change de zone : nouveau canal de zone
	setZone(zx, zy) {
		if (this.museum || (this.zone && this.zone[0] === zx && this.zone[1] === zy)) return;
		this.zone = [zx, zy];
		const now = performance.now();
		this.msgs.z = this.msgs.z.filter(m => now - m.at < SHOW_MS);   // ceux qui viennent d'arriver restent le temps d'être lus
		this.unread.z = 0;
		this.loadSoon();
		this.render(this.tab === 'z');
	}

	receive(p) {
		if (this.museum !== (p.ch === 'm')) return;   // le salon du musée et le chat du vrai monde ne se mélangent pas
		const k = this.key(p.ch, p.grp);
		if (!this.msgs[k]) return;   // groupe quitté, ou pas encore connu ici
		const m = { ...p.m, ch: p.ch, at: performance.now() };
		if (p.ch === 'z' && p.zone) m.zone = p.zone;
		if (p.ch === 'c') m.gid = p.grp;
		const list = this.msgs[k];
		if (list.some(x => x.id === m.id)) return;
		list.push(m);
		if (list.length > 100) list.shift();
		if (!this.isOpen || this.key() !== k) this.unread[k]++;
		if (this.sound && this.notif && !(net.me && m.author === net.me.pseudo)) pop();   // un autre joueur parle (ou meurt)
		this.render();
	}

	// mort du joueur (noyade, lave) : le serveur l'annonce à tous dans le chat, avec une phrase tirée au hasard
	async death(reason, announce = true) {
		if (!net.me || net.me.guest || net.kicked) return;
		try {
			const r = await api('chat_death', { reason: reason === 'lava' ? 'lava' : 'water', ch: this.museum ? 'm' : 'g', announce: announce ? 1 : 0, play: net.play });
			if (r && r.m) this.receive({ ch: r.ch, zone: null, m: r.m });
		} catch (e) { }
	}

	remove(id) {
		for (const ch of Object.keys(this.msgs)) this.msgs[ch] = this.msgs[ch].filter(m => m.id !== id);
		this.render();
	}

	// text : début du message déjà écrit (touche / : « / » pour une commande)
	open(text) {
		if (net.kicked) return;
		if (text != null) this.input.value = text;
		this.isOpen = true;
		this.unread[this.key()] = 0;
		this.el.classList.add('open');
		this.render(true);
		setTimeout(() => {
			this.input.focus();
			const n = this.input.value.length;
			this.input.setSelectionRange(n, n);
			if (this.cmd) this.cmd.update();
		}, 0);
		// plein écran : le navigateur quitte le plein écran sur Échap. Tant que le chat est ouvert, on lui demande de nous laisser
		// la touche (Keyboard Lock : Chrome, Edge, Opera) : Échap ferme alors le chat sans sortir du plein écran
		// (un appui long sur Échap quitte toujours le plein écran). Les autres navigateurs gardent leur comportement.
		if (document.fullscreenElement && navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {});
	}

	close() {
		// Échap est rendue au navigateur seulement une fois relâchée (puis un court délai) : rendue pendant l'appui, le navigateur
		// s'en servait encore pour quitter le plein écran
		if (navigator.keyboard && navigator.keyboard.unlock) {
			clearTimeout(this._unlockT);
			const later = () => { clearTimeout(this._unlockT); this._unlockT = setTimeout(() => { if (!this.isOpen) navigator.keyboard.unlock(); }, 400); };
			window.addEventListener('keyup', function up(e) { if (e.code === 'Escape') { window.removeEventListener('keyup', up, true); later(); } }, true);
			this._unlockT = setTimeout(later, 2000);   // fermé autrement qu'avec Échap : pas de relâchement à attendre
		}
		this.isOpen = false;
		this.picker.classList.remove('on');
		if (this.cmd) this.cmd.hide();
		this.el.classList.remove('open');
		this.input.blur();
		this.game.canvas.focus();
		this.render();
	}

	async send() {
		const text = this.input.value.trim();
		if (!text) { this.close(); return; }
		if (this.hist[this.hist.length - 1] !== text) { this.hist.push(text); if (this.hist.length > 30) this.hist.shift(); }
		this.histAt = -1;
		// administrateur : « /commande » (le chat reste ouvert pour la réponse) ; « //texte » envoie « /texte » au chat
		if (this.cmd && text.startsWith('/') && !text.startsWith('//') && !/^\/me\s/.test(text)) {
			this.input.value = '';
			try { await this.cmd.run(text); }
			catch (e) { this.input.value = text; this.system(e.message); }
			this.render();
			return;
		}
		if ((this.tab === 'z' || this.tab === 'p') && !this.zone) return;
		this.input.value = '';
		try {
			const r = await api('chat_send', { ch: this.tab, ...(this.tab === 'c' ? { g: this.gid } : {}), text: this.cmd && text.startsWith('//') ? text.slice(1) : text, play: net.play });
			this.receive({ ch: r.ch, zone: r.zone, grp: r.grp, m: r.m });   // son propre message, sans attendre le relais
			this.unread[this.key(r.ch, r.grp)] = 0;
			this.close();   // retour au jeu : seuls les derniers messages restent affichés quelques secondes
			return;
		} catch (e) {
			this.input.value = text;
			if (this.tab === 'c' && /aucun groupe|plus partie de ce groupe/.test(e.message)) this.load();   // plus dans le groupe : l'onglet s'en va
			this.system(e.message);
		}
		this.render();
	}

	system(text) {
		this.msgs[this.key()].push({ id: --this.sysId, author: '', text, system: true, at: performance.now(), ch: this.tab });
		this.render(true);
	}

	line(m) {
		if (m.system) return `<div class="chat-line system" data-m="${m.id}">${esc(m.text)}</div>`;
		// couleur du pseudo (débloquée par les points de récompenses, voir Ma page) : un code #rrggbb, « gold » (or, avec un halo) ou « rainbow » (arc-en-ciel)
		const col = m.admin ? '' : m.color === 'rainbow' || m.color === 'gold' ? ' ' + m.color : /^#[0-9a-f]{6}$/i.test(m.color || '') ? `" style="color:${m.color}` : '';
		const name = `<b class="${m.admin ? 'admin' : ''}${col}">${esc(m.author)}</b>`;
		// mort : « /mort lava 123 » (écrit par le serveur seulement) -> une phrase de la liste, avec le pseudo
		const d = /^\/mort (water|lava) (\d+)$/.exec(m.text);
		if (d) {
			const list = DEATHS[d[1]];
			return `<div class="chat-line death ${d[1]}" data-m="${m.id}">${d[1] === 'lava' ? '🔥' : '💧'} ${esc(list[+d[2] % list.length]).replaceAll('{p}', name)}</div>`;
		}
		// gros succès : « /succes found:75 » (écrit par le serveur seulement) -> l'icône de la récompense, le pseudo et son nom
		const sc = /^\/succes (\S+)$/.exec(m.text), rw = sc && REWARDS.find(r => r.k === sc[1]);
		if (rw) return `<div class="chat-line succes" data-m="${m.id}"><img src="${rw.icon}" alt="" class="chat-rw">${name} a obtenu le succès <span class="chat-rwname">${esc(rw.label)}</span> !</div>`;
		// tag du groupe : messages écrits seulement, pas les annonces
		const who = `${m.tag ? `<span class="gt">[${esc(m.tag)}]</span> ` : ''}${name}`;
		// zone voisine (le relais ne l'envoie que si l'auteur est tout près) ou zone que l'on vient de quitter : on indique laquelle
		const zoneTag = this.elsewhere(m.zone) ? `<span class="chat-ch">[${m.zone[0]}][${m.zone[1]}]</span> ` : !this.isOpen && m.ch === 'z' ? '<span class="chat-ch">[Zone]</span> ' : !this.isOpen && m.ch === 'p' ? '<span class="chat-ch">[Proximité]</span> ' : !this.isOpen && m.ch === 'c' ? `<span class="chat-ch gch">[Groupe${this.grps.length > 1 ? ' ' + esc(this.grps.find(g => g.id === m.gid)?.tag || '') : ''}]</span> ` : '';
		const text = t => { const h = formatPost(t, true, false); return this.shown.has(m.id) ? h.replaceAll('class="spoil"', 'class="spoil on"') : h; };
		// jeu de rôle : « /me danse » -> « * Pseudo danse »
		const me = /^\/me\s+(.+)$/.exec(m.text);
		if (me) return `<div class="chat-line rp" data-m="${m.id}">${zoneTag}* ${who} ${text(me[1])}</div>`;
		return `<div class="chat-line" data-m="${m.id}">${zoneTag}${who} ${text(m.text)}</div>`;
	}

	// toEnd : aller au dernier message (chat qu'on ouvre, autre onglet, réponse du jeu). Sinon, chat ouvert, on ne suit les nouveaux
	// messages que si on était déjà en bas : plus haut, les lignes qu'on lit ne bougent pas
	render(toEnd = false) {
		const log = this.log, y0 = log.getBoundingClientRect().top;
		const follow = toEnd || !this.isOpen || log.scrollHeight - log.scrollTop - log.clientHeight < 8;
		const seen = follow ? [] : [...log.children].map(l => [l.dataset.m, l.getBoundingClientRect()]).filter(([, r]) => r.bottom > y0);
		this.fit();
		const tabs = this.el.querySelectorAll('[data-ch]'), tab = ch => this.el.querySelector(`[data-ch="${ch}"]`);
		tab(this.museum ? 'm' : 'g').textContent = this.museum ? 'Musée' : 'Général';
		tab('p').textContent = 'Proximité';
		if (!this.museum) tab('z').textContent = this.zone ? `Zone [${this.zone[0]}][${this.zone[1]}]` : 'Zone';
		const gtab = tab('c');   // seulement pour les membres d'un groupe (jamais au musée)
		gtab.style.display = this.grps.length && !this.museum ? '' : 'none';
		gtab.textContent = 'Groupe';
		const count = n => n ? ` <span class="chat-unread">${n}</span>` : '';
		this.gbar.classList.toggle('on', this.tab === 'c' && this.grps.length > 1);
		this.gbar.innerHTML = this.grps.map(g => `<a href="#" data-gid="${g.id}"${g.id === this.gid ? ' class="on"' : ''}>${esc(g.tag)}${g.id === this.gid ? '' : count(this.unread['c' + g.id])}</a>`).join('');
		tabs.forEach(a => {
			a.classList.toggle('on', a.dataset.ch === this.tab);
			const n = a.dataset.ch === 'c' ? this.grps.reduce((s, g) => s + this.unread['c' + g.id], 0) : this.unread[a.dataset.ch];
			if (n && a.dataset.ch !== this.tab) a.insertAdjacentHTML('beforeend', count(n));
		});
		if (this.isOpen) {
			this.log.innerHTML = this.msgs[this.key()].slice(-50).map(m => this.line(m)).join('') ||
				`<div class="chat-line system">${this.tab === 'g' ? 'Aucun message. Dites bonjour à tout le monde !' : this.tab === 'm' ? 'Aucun message. Dites bonjour aux visiteurs du musée !' : this.tab === 'p' ? `Aucun message à moins de ${PROX} zones.` : this.tab === 'c' ? 'Aucun message. Seuls les membres de votre groupe lisent ce salon.' : 'Aucun message dans cette zone.'}</div>`;
		} else {
			const now = performance.now();
			const recent = !this.notif ? [] : Object.values(this.msgs).flat().filter(m => now - m.at < SHOW_MS).sort((a, b) => a.at - b.at).slice(-6);
			this.log.innerHTML = recent.map(m => this.line(m).replace('class="chat-line', `style="opacity:${Math.min(1, (SHOW_MS - (now - m.at)) / 2000).toFixed(2)}" class="chat-line`)).join('');
		}
		for (const [id, r] of seen) {   // première ligne encore là : remise à la même hauteur
			const l = log.querySelector(`[data-m="${id}"]`);
			if (l) { log.scrollTop += l.getBoundingClientRect().top - r.top; return; }
		}
		log.scrollTop = log.scrollHeight;
	}
}
