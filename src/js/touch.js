// Jeu sur téléphone et tablette : le jeu occupe tout l'écran, avec un stick (se déplacer), des boutons (sauter, courir...) et les
// doigts sur la vue (glisser : regarder ; toucher un kube : prendre / poser). Les styles sont dans css/port.css (body.touchplay).
// Sur ordinateur, rien de ce fichier n'est utilisé.

import { loadWallet } from './save.js';
import { siteReady } from './site.js';

// appareil dont l'écran tactile est le moyen principal de pointer (un PC portable à écran tactile garde la version ordinateur)
export const isTouch = () => navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;

// action d'un bouton ou d'un kube de l'inventaire. Le navigateur n'envoie pas de « click » quand un autre doigt est déjà posé (le pouce
// sur le stick) : on réagit au doigt levé, s'il n'a pas glissé (défilement de l'inventaire). « click » reste pour la souris et le clavier.
export function onTap(el, fn) {
	let id = null, x = 0, y = 0;
	el.addEventListener('touchstart', e => { const t = e.changedTouches[0]; id = t.identifier; x = t.clientX; y = t.clientY; }, { passive: true });
	el.addEventListener('touchend', e => {
		const t = [...e.changedTouches].find(t => t.identifier === id);
		if (!t) return;
		id = null;
		if (Math.hypot(t.clientX - x, t.clientY - y) > 12) return;
		e.preventDefault();   // pas de « click » en plus
		fn();
	}, { passive: false });
	el.addEventListener('touchcancel', () => { id = null; });
	el.onclick = fn;
}

// Kube ouvert depuis l'écran d'accueil du téléphone : déjà sans les barres du navigateur
const installed = () => !!navigator.standalone || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;

const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONS = {
	menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
	full: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
	chat: svg('<path d="M4 5h16v11H10l-5 4v-4H4z"/>'),
	photo: svg('<path d="M3 7h5l1.5-2.5h5L16 7h5v12H3z"/><circle cx="12" cy="13" r="3.6"/>'),
	watch: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>'),
	zoom: svg('<path d="M3 15.5 15 8l2.5 4L5 18.5zM15 8l3-2 3.5 5.5-4 .5M9 16.5l-2 5M10 16l3.5 5.5"/>'),
	undo: svg('<path d="M9 5 4 10l5 5M4 10h10a5.5 5.5 0 0 1 0 11h-3"/>'),
	up: svg('<path d="M12 20V5M5 12l7-7 7 7"/>'),
	down: svg('<path d="M12 4v15M5 12l7 7 7-7"/>'),
};

// avant de créer le jeu : #game passe seul à l'écran ; le reste de la page (options, barre du musée) va dans le panneau du menu
export function touchLayout(root) {
	const page = document.getElementById('page');
	const panel = document.createElement('div');
	panel.className = 'tc-panel';
	panel.innerHTML = '<a href="#" class="tc-close">Retour au jeu</a><div class="tc-account"></div><div class="tc-links"></div>';
	// les mêmes liens que les menus du site
	for (const a of document.querySelectorAll('.mxmainmenu a:not(.active), .mxdirectnav a')) panel.querySelector('.tc-links').append(a.cloneNode(true));
	document.body.append(root, panel);
	panel.append(page);
	// la barre du compte (jetons, notifications, messages, pseudo, Admin, Déconnexion), cachée en jeu : déplacée telle quelle dans le
	// panneau, avec ses boutons et ses compteurs. Après siteChrome, qui y ajoute la cloche et l'enveloppe quand le compte est connu.
	siteReady.then(() => { const ul = document.querySelector('ul.mxlogged'); if (ul) panel.querySelector('.tc-account').append(ul); });
	const fs = document.getElementById('fsbtn');
	fs.textContent = 'Plein écran';
	fs.hidden = !document.fullscreenEnabled;   // iPhone : pas de plein écran pour une page (caché, pas retiré : jouer.js s'en sert)
	const open = on => panel.classList.toggle('open', on);
	panel.querySelector('.tc-close').onclick = e => { e.preventDefault(); open(false); };
	return { open };
}

