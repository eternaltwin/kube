// Réglages des contrôles, gardés dans ce navigateur (page Réglages, reglages.html) : lus par le jeu (game.js) au lancement, puis
// chaque fois qu'ils changent dans un autre onglet (événement « storage »).
//   sens : sensibilité de la vue quand on glisse la souris ou le doigt (1 : comme en 2010, un centième de radian par pixel)
//   invertY : glisser vers le haut fait regarder vers le bas
//   keyTurn : vitesse de rotation avec les flèches (et Q / D)
//   runMax : vitesse maximale en courant avec les Baskets, en fois la marche (0 : celle des Baskets)
export const CONTROLS = {
	sens: { key: 'kube.lookSens', def: 1, min: 0.25, max: 3 },
	keyTurn: { key: 'kube.keyTurn', def: 1, min: 0.5, max: 2.5 },
	runMax: { key: 'kube.runMax', def: 0, min: 0, max: 4 },
	invertY: { key: 'kube.invertY', def: 0 },
};
export function controlPrefs() {
	const out = {};
	for (const [k, c] of Object.entries(CONTROLS)) {
		let v = null;
		try { v = localStorage.getItem(c.key); } catch (e) { }
		const n = v === null ? NaN : +v;
		out[k] = c.min === undefined ? (n === 1 ? 1 : 0) : Number.isFinite(n) ? Math.min(c.max, Math.max(c.min, n)) : c.def;
	}
	return out;
}
// musée (Monde d'origine) : vol, sans plafond, vitesse de marche, gardés d'une visite à l'autre (lus par game.js, museumState ;
// changés par les options du musée sous le jeu ou la page Réglages). La distance de vue du musée : kube.viewdist
export const MUSEUM = { fly: 'kube.museum.fly', noCeiling: 'kube.museum.noCeiling', speed: 'kube.museum.speed' };
export function museumPrefs() {
	const g = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
	const sp = +g(MUSEUM.speed);
	return { fly: g(MUSEUM.fly) === '1', noCeiling: g(MUSEUM.noCeiling) === '1', speed: sp >= 1 && sp <= 10 ? sp : 1 };
}
export function setControl(k, v) {
	try { localStorage.setItem(CONTROLS[k].key, String(v)); } catch (e) { }
}
// ------------------------------------------------------------------ raccourcis sous le jeu
// [id, nom sous le jeu, nom sur la page Réglages] ; kube.bar : ceux choisis, dans l'ordre
export const BAR_KEY = 'kube.bar';
export const BAR_ITEMS = [
	['fs', 'Plein écran', 'Plein écran'],
	['settings', 'Réglages', 'Réglages (cette page)'],
	['light', 'Lumière', 'Lumière'],
	['hd', 'Mode HD', 'Mode HD'],
	['mouse', 'Contrôles modernes', 'Contrôles modernes'],
	['players', 'Joueurs', 'Afficher les autres joueurs'],
	['fov', 'Vue', 'Champ de vision'],
	['names', 'Pseudos', 'Pseudos au-dessus des joueurs'],
	['fps', 'Images par seconde', 'Images par seconde'],
	['sens', 'Souris', 'Sensibilité de la souris'],
	['invert', 'Haut et bas inversés', 'Inverser le haut et le bas'],
	['runmax', 'Course', 'Vitesse max en courant'],
	['photook', 'Confirmer la photo', 'Confirmer la prise de photo'],
	['flashload', 'Chargements à l\'ancienne', 'Chargements à l\'ancienne'],
];
export const BAR_DEF = ['fs', 'settings', 'light', 'hd', 'mouse', 'players', 'fov'];
export function barItems() {
	let v = null;
	try { v = JSON.parse(localStorage.getItem(BAR_KEY)); } catch (e) { }
	if (!Array.isArray(v)) return BAR_DEF.slice();
	return [...new Set(v)].filter(k => BAR_ITEMS.some(([id]) => id === k));
}
// ------------------------------------------------------------------ lumière de la Montre Kwatch
// réglages de la lumière (panneau « Lumière » sous le jeu, page Réglages) : multiplicateurs, 1 = rendu prévu. exp : luminosité,
// sun : soleil, amb : ombres, sat : couleurs ; sky : clarté du ciel et du brouillard, rendu d'origine seulement (sa distance ne
// se règle pas : il cache le monde au loin, le réduire serait de la triche)
export const TUNE0 = Object.freeze({ exp: 1, sun: 1, amb: 1, sat: 1, sky: 1 });   // Montre Kwatch : heure du monde (0 = rendu d'origine)
// lumière de base de chaque mode, revue le 2026-12-11 : ce qui s'affichait avant à ces pourcentages s'affiche maintenant à 100 %
// (Jour : luminosité 80 %, soleil 80 % ; Crépuscule : luminosité 80 %, soleil 50 % ; Nuit, le 2026-12-12 : soleil 50 %). Sert
// aussi à convertir les réglages déjà enregistrés par les joueurs (pages/jouer.js, TUNE_BASE_V), pour qu'ils gardent la même image.
export const TUNE_BASE = Object.freeze({ 1: { exp: 0.8, sun: 0.8 }, 2: { exp: 0.8, sun: 0.5 }, 3: { exp: 1, sun: 0.5 } });
// version de chaque base (pages/jouer.js : un navigateur converti à une version ne l'est plus pour elle)
export const TUNE_BASE_V = Object.freeze({ 1: 2, 2: 2, 3: 3 });
// limites des curseurs (les mêmes dans le panneau « Lumière » sous le jeu, jouer.html, et sur la page Réglages)
export const LIGHT_RANGE = Object.freeze({ exp: [0.5, 1.8], sun: [0, 2], amb: [0.3, 2.5], sat: [0, 2], sky: [0.5, 1.25] });
// réglages de chaque mode (0 rendu d'origine : luminosité, couleurs, ciel et brouillard, 1 Jour, 2 Crépuscule, 3 Nuit, 4 Temps réel), dans
// les limites des curseurs : kube.light
export function loadLight(key = 'kube.light') {
	let all = {};
	try { all = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { }
	const out = {};
	for (const fx of [0, 1, 2, 3, 4]) out[fx] = Object.fromEntries(Object.keys(TUNE0).map(k => {
		const v = +(all[fx] || {})[k], [lo, hi] = LIGHT_RANGE[k];
		return [k, Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : TUNE0[k]];
	}));
	return out;
}
// Lumière de base revue le 2026-12-11 (TUNE_BASE ci-dessus) : une seule fois par navigateur, les réglages enregistrés sont
// convertis pour garder la même image. Un curseur resté à 100 % prend la nouvelle base ; un curseur déplacé est divisé par elle
// (luminosité 90 % en Jour devient 112,5 %, le rendu est identique). Les « anciens réglages » du bouton Par défaut aussi.
// kube.light.base : version déjà faite. 2 : Jour et Crépuscule (2026-12-11) ; 3 : Nuit (2026-12-12), seule convertie pour un
// navigateur déjà en version 2.
export function rebaseLight() {
	try {
		const done = +localStorage.getItem('kube.light.base') || 0;
		if (done >= 3) return;
		for (const key of ['kube.light', 'kube.light.prev']) {
			const all = JSON.parse(localStorage.getItem(key) || 'null');
			if (!all || typeof all !== 'object') continue;
			for (const [fx, base] of Object.entries(TUNE_BASE)) {
				if (TUNE_BASE_V[fx] <= done) continue;
				const t = all[fx];
				if (!t || typeof t !== 'object') continue;
				for (const [k, b] of Object.entries(base)) {
					const v = +t[k];
					if (Number.isFinite(v) && v !== 1) t[k] = Math.round(v / b * 1000) / 1000;
				}
			}
			localStorage.setItem(key, JSON.stringify(all));
		}
		localStorage.setItem('kube.light.base', '3');
	} catch (e) { }
}
// ------------------------------------------------------------------ touches
// actions du clavier : [nom, libellé, touches par défaut (KeyboardEvent.code)] ; les boutons tactiles appuient sur « @action »
export const KEY_ACTIONS = [
	['forward', 'Avancer', ['ArrowUp', 'KeyW', 'KeyZ', 'Numpad8']],
	['back', 'Reculer', ['ArrowDown', 'KeyS', 'Numpad2']],
	['left', 'Tourner à gauche', ['ArrowLeft', 'KeyA', 'KeyQ', 'Numpad4']],
	['right', 'Tourner à droite', ['ArrowRight', 'KeyD', 'Numpad6']],
	['jump', 'Sauter (en vol : monter)', ['Space', 'ControlLeft', 'ControlRight']],
	['down', 'En vol : descendre', ['ShiftLeft', 'ShiftRight', 'KeyC']],
	['slow', 'Marcher sans tomber', ['ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight']],
	['run', 'Courir (Baskets)', ['KeyR', 'CapsLock']],
	['auto', 'Marche auto', ['KeyX']],
	['deselect', 'Reprendre la main', ['Escape', 'Tab']],
	['undo', 'Annuler le dernier kube', ['KeyU']],
	['watch', "Heure du monde (Montre Kwatch)", ['KeyL', 'KeyH']],
	['private', 'Photos sans coordonnées (Kubix 3000)', ['KeyP']],
	['fps', 'Images par seconde', ['KeyF']],
	['chat', 'Ouvrir le chat', ['KeyT']],
	['inventory', 'Inventaire complet', ['KeyI']],
	['map', 'Carte, sans quitter le jeu', ['KeyM', 'Semicolon']],   // Semicolon : la touche M d'un clavier AZERTY
	['fullscreen', 'Plein écran', ['Enter', 'Home']],
];
export const KEYS_KEY = 'kube.keys';
export function keyBindings() {
	let mine = {};
	try { mine = JSON.parse(localStorage.getItem(KEYS_KEY)) || {}; } catch (e) { }
	const out = {};
	for (const [a, , def] of KEY_ACTIONS) {
		const v = mine[a];
		out[a] = Array.isArray(v) ? v.filter(c => typeof c === 'string' && /^[A-Za-z0-9]{1,20}$/.test(c)).slice(0, 6) : def.slice();
	}
	return out;
}
// nom d'une touche selon le clavier du joueur : disposition donnée par le navigateur (Chrome, Edge), sinon caractère déjà tapé
// sur cette touche, sinon AZERTY pour un navigateur en français de France ou de Belgique
const AZERTY = { KeyQ: 'A', KeyW: 'Z', KeyA: 'Q', KeyZ: 'W', Semicolon: 'M', KeyM: ',', Comma: ';', Period: ':', Slash: '!',
	Backquote: '²', Minus: ')', Equal: '=', BracketLeft: '^', BracketRight: '$', Quote: 'ù', Backslash: '*', IntlBackslash: '<' };
const KEY_NAMES = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Espace', ShiftLeft: 'Maj gauche',
	ShiftRight: 'Maj droite', ControlLeft: 'Ctrl gauche', ControlRight: 'Ctrl droite', AltLeft: 'Alt', AltRight: 'Alt Gr',
	CapsLock: 'Verr. Maj', Escape: 'Échap', Tab: 'Tab', Enter: 'Entrée', NumpadEnter: 'Entrée (pavé)', Home: 'Début', End: 'Fin',
	Backspace: 'Retour arrière', Delete: 'Suppr', Insert: 'Inser', PageUp: 'Page préc.', PageDown: 'Page suiv.', MetaLeft: 'Windows',
	ContextMenu: 'Menu', NumLock: 'Verr. Num', NumpadDivide: 'Pavé /', NumpadMultiply: 'Pavé *', NumpadSubtract: 'Pavé -',
	NumpadAdd: 'Pavé +', NumpadDecimal: 'Pavé .' };