export class TouchControls {
	constructor(game, layout) {
		this.game = game;
		this.x = 0; this.y = 0;          // stick, de -1 à 1 : x vers la droite, y vers l'avant (en diagonale à fond : 1 et 1)
		this.run = false; this.slow = false;
		const el = this.el = document.createElement('div');
		el.className = 'tc';
		const bt = (id, label, inner, cls = '') => `<button type="button" class="tc-b ${cls}" data-b="${id}" aria-label="${label}">${inner}</button>`;
		el.innerHTML = `
			<div class="tc-tools">${bt('menu', 'Menu et options', ICONS.menu)}${document.fullscreenEnabled || !installed() ? bt('full', 'Plein écran', ICONS.full) : ''}${bt('chat', 'Chat', ICONS.chat)}${
				bt('photo', 'Prendre une photo', ICONS.photo)}${bt('watch', 'Changer l\'heure du monde', ICONS.watch)}${bt('zoom', 'Longue-vue', ICONS.zoom)}${bt('undo', 'Annuler le dernier kube', ICONS.undo)}</div>
			<div class="tc-stick"><div class="tc-base"><i></i></div></div>
			<div class="tc-acts">${bt('slow', 'Marcher sans tomber', 'Marcher', 'txt')}${bt('run', 'Courir', 'Courir', 'txt')}${bt('auto', 'Marche auto', 'Auto', 'txt')}${bt('down', 'Descendre', ICONS.down)}${bt('jump', 'Sauter', ICONS.up, 'big')}</div>`;
		game.root.append(el);
		this.b = Object.fromEntries([...el.querySelectorAll('[data-b]')].map(b => [b.dataset.b, b]));
		const tap = (id, fn) => { if (this.b[id]) onTap(this.b[id], fn); };
		tap('menu', () => { this.reset(); layout.open(true); });
		tap('full', () => { if (document.fullscreenEnabled) game.toggleFullScreen(); else this.installHelp(); });
		// focus tout de suite, dans le geste : sinon l'iPhone n'ouvre pas le clavier
		tap('chat', () => { if (game.chat.isOpen) game.chat.close(); else if (game.ready) { this.reset(true); game.chat.open(); game.chat.input.focus(); } });
		tap('photo', () => game.takePhoto());
		tap('watch', () => game.toggled.add('@watch'));
		tap('zoom', () => game.toggled.add('@zoom'));
		tap('undo', () => game.toggled.add('@undo'));
		tap('auto', () => game.toggled.add('@auto'));
		tap('run', () => { this.run = !this.run; this.slow = false; });
		tap('slow', () => { this.slow = !this.slow; this.run = false; });
		// sauter / monter, descendre : comme les touches de ces actions, tant que le doigt reste posé
		const hold = (id, code) => {
			const b = this.b[id], up = () => { game.keys.delete(code); b.classList.remove('on'); };
			b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('on'); game.press(code); });
			for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, up);
		};
		hold('jump', '@jump');
		hold('down', '@down');
		this.bindStick(el.querySelector('.tc-stick'));
		el.addEventListener('contextmenu', e => e.preventDefault());
		window.addEventListener('blur', () => this.reset());
		document.addEventListener('visibilitychange', () => { if (document.hidden) this.reset(); });
	}

	// iPhone : une page ne peut pas cacher les barres du navigateur ; seul un site ajouté à l'écran d'accueil s'ouvre sans elles
	installHelp() {
		if (this.help && this.help.isConnected) return;
		this.reset();
		const guest = loadWallet().guest;
		this.help = this.game.ui.gameWindow(`<p class="kwinTitle">Jouer sans les barres du navigateur</p>
			<p>Touchez <b>Partager</b>, puis <b>Sur l'écran d'accueil</b>. Ouvrez ensuite Kube avec sa nouvelle icône.</p>
			<p>${guest ? "<b>Créez d'abord votre compte</b> (gratuit) : sans lui, vous ne retrouverez pas cette partie." : 'Il faudra vous reconnecter la première fois.'}</p>`, [['Compris', null]]);
	}

	// le stick se centre là où le pouce se pose, dans son coin de l'écran
	bindStick(zone) {
		const base = zone.querySelector('.tc-base'), knob = base.querySelector('i');
		let id = null, cx = 0, cy = 0;
		const R = 46, DEAD = 0.14;   // course du stick (px), jeu au centre
		const move = e => {
			const dx = e.clientX - cx, dy = e.clientY - cy, d = Math.hypot(dx, dy) || 1, r = Math.min(d, R);
			knob.style.transform = `translate(${dx / d * r}px, ${dy / d * r}px)`;
			const f = Math.max(0, Math.min(1, (r / R - DEAD) / (0.85 - DEAD)));
			// les deux directions s'additionnent comme deux touches du clavier : on va plus vite en diagonale (jusqu'à racine de 2)
			const m = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
			this.x = dx / m * f; this.y = -dy / m * f;
		};
		const end = () => { id = null; this.x = this.y = 0; knob.style.transform = base.style.transform = ''; base.classList.remove('on'); };
		this.endStick = end;
		zone.addEventListener('pointerdown', e => {
			e.preventDefault();
			if (id !== null) return;
			id = e.pointerId;
			zone.setPointerCapture(id);
			base.style.transform = '';
			const r = base.getBoundingClientRect(), x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
			cx = e.clientX; cy = e.clientY;
			base.style.transform = `translate(${cx - x0}px, ${cy - y0}px)`;
			base.classList.add('on');
			move(e);
		});
		zone.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
		for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(ev, e => { if (e.pointerId === id) end(); });
	}

	// tout relâcher (menu ouvert, application en arrière-plan) : le joueur ne continue pas à marcher seul ; keepAuto (chat ouvert) :
	// la marche auto continue, comme sur ordinateur
	reset(keepAuto = false) { this.endStick(); this.game.keys.clear(); if (!keepAuto) this.game.autoWalk = false; }

	// boutons visibles selon l'équipement ; appelée à chaque image, n'écrit dans la page que si quelque chose change
	update() {
		const g = this.game, it = g.state.items;
		if (!it.baskets) this.run = false;
		const show = { chat: !!g.chat, photo: !!it.camera, watch: g.hasWatch(), zoom: !!g.spyLvl(), undo: !!g.lastBlock, run: !!it.baskets && !g.flying, slow: !g.flying, down: g.flying };
		const key = JSON.stringify(show) + this.run + this.slow + !!g.autoWalk + !!g.spyOn;
		if (key === this._key) return;
		this._key = key;
		for (const k in show) this.b[k].hidden = !show[k];
		this.b.run.classList.toggle('on', this.run);
		this.b.slow.classList.toggle('on', this.slow);
		this.b.auto.classList.toggle('on', !!g.autoWalk);
		this.b.zoom.classList.toggle('on', !!g.spyOn);
	}
}