const QWERTY = { Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', BracketLeft: '[',
	BracketRight: ']', Backslash: '\\', Backquote: '`', IntlBackslash: '\\' };
const NAMES_KEY = 'kube.keyNames';
let layout = null, learned = null;
export function keyLayout(onReady) {
	if (layout) return Promise.resolve(layout);
	const k = navigator.keyboard;
	if (!k || !k.getLayoutMap) return Promise.resolve(null);
	return k.getLayoutMap().then(m => { layout = m; if (onReady) onReady(); return m; }, () => null);
}
export function learnKey(e) {
	if (!e.code || !e.key || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey || !/^(Key|Minus|Equal|Bracket|Semicolon|Quote|Backquote|Backslash|Comma|Period|Slash|IntlBackslash)/.test(e.code)) return;
	if (!learned) try { learned = JSON.parse(localStorage.getItem(NAMES_KEY)) || {}; } catch (err) { learned = {}; }
	const c = e.key.toUpperCase();
	if (learned[e.code] === c) return;
	learned[e.code] = c;
	try { localStorage.setItem(NAMES_KEY, JSON.stringify(learned)); } catch (err) { }
}
const frenchLayout = () => /^fr(-(FR|BE))?$/i.test(navigator.language || '');
export function keyName(code) {
	if (KEY_NAMES[code]) return KEY_NAMES[code];
	if (/^Numpad\d$/.test(code)) return 'Pavé ' + code.slice(6);
	const m = layout && layout.get(code);
	if (m && m.trim()) return m.toUpperCase();
	if (!learned) try { learned = JSON.parse(localStorage.getItem(NAMES_KEY)) || {}; } catch (err) { learned = {}; }
	if (learned[code]) return learned[code];
	if (frenchLayout() && AZERTY[code]) return AZERTY[code];
	if (/^Key[A-Z]$/.test(code)) return code.slice(3);
	if (/^Digit\d$/.test(code)) return code.slice(5);
	return QWERTY[code] || code;
}
