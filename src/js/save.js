// Sauvegarde du joueur — partagée entre le jeu, la boutique, la carte et "Ma page".
// En ligne, le navigateur n'en garde qu'une copie : chaque sauvegarde est envoyée au serveur (action save de l'API),
// qui renvoie les objets, les jetons, les zones louées de tous les joueurs et les actions de l'administration.
// Règles d'après Twinpedia (twin.tithom.fr/muxxu/kube) : énergie remise à zéro à minuit, boutique en jetons Muxxu.
import { net, api } from './net.js';
import { esc } from './text.js';
const KEY = 'kube.player';
const WALLET = 'muxxu.wallet';

export const POWER = 10000;               // GameConst.POWER
export const BLOCK_POWER = POWER / 125;   // 125 kubes pris/posés par jour
export const ZONE = 32;                   // une zone = 32 x 32 kubes (GameConst.ZONEBITS = 5)

// le jour du jeu change à minuit heure de Paris, pour tout le monde (comme le serveur) : [année, mois, jour]
// (le format est créé une seule fois : le construire coûte cher, et le jeu demande la date à chaque image)
// (et la réponse est gardée une seconde : formatToParts à chaque image prenait 2 % du temps du processeur ; minuit est vu
// au plus une seconde plus tard)
let parisFmt = null, parisAt = -Infinity, parisLast = null;
function parisParts() {
	const now = Date.now();
	if (parisLast && now - parisAt >= 0 && now - parisAt < 1000) return parisLast.slice();
	const d = new Date(now);
	let r;
	try {
		parisFmt = parisFmt || new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', year: 'numeric', month: 'numeric', day: 'numeric' });
		const p = parisFmt.formatToParts(d);
		const v = t => +p.find(x => x.type === t).value;
		r = [v('year'), v('month'), v('day')];
	} catch (e) { r = [d.getFullYear(), d.getMonth() + 1, d.getDate()]; }   // navigateur sans fuseaux horaires : heure de l'appareil
	parisAt = now; parisLast = r;
	return r.slice();
}
export function today() { return parisParts().join('-'); }
// même jour, au format du serveur (AAAA-MM-JJ)
export function parisDay() { const [y, m, d] = parisParts(); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }

// Dématérialisateur Tri-Chromé : 3 fois gratuites par jour, puis 5 et 10 jetons, puis plus rien. En ligne : compté par le
// serveur (action dtc, mêmes règles : DTC_FREE / DTC_PAID de server/game/constants.mjs) ; hors ligne : dans la sauvegarde (dtcDay, dtcN).
export const DTC_FREE = 3, DTC_PAID = [5, 10];
export function dtcLocal(s) {
	const used = s.dtcDay === today() ? (s.dtcN ?? 1) : 0;   // ancienne sauvegarde : dtcDay seul = une utilisation
	return { used, free: DTC_FREE, max: DTC_FREE + DTC_PAID.length, price: used < DTC_FREE ? 0 : (DTC_PAID[used - DTC_FREE] ?? null) };
}

export function defaultState() {
	return {
		version: 2,
		universe: 0,
		px: null, py: null, pz: null, angle: 0,
		day: null,                 // jour de la dernière partie (remise à zéro à minuit)
		inv: {},
		power: POWER,
		items: { bag: 0, camera: 0 },
		messages: {},
		tuto: 0,
		infinite: false,
		infiniteAir: false,        // option du portage : oxygène illimité
		fly: false,                // option du portage : vol (double appui sur Espace)
		noCeiling: false,          // option du portage : voler au-dessus du plafond du monde
		walkSpeed: 1,              // option du portage : multiplicateur de la vitesse de marche
		found: [],                 // kubes découverts (collection)
		discovered: [],            // zones découvertes "x,y"
		dolmenZones: [],           // zones révélées par les dolmens (5x5)
		rentals: {},               // zones louées "x,y" -> { until, name, desc }
		stats: { taken: 0, placed: 0, chests: 0, distance: 0, drowned: 0, burned: 0, teleports: 0, photos: 0, megakubes: 0, waters: 0, rentDays: 0,
			farthest: 0, playTime: 0 },   // record d'éloignement (max |x|, |y| en kubes ; Ma page l'affiche en zones), temps de jeu (s)
		created: Date.now(),
	};
}

// journée commencée : zone de départ choisie aujourd'hui, sans Dématérialisateur en cours ; sinon, « Jouer » passe par le choix de la zone
export const dayStarted = s => !(s.px === null && !s.spawn || s.day !== today() || (s.dtcFrom && !s.spawn));
export function loadState() {
	try {
		const s = JSON.parse(localStorage.getItem(KEY));
		if (s && (s.version === 1 || s.version === 2)) {
			const d = defaultState();
			for (const k in d) if (s[k] === undefined) s[k] = d[k];
			for (const k in d.stats) if (s.stats[k] === undefined) s.stats[k] = 0;
			if (s.version === 1) { s.items = { bag: 0, camera: 0 }; s.version = 2; }
			// palmes et baskets sont devenues des objets à niveaux
			for (const k of ['fins', 'baskets']) if (s.items[k] === true) s.items[k] = 1;
			return s;
		}
	} catch (e) { }
	return defaultState();
}

export function saveState(s) {
	try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { }
	if (net.logged && accepted()) { markDirty(true); schedulePush(); }
}
// le serveur ne prend une sauvegarde que de la partie ouverte (son jeton), ou d'un admin : ailleurs, rien à envoyer
const accepted = () => !!net.play || !!loadWallet().admin;
// copie locale plus récente que le serveur (envoi en attente au moment où l'on a quitté la page) : le jeton de sa partie, ou '1'
const DIRTY = 'kube.dirty';
function markDirty(on) { try { if (on) localStorage.setItem(DIRTY, net.play || '1'); else localStorage.removeItem(DIRTY); } catch (e) { } }
export function isDirty() { try { return localStorage.getItem(DIRTY) !== null; } catch (e) { return false; } }
// au chargement d'une page : renvoie d'abord la copie locale si elle n'a pas atteint le serveur
export async function flushDirty() {
	if (!isDirty()) return;
	const s = loadState(), play = localStorage.getItem(DIRTY);
	delete s.items; delete s.rentals;
	// refusée si c'est la sauvegarde d'un autre compte, ou si une autre partie a été ouverte depuis (cette page, elle, n'est pas arrêtée)
	try { await api('save', { state: s, owner: loadWallet().id, ...(play !== '1' ? { play } : {}) }); } catch (e) { net.kicked = false; }
	markDirty(false);
}

// ------------------------------------------------------------------ synchronisation avec le serveur
let pushTimer = null, lastSent = '', lastSentAt = 0;
const syncListeners = [];
// le jeu s'abonne pour recevoir objets, zones louées et actions d'admin sans recharger la page
export function onServerSync(fn) { syncListeners.push(fn); }
function schedulePush() { if (!pushTimer) pushTimer = setTimeout(() => pushState(), 1000); }
export let pushError = '';   // message du dernier envoi refusé par le serveur
export async function pushState({ keepalive = false, menu = false } = {}) {
	clearTimeout(pushTimer); pushTimer = null;
	if (!net.logged || net.kicked || !(menu || accepted())) return true;
	const s = loadState();
	const send = { ...s };
	delete send.items; delete send.rentals;
	// rien n'a changé (joueur immobile) : pas d'envoi, sauf une fois toutes les 30 s (actions de l'admin, récompenses, jetons)
	const body = JSON.stringify(send);
	if (!keepalive && body === lastSent && Date.now() - lastSentAt < 30000) { markDirty(false); return true; }
	lastSent = body; lastSentAt = Date.now();
	try { const r = await api('save', { state: send, play: net.play, owner: loadWallet().id, ...(menu ? { menu: 1 } : {}) }, { keepalive }); if (!pushTimer) markDirty(false); applySync(r); return true; }
	catch (e) { lastSent = ''; pushError = e && e.message || ''; return false; }   // échec : on renverra
}
// droit k (put, take, sleep, manage) du joueur w (portefeuille) dans la zone louée r d'un autre, comme le serveur
// (game/zones.mjs, rentalRight) : sa ligne à lui d'abord ; sinon ses groupes (r.grp), « Mes amis » (r.friend : ses droits d'ami
// Eternaltwin du locataire) — tous deux calculés par le serveur — et « Tout le monde » (poser et prendre seulement)
export const FRIENDS = '@amis';
export function zoneRight(r, w, k) {
	const me = (w.pseudo || '').toLowerCase(), list = r.rights || [];
	const g = list.find(x => x && x.name !== '*' && x.name !== FRIENDS && (x.name || '').toLowerCase() === me);
	if (g) return !!g[k];
	if (r.grp && r.grp[k]) return true;   // « Gérer » aussi : il se donne à un groupe
	if (k !== 'manage' && r.friend && r.friend[k]) return true;
	return (k === 'put' || k === 'take') && list.some(x => x && x.name === '*' && x[k]);
}
export function rentalsMap(list) {
	const m = {};
	for (const r of list || []) m[r.zx + ',' + r.zy] = r;
	return m;
}
// réponse du serveur : met à jour la copie locale (sans renvoyer) et prévient le jeu
export function applySync(r) {
	if (!r) return;
	const s = loadState();
	if (r.items) s.items = r.items;
	if (r.found) s.found = r.found;
	if (r.discovered) s.discovered = r.discovered;
	if (r.rentals) s.rentals = rentalsMap(r.rentals);
	if (r.pins) s.pins = r.pins;   // repères de la Boussole niveau 2 (page Carte)
	try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { }
	if (r.tokens !== undefined || r.admin !== undefined) {
		const w = loadWallet();
		if (r.tokens !== undefined) w.tokens = r.tokens;
		if (r.admin !== undefined) w.admin = r.admin;
		saveWallet(w);
	}
	for (const fn of syncListeners) fn(r);
}

// collection : le Coffre (73) et le Dolmen (56) ne se ramassent jamais (ils s'activent), elle compte donc 76 kubes (Super Ressort compris)
export const NOT_COLLECTABLE = [56, 73];
export const COLLECTION = 76;
export const collected = found => found.filter(k => !NOT_COLLECTABLE.includes(k));

// nouvelle journée : énergie pleine, et la machine de télétransportation attend un choix de zone
export function newDay(s) {
	const t = today();
	if (s.day === t) return false;
	s.day = t;
	s.power = POWER;
	// Bétonneuse Boch : 3 kubes béton par jour
	if (s.items.beton) {
		const b = 1, n = BETON_DAILY[s.items.beton === true ? 1 : s.items.beton] || 3;   // B.BFixed
		if ((s.inv[b] || 0) < n) s.inv[b] = n;
	}
	return true;
}

// ------------------------------------------------------------------ portefeuille Muxxu (hors du jeu)
export function loadWallet() {
	try {
		const w = JSON.parse(localStorage.getItem(WALLET));
		if (w) return w;
	} catch (e) { }
	return { tokens: 0, pseudo: 'Kubiste', bonusDay: null, history: [] };
}
export function saveWallet(w) {
	try { localStorage.setItem(WALLET, JSON.stringify(w)); } catch (e) { }
	showTokens(w.tokens);
}
// achat d'Eau Minérale Vital, en solo : une seule ligne par jour dans l'historique, « libellé (×N) », mise à jour tant qu'elle est
// parmi les 10 dernières (comme addTokensDaily du serveur, server/game/players.mjs)
export const WATER_LABEL = 'Kube : Eau Minérale Vital';
export function historyDaily(w, n, label) {
	const day = new Date().toDateString();
	const h = w.history.slice(0, 10).find(h => new Date(h.date).toDateString() === day && (h.label === label || h.label.startsWith(label + ' (×')));
	if (!h) { w.history.unshift({ date: Date.now(), n, label }); return; }
	h.n += n;
	h.label = `${label} (×${(+(/\(×(\d+)\)$/.exec(h.label) || [])[1] || 1) + 1})`;
}
// jetons de la barre du haut (site.js) et du plein écran du jeu (jouer.js) : remis à jour à chaque changement du portefeuille
// (récompense, Dolmen, achat...), sans attendre le prochain chargement de page
function showTokens(n) {
	if (typeof document === 'undefined' || n === undefined) return;
	const a = document.querySelector('.mxlogged li.token a');
	if (a && a.firstChild && a.firstChild.nodeType === 3) a.firstChild.nodeValue = n + ' ';
	const fs = document.querySelector('.fstokens b');
	if (fs) fs.textContent = n;
}
// et depuis un autre onglet (une boutique ouverte à côté du jeu)
if (typeof window !== 'undefined') window.addEventListener('storage', e => {
	if (e.key === WALLET && e.newValue) try { showTokens(JSON.parse(e.newValue).tokens); } catch (x) { }
});

export function resetAll() {
	try {
		const keys = [];
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i);
			if (k && (k.startsWith('kube.') || k.startsWith('muxxu.'))) keys.push(k);
		}
		keys.forEach(k => localStorage.removeItem(k));
		indexedDB.deleteDatabase('kube.photos');
	} catch (e) { }
}

// repères de la Boussole niveau 2 : une couleur chacun (p.c), la même sur la Carte et sur la mini-carte du jeu
export const PIN_COLORS = [['#e0281f', 'rouge'], ['#2fc94a', 'vert'], ['#a64bf4', 'violet'], ['#1e7bff', 'bleu'], ['#ff8a1e', 'orange'],
	['#ff4fd8', 'rose'], ['#19d3e6', 'turquoise'], ['#2a2a2a', 'noir']];   // autant que PINS_COLORS (server/game/players.mjs)
// Boussole : niveau 2 = positions passées sur la Carte (avant minuit, avant le DTC, dernière mort) ; niveau 3 = 3 repères ;
// niveau 4 = balise GPS (amis réciproques sur la Carte et la mini-carte, server/game/players.mjs gpsList)
export const compassLvl = items => items.compass === true ? 1 : +items.compass || 0;
export const pinsAllowed = items => [0, 0, 0, 3, 3][Math.min(4, compassLvl(items))] || 0;
export const gpsOk = items => compassLvl(items) >= 4;
export const pinColor = p => PIN_COLORS[p.c] || PIN_COLORS[0];
// première couleur libre pour un nouveau repère
export const pinFreeColor = l => PIN_COLORS.findIndex((_, i) => !l.some(p => p.c === i));

// ------------------------------------------------------------------ boutique (prix d'origine, Twinpedia)
export const SHOP = [
	{ id: 'water', name: 'Eau Minérale Vital', img: 'img/water.png', price: 15, use: 'Infini',
		desc: 'L\'eau minérale Vital vous permettra de regagner 100% de votre énergie et de continuer à explorer le Monde de Kube pendant de longues heures...' },
	{ id: 'dtc', name: 'Dématérialisateur Tri-Chromé', img: 'img/dtc.png', price: 0, use: '3 fois / jour',
		desc: 'Bloqué dans un endroit ? Grâce à un petit coup de D.T.C, vous pourrez choisir une nouvelle Zone de départ <i>(3 fois par jour gratuitement, puis encore 2 fois pour 5 et 10 jetons)</i>.' },
	{ id: 'compass', name: 'Boussole Club\'Mer', img: 'img/dir.png', price: 50, use: 'Permanent',
		desc: 'Perdu dans l\'immensité du Monde de Kube ? Cette Boussole vous permettra à tout moment de voir l\'indication du Sud sur votre mini-carte !' },
	// niveau 2 : positions passées sur la Carte ; niveau 3 : 3 repères, montrés par des flèches de couleur sur la mini-carte ;
	// niveau 4 : balise GPS (amis)
	{ id: 'compass', level: 2, name: 'Boussole Club\'Mer', img: 'img/dir.png', price: 150, use: 'Permanent', isNew: true,
		desc: 'Nouveau ! Votre Carte se souvient pour vous. Retrouvez l\'endroit où vous étiez avant minuit, avant votre dernier Dématérialisateur, et celui de votre dernière noyade.' },
	{ id: 'compass', level: 3, name: 'Boussole Club\'Mer', img: 'img/dir.png', price: 300, use: 'Permanent', isNew: true,
		desc: 'Posez jusqu\'à trois repères sur votre Carte, de la couleur de votre choix. Dans le jeu, une flèche de leur couleur vous montre où ils se trouvent, au bord de votre mini-carte.' },
	{ id: 'compass', level: 4, name: 'Boussole Club\'Mer', img: 'img/dir.png', price: 500, use: 'Permanent', isNew: true,
		desc: 'Nouveau ! Balise GPS : retrouvez vos amis et compagnons d\'expédition sur la Carte et la mini-carte (ajoutez-vous l\'un l\'autre sur la page Carte).' },
	{ id: 'bag', level: 1, name: 'Sac à dos Bekatlon', img: 'img/bag.png', price: 100, use: 'Permanent',
		desc: 'Augmenter la taille de votre Sac-à-dos Bekatlon vous permettra de transporter jusqu\'à 20 exemplaires de chaque kube.' },
	{ id: 'bag', level: 2, name: 'Sac à dos Bekatlon', img: 'img/bag.png', price: 500, use: 'Permanent',
		desc: 'Transportez jusqu\'à 30 exemplaires de chaque kube.' },
	{ id: 'bag', level: 3, name: 'Sac à dos Bekatlon', img: 'img/bag.png', price: 1000, use: 'Permanent',
		desc: 'Transportez jusqu\'à 50 exemplaires de chaque kube.' },
	{ id: 'bag', level: 4, name: 'Sac à dos Bekatlon', img: 'img/bag.png', price: 3000, use: 'Permanent',
		desc: 'Transportez jusqu\'à 100 exemplaires de chaque kube.' },
	{ id: 'bag', level: 5, name: 'Sac à dos Bekatlon', img: 'img/bag.png', price: 8000, use: 'Permanent',
		desc: 'Transportez jusqu\'à 150 exemplaires de chaque kube.' },
	{ id: 'bag', level: 6, name: 'Sac à dos Bekatlon', img: 'img/bag.png', price: 20000, use: 'Permanent',
		desc: 'Transportez jusqu\'à 200 exemplaires de chaque kube.' },
	{ id: 'swimsuit', name: 'Maillot de Bain Bekatlon', img: 'img/swims.png', price: 200, use: 'Permanent',
		desc: 'Issu des dernières technologies, ce maillot fabriqué en fibres de lama tressées vous permettra de battre des records en nageant deux fois plus loin.' },
	{ id: 'fins', level: 1, name: 'Palmes Kubéa', img: 'img/palmes.png', price: 150, use: 'Permanent', isNew: true,
		desc: 'Nouveau ! Des palmes de compétition pour nager deux fois plus vite. Attention, elles ne vous donnent pas une goutte de souffle en plus !' },
	{ id: 'fins', level: 2, name: 'Palmes Kubéa Pro', img: 'img/palmes2.png', price: 450, use: 'Permanent', isNew: true,
		desc: 'Le modèle des champions, en rouge. Vous nagez trois fois plus vite ! Toujours pas une goutte de souffle en plus, hélas.' },
	{ id: 'fins', level: 3, name: 'Palmes Kubéa Or', img: 'img/palmes3.png', price: 1200, use: 'Permanent', isNew: true,
		desc: 'Les palmes des légendes de la plongée, plaquées or. Vous nagez quatre fois plus vite ! Mais toujours pas une goutte de souffle en plus.' },
	{ id: 'lava', name: 'Protection Kraft', img: 'img/lavap.png', price: 300, use: 'Permanent',
		desc: 'Cet équipement vous permet de ramasser et de vous déplacer sur des kubes de Lave. Si vous n\'étiez pas au courant, la Lave a tendance à brûler !' },
	{ id: 'camera', level: 1, name: 'Appareil Photo Kojak', img: 'img/photo1.png', price: 130, use: 'Permanent',
		desc: 'Prenez des photos souvenir avec votre appareil photo de façon à pouvoir un jour les montrer à vos petits enfants en leur disant : j\'y étais !' },
	{ id: 'camera', level: 2, name: 'Appareil Photo Kubix 480', img: 'img/photo2.png', price: 200, use: 'Permanent',
		desc: 'Résolution de l\'image : 800 × 600.' },
	{ id: 'camera', level: 3, name: 'Appareil Photo Kubix 3000', img: 'img/photo3.png', price: 400, use: 'Permanent',
		desc: 'Photos en haute définition, nettes jusqu\'au moindre kube ! Option supplémentaire : cacher les coordonnées (touche P). Résolution de l\'image : 1024 × 768.' },
	{ id: 'baskets', level: 1, name: 'Baskets Konverse', img: 'img/baskets.png', price: 250, use: 'Permanent', isNew: true,
		desc: 'Nouveau ! Courez presque deux fois plus vite. Pour courir, maintenez R (ou Verr. Maj), ou appuyez deux fois rapidement sur la touche pour avancer.' },
	{ id: 'baskets', level: 2, name: 'Baskets Kuma Turbo', img: 'img/baskets2.png?v=2', price: 700, use: 'Permanent', isNew: true,
		desc: 'Des semelles à réaction ! Quand vous courez, vous accélérez petit à petit jusqu\'à trois fois la vitesse de marche.' },
	{ id: 'baskets', level: 3, name: 'Baskets Kuma Éclair', img: 'img/baskets3.png', price: 2000, use: 'Permanent', isNew: true,
		desc: 'Toile noire et lacets dorés ! Quand vous courez, vous accélérez comme avec les Kuma Turbo, mais jusqu\'à quatre fois la vitesse de marche !' },
	{ id: 'beton', level: 1, name: 'Bétonneuse Boch', img: 'img/beton.png', price: 200, use: 'Permanent',
		desc: 'Chaque jour, le nombre de kubes béton est ramené à 3 si inférieur. Les kubes béton ne peuvent être ramassés que si la zone est louée : idéal pour les ponts inter-îles !' },
	{ id: 'beton', level: 2, name: 'Bétonneuse Boch Pro', img: 'img/beton.png', price: 600, use: 'Permanent', isNew: true,
		desc: 'Une cuve deux fois plus grande. Chaque jour, le nombre de kubes béton est ramené à 6 si inférieur. De quoi lancer des ponts bien plus longs !' },
	{ id: 'beton', level: 3, name: 'Bétonneuse Boch Titan', img: 'img/beton.png', price: 1500, use: 'Permanent', isNew: true,
		desc: 'Le modèle des grands chantiers. Chaque jour, le nombre de kubes béton est ramené à 10 si inférieur. Les îles lointaines n\'ont qu\'à bien se tenir.' },
	{ id: 'beton', level: 4, name: 'Bétonneuse Boch Mégakuve', img: 'img/beton.png', price: 4000, use: 'Permanent', isNew: true,
		desc: 'Une toupie XXL. Chaque jour, le nombre de kubes béton est ramené à 15 si inférieur. Les archipels se relient en un rien de temps.' },
	{ id: 'beton', level: 5, name: 'Bétonneuse Boch Kolosse', img: 'img/beton.png', price: 10000, use: 'Permanent', isNew: true,
		desc: 'La reine des chantiers. Chaque jour, le nombre de kubes béton est ramené à 25 si inférieur. Plus aucun océan ne vous arrête !' },
	{ id: 'kwatch', name: 'Montre Kwatch', img: 'img/kwatch.png', price: 400, use: 'Permanent', isNew: true,
		desc: 'Nouveau ! Des shaders qui embellissent le jeu, avec de vraies ombres, une eau qui scintille, des feuillages au vent et une lave lumineuse. Jour, crépuscule ou nuit avec la touche L.' },
	{ id: 'gloves', level: 1, name: 'Gants de terrassier', img: 'img/gloves.png?v=2', price: 800, use: 'Permanent', isNew: true,
		desc: 'Des gants en cuir épais qui ménagent vos forces. Vous pouvez prendre et poser 150 kubes par jour au lieu de 125.' },
	{ id: 'gloves', level: 2, name: 'Gants de terrassier renforcés', img: 'img/gloves2.png?v=2', price: 4000, use: 'Permanent', isNew: true,
		desc: 'Doublés de kevlar et cousus main par les meilleurs artisans de Kube. Vous prenez et posez 175 kubes par jour.' },
	{ id: 'gloves', level: 3, name: 'Gants de terrassier légendaires', img: 'img/gloves3.png?v=2', price: 10000, use: 'Permanent', isNew: true,
		desc: 'On raconte qu\'ils ont bâti les premières îles du monde. Avec eux, vous prenez et posez 200 kubes par jour.' },
	// Garde-robe (js/look.js, garderobe.html) : vignette dessinée par la Boutique (wardrobe : [champ, numéro] ; dye : Teinturier)
	{ id: 'dye', name: 'Teinturier Kubeton', price: 300, use: 'Permanent', wardrobe: ['dye', 0], isNew: true,
		desc: 'Choisissez la couleur de votre t-shirt et de votre pantalon, autant de fois que vous voulez, dans votre Garde-robe.' },
	{ id: 'hat_cap', name: 'Casquette', price: 150, use: 'Permanent', wardrobe: ['hat', 1], isNew: true,
		desc: 'La casquette rouge des explorateurs du Monde de Kube. Visière vers l\'avant, s\'il vous plaît.' },
	{ id: 'hat_straw', name: 'Chapeau de paille', price: 200, use: 'Permanent', wardrobe: ['hat', 2], isNew: true,
		desc: 'Un large bord tressé, idéal pour les longues journées au soleil sur les plages du Marais Rose.' },
	{ id: 'hat_beanie', name: 'Bonnet', price: 150, use: 'Permanent', wardrobe: ['hat', 3], isNew: true,
		desc: 'Un bonnet à pompon tout chaud, pour les nuits étoilées de la Montre Kwatch.' },
	{ id: 'hat_hard', name: 'Casque de chantier', price: 300, use: 'Permanent', wardrobe: ['hat', 4], isNew: true,
		desc: 'Le casque jaune des vrais bâtisseurs. Indispensable pour manier la Bétonneuse Boch.' },
	{ id: 'hat_crown', name: 'Couronne', price: 5000, use: 'Permanent', wardrobe: ['hat', 5], isNew: true,
		desc: 'Une couronne en or massif, sertie de rubis. Pour les rois et les reines du Monde de Kube.' },
	{ id: 'hat_propeller', name: 'Casquette à hélice', price: 400, use: 'Permanent', wardrobe: ['hat', 6], isNew: true,
		desc: 'Une casquette multicolore surmontée d’une hélice. Elle ne fait pas voler, mais elle fait sourire.' },
	{ id: 'hat_viking', name: 'Casque viking', price: 600, use: 'Permanent', wardrobe: ['hat', 7], isNew: true,
		desc: 'Un casque de fer à cornes, pour partir à la conquête des îles du Monde de Kube.' },
	{ id: 'hat_top', name: 'Haut-de-forme', price: 800, use: 'Permanent', wardrobe: ['hat', 8], isNew: true,
		desc: 'Un grand chapeau noir à ruban rouge, très chic avec le Smoking.' },
	{ id: 'hat_wizard', name: 'Chapeau de sorcier', price: 1500, use: 'Permanent', wardrobe: ['hat', 9], isNew: true,
		desc: 'Un chapeau pointu couvert d’étoiles. Les kubes n’ont plus de secrets pour vous.' },
	{ id: 'pat_stripes', name: 'Marinière', price: 200, use: 'Permanent', wardrobe: ['pat', 1], isNew: true,
		desc: 'Des rayures blanches sur votre t-shirt, pour l\'allure d\'un vrai marin du Club\'Mer.' },
	{ id: 'pat_logo', name: 'T-shirt Motion Twin', price: 250, use: 'Permanent', wardrobe: ['pat', 2], isNew: true,
		desc: 'Un t-shirt blanc avec la grosse étoile rouge de Motion Twin, les créateurs de Kube.' },
	{ id: 'pat_check', name: 'Chemise à carreaux', price: 250, use: 'Permanent', wardrobe: ['pat', 3], isNew: true,
		desc: 'La chemise des bûcherons des Hautes Cîmes, aux carreaux de la couleur de votre choix.' },
	{ id: 'pat_tux', name: 'Smoking', price: 1000, use: 'Permanent', wardrobe: ['pat', 4], isNew: true,
		desc: 'Veste noire, chemise blanche et nœud papillon rouge, pour les grandes occasions.' },
	{ id: 'pat_kube', name: 'T-shirt Kube', price: 250, use: 'Permanent', wardrobe: ['pat', 5], isNew: true,
		desc: 'Le K du logo de Kube sur la poitrine, sur un t-shirt de la couleur de votre choix.' },
];
// Bétonneuse Boch : kubes béton rendus chaque jour selon le niveau (mêmes valeurs que BETON_DAILY, server/game/constants.mjs)
export const BETON_DAILY = [0, 3, 6, 10, 15, 25];

// ------------------------------------------------------------------ forums de zone (accessibles par un kube Forum)
const FORUMS = 'kube.forums';
export function loadForums() {
	try { return JSON.parse(localStorage.getItem(FORUMS)) || {}; } catch (e) { return {}; }
}
export function saveForums(f) {
	try { localStorage.setItem(FORUMS, JSON.stringify(f)); } catch (e) { }
}

export const BAG_SIZES = [10, 20, 30, 50, 100, 150, 200];
export const PHOTO_SIZES = [null, [400, 300], [800, 600], [1024, 768]];

// ------------------------------------------------------------------ zones de départ (Twinpedia)
// Noms et textes d'origine ; les coordonnées sont celles où ces îles existent dans ce monde-ci
// (le bruit de Flash n'est pas reproduit à l'identique : [-23][2], [10][4], [-6][19], [9][11], [67][21] à l'origine).
export const START_ZONES = [
	{ id: 'marais', name: 'Le Marais Rose', zx: -25, zy: 11, kind: 10,
		desc: 'Les marais ne sont pas des endroits très accueillants en général... le ciel prend des teintes roses à cet endroit du Monde de Kube : cela égaie un peu le paysage.' },
	{ id: 'automne', name: 'La Forêt d\'Automne', zx: -1, zy: -3, kind: 1,
		desc: 'Cette grande île est couverte d\'arbres dont la couleur rappelle l\'automne sur Terre... Comme le monde de Kube ne connait pas les saisons, cela vous rend nostalgique.' },
	{ id: 'sequoia', name: 'Le Parc Séquoia', zx: -2, zy: 25, kind: 5,
		desc: 'Sur cette île, d\'immenses Séquoias s\'élancent à l\'assaut du ciel. Leurs glands sont très appréciés des gourmets... et des collectionneurs de kubes.' },
	{ id: 'cimes', name: 'Les Hautes Cîmes', zx: 17, zy: 7, kind: 2,
		desc: 'Il fait bon se promener à l\'ombre des grands arbres de l\'île des Hautes-Cîmes. On raconte que celui qui grimpera à leur sommet aura une vue magnifique aux alentours.' },
	{ id: 'shinsekai', name: 'Shinsekai', zx: 66, zy: 7, kind: 4, needKubes: 40,
		desc: 'Un nouveau point de départ... réservé aux aventuriers ayant déjà collecté 40 kubes différents !' },
];

// ------------------------------------------------------------------ récompenses (Twinpedia) ; tokens : jetons payés par le serveur (REWARDS, server/game/constants.mjs)
export const REWARDS = [
	// rangées par série, du palier le plus facile au plus difficile (les paliers ajoutés au portage : icônes tools/items/reward_icons.py ;
	// « server » : compté par le serveur seulement, Ma page lit les récompenses obtenues sur le serveur)
	{ k: 'discovered:25', icon: 'img/icons/map1.png', label: 'Zones découvertes x25', tokens: 20, stat: s => s.discovered.length, n: 25 },
	{ k: 'discovered:250', icon: 'img/icons/map2.png', label: 'Zones découvertes x250', tokens: 100, stat: s => s.discovered.length, n: 250 },
	{ k: 'discovered:2500', icon: 'img/icons/map3.png', label: 'Zones découvertes x2500', tokens: 500, stat: s => s.discovered.length, n: 2500 },
	{ k: 'discovered:25000', icon: 'img/icons/r_zones10000.png?v=3', label: 'Zones découvertes x25000', tokens: 1000, stat: s => s.discovered.length, n: 25000 },
	{ k: 'found:20', icon: 'img/icons/decouverte1.png', label: 'Kubes découverts x20', tokens: 50, stat: s => s.found.length, n: 20 },
	{ k: 'found:40', icon: 'img/icons/decouverte2.png', label: 'Kubes découverts x40', tokens: 200, stat: s => s.found.length, n: 40 },
	{ k: 'found:60', icon: 'img/icons/r_found60.png?v=3', label: 'Kubes découverts x60', tokens: 400, stat: s => s.found.length, n: 60 },
	{ k: 'found:75', icon: 'img/icons/r_found77.png?v=3', label: 'Collection complète (76 kubes)', tokens: 1000, stat: s => collected(s.found).length, n: COLLECTION },
	{ k: 'edits:500', icon: 'img/icons/pose1.png', label: 'Kubes pris/posés x500', tokens: 20, stat: s => s.stats.taken + s.stats.placed, n: 500 },
	{ k: 'edits:5000', icon: 'img/icons/pose2.png', label: 'Kubes pris/posés x5000', tokens: 100, stat: s => s.stats.taken + s.stats.placed, n: 5000 },
	{ k: 'edits:50000', icon: 'img/icons/pose3.png', label: 'Kubes pris/posés x50000', tokens: 500, stat: s => s.stats.taken + s.stats.placed, n: 50000 },
	{ k: 'edits:500000', icon: 'img/icons/r_edits500000.png?v=3', label: 'Kubes pris/posés x500000', tokens: 2000, stat: s => s.stats.taken + s.stats.placed, n: 500000 },
	{ k: 'chests:20', icon: 'img/icons/play.gif', label: 'Coffres ouverts x20', tokens: 100, stat: s => s.stats.chests, n: 20 },
	{ k: 'chests:500', icon: 'img/icons/r_chests100.png?v=4', label: 'Coffres ouverts x500', tokens: 300, stat: s => s.stats.chests, n: 500 },
	{ k: 'chests:5000', icon: 'img/icons/r_chests1000.png?v=4', label: 'Coffres ouverts x5000', tokens: 800, stat: s => s.stats.chests, n: 5000 },
	{ k: 'megakubes:10', icon: 'img/icons/unlocked.gif', label: 'Mégakubes transmutés x10', tokens: 200, stat: s => s.stats.megakubes, n: 10 },
	{ k: 'megakubes:250', icon: 'img/icons/r_mk50.png?v=3', label: 'Mégakubes transmutés x250', tokens: 500, stat: s => s.stats.megakubes, n: 250 },
	{ k: 'megakubes:2500', icon: 'img/icons/r_mk250.png?v=3', label: 'Mégakubes transmutés x2500', tokens: 1000, stat: s => s.stats.megakubes, n: 2500 },
	{ k: 'photos:10', icon: 'img/icons/photo.gif', label: 'Photos enregistrées x10', tokens: 50, stat: s => s.stats.photos, n: 10 },
	{ k: 'rentDays:100', icon: 'img/icons/locked.gif', label: 'Jours de location x100', tokens: 100, stat: s => s.stats.rentDays, n: 100 },
	{ k: 'rentDays:1000', icon: 'img/icons/r_rent365.png?v=3', label: 'Jours de location x1000', tokens: 300, stat: s => s.stats.rentDays, n: 1000 },
	{ k: 'rentDays:10000', icon: 'img/icons/r_rent1000.png?v=3', label: 'Jours de location x10000', tokens: 800, stat: s => s.stats.rentDays, n: 10000 },
	{ k: 'teleports:100', icon: 'img/icons/home.gif', label: 'Téléportations x100', tokens: 100, stat: s => s.stats.teleports, n: 100 },
	{ k: 'distance:100000', icon: 'img/icons/r_walk1.png?v=3', label: 'Kubes parcourus x100000', tokens: 100, stat: s => Math.floor(s.stats.distance || 0), n: 100000 },
	{ k: 'distance:1000000', icon: 'img/icons/r_walk2.png?v=3', label: 'Kubes parcourus x1000000', tokens: 400, stat: s => Math.floor(s.stats.distance || 0), n: 1000000 },
	{ k: 'distance:10000000', icon: 'img/icons/r_walk3.png?v=3', label: 'Kubes parcourus x10000000', tokens: 1000, stat: s => Math.floor(s.stats.distance || 0), n: 10000000 },
	{ k: 'playTime:300', icon: 'img/icons/r_time300.png?v=3', label: 'Temps de jeu x300 minutes', tokens: 100, stat: s => Math.floor((s.stats.playTime || 0) / 60), n: 300 },
	{ k: 'playTime:3000', icon: 'img/icons/r_time3000.png?v=3', label: 'Temps de jeu x3000 minutes', tokens: 400, stat: s => Math.floor((s.stats.playTime || 0) / 60), n: 3000 },
	{ k: 'playTime:30000', icon: 'img/icons/r_time30000.png?v=3', label: 'Temps de jeu x30000 minutes', tokens: 1000, stat: s => Math.floor((s.stats.playTime || 0) / 60), n: 30000 },
	{ k: 'drowned:100', icon: 'img/icons/bouee.png', label: 'Morts par noyade x100', tokens: 50, stat: s => s.stats.drowned, n: 100 },
	{ k: 'waters:100', icon: 'img/icons/r_waters100.png?v=4', label: 'Buveur : Eau Vitale bue x100', tokens: 100, stat: s => s.stats.waters || 0, n: 100 },
	{ k: 'waters:1000', icon: 'img/icons/r_waters1000.png?v=4', label: 'Buveur : Eau Vitale bue x1000', tokens: 400, stat: s => s.stats.waters || 0, n: 1000 },
	{ k: 'waters:10000', icon: 'img/icons/r_waters10000.png?v=4', label: 'Buveur : Eau Vitale bue x10000', tokens: 1000, stat: s => s.stats.waters || 0, n: 10000 },
	{ k: 'posts:20', icon: 'img/icons/r_forum20.png?v=3', label: 'Messages au forum x20', tokens: 50, stat: s => 0, n: 20, server: true },
	{ k: 'posts:500', icon: 'img/icons/r_forum200.png?v=4', label: 'Messages au forum x500', tokens: 200, stat: s => 0, n: 500, server: true },
	{ k: 'posts:2000', icon: 'img/icons/r_forum2000.png?v=2', label: 'Messages au forum x2000', tokens: 500, stat: s => 0, n: 2000, server: true },
	{ k: 'sold:1000', icon: 'img/icons/r_sold1000.png', label: 'Jetons gagnés en ventes x1000', tokens: 100, stat: s => 0, n: 1000, server: true },
	{ k: 'sold:10000', icon: 'img/icons/r_sold10000.png', label: 'Jetons gagnés en ventes x10000', tokens: 400, stat: s => 0, n: 10000, server: true },
	{ k: 'sold:50000', icon: 'img/icons/r_sold50000.png', label: 'Jetons gagnés en ventes x50000', tokens: 1000, stat: s => 0, n: 50000, server: true },
	{ k: 'exiles:1', icon: 'img/icons/r_exile1.png', label: 'Exils x1', tokens: 200, stat: s => 0, n: 1, server: true },
	{ k: 'exiles:10', icon: 'img/icons/r_exile10.png', label: 'Exils x10', tokens: 1000, stat: s => 0, n: 10, server: true },
	{ k: 'beton:100', icon: 'img/icons/r_beton100.png', label: 'Bâtisseur : kubes béton posés x100', tokens: 100, stat: s => 0, n: 100, server: true },
];

// ------------------------------------------------------------------ location de zones (tarifs d'origine, Twinpedia)
// location qui expire bientôt (moins de 7 jours) : temps restant en rouge (page Louer, Mes zones)
export const RENT_SOON = 7 * 86400000;
export const RENT_OFFERS = [
	{ id: 'special', name: 'Deux semaines — offre spéciale !', days: 14, price: 20,
		cond: "Réservée aux zones contenant moins de 200 kubes, dont la surface au sol n'excède pas 130 kubes." },
	{ id: 'week', name: 'Une semaine', days: 7, price: 25 },
	{ id: 'month', name: 'Un mois', months: 1, price: 90 },
	{ id: 'six', name: 'Six mois', months: 6, price: 500 },
];

export function rentEnd(from, offer) {
	const d = new Date(from);
	if (offer.days) return from + offer.days * 86400000;
	const day = d.getDate();
	d.setMonth(d.getMonth() + offer.months);
	if (d.getDate() !== day) d.setDate(1);   // jour absent : le 1er du mois suivant
	return d.getTime();
}

export function isPublicZone(zx, zy) {
	return START_ZONES.some(z => z.zx === zx && z.zy === zy);
}

// une zone peut être louée si elle touche une zone publique ou une zone louée, quel que soit son locataire
// (ici, en solo, les seules zones louées connues sont les vôtres)
export function canRentZone(s, zx, zy) {
	if (isPublicZone(zx, zy)) return false;
	const r = (s.rentals || {})[zx + ',' + zy];
	if (r && r.until > Date.now()) return true;   // déjà à nous : prolongation
	for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
		const x = zx + dx, y = zy + dy;
		if (isPublicZone(x, y)) return true;
		const n = (s.rentals || {})[x + ',' + y];
		if (n && n.until > Date.now()) return true;
	}
	return false;
}

// ------------------------------------------------------------------ smileys de Muxxu / Twinoid
export const SMILEYS = [
	[':lol:', 'lol'], [':cool:', 'cool'], [':evil:', 'evil'], [':mad:', 'mad'], [':cry:', 'cry'], [':huh:', 'huh'],
	[':oops:', 'redface'], [':idea:', 'idea'], [':!:', 'exclaim'], [':?:', 'question'], [':arrow:', 'arrow'],
	[':nooo:', 'nooo'], [':keepcool:', 'keepcool'], [':dontcare:', 'dontcare'], [':lookup:', 'lookup'],
	[':chart:', 'chart'], [':yeah:', 'yeah'], [':rolleyes:', 'rolleyes'], [':surprised:', 'surprised'],
	[':twisted:', 'twisted'], [':x:', 'cross'], [';D', 'wink2'], [':D', 'happy'], [':)', 'smile'], [';)', 'wink'],
	[':(', 'sad'], [':o', 'eek'], [':O', 'eek'], [':p', 'razz'], [':P', 'razz'], [':?', 'confused'],
	[':love:', 'love'], [':jeton:', 'muxxu/token.png'], [':calim:', 'calim'],   // :jeton: : le jeton M de Muxxu
];
// image d'un smiley : un nom seul est un gif de img/smile/, un chemin avec / est pris tel quel sous img/
export const smileySrc = im => im.includes('/') ? 'img/' + im : `img/smile/${im}.gif`;

// barre de smileys au-dessus des zones de texte : une image par smiley (pas les variantes du même code, :o / :O...)
export const SMILEY_BAR = SMILEYS.filter((x, i, l) => l.findIndex(y => y[1] === x[1]) === i);

// petits jeux des forums, comme sur Hordes (images d'origine, via MyHordes) : code à taper, image, nom.
// Le serveur fait le tirage à l'enregistrement : {d6} devient {d6=4} (server/game/jeux.mjs).
export const GAMES = [
	['{d4}', 'dice4', 'Dé à 4 faces'], ['{d6}', 'dice6', 'Dé à 6 faces'], ['{d8}', 'dice8', 'Dé à 8 faces'], ['{d10}', 'dice10', 'Dé à 10 faces'],
	['{d12}', 'dice12', 'Dé à 12 faces'], ['{d20}', 'dice20', 'Dé à 20 faces'], ['{d100}', 'dice100', 'Dé à 100 faces'],
	['{lettre}', 'lta', 'Lettre au hasard'], ['{consonne}', 'ltc', 'Consonne au hasard'], ['{voyelle}', 'ltv', 'Voyelle au hasard'],
	['{pfc}', 'rps', 'Pierre, papier, ciseaux'], ['{pf}', 'coin', 'Pile ou face'], ['{carte}', 'card', 'Carte au hasard'],
];
const GAME_RE = /\{(d(?:4|6|8|10|12|20|100)|lettre|consonne|voyelle|pfc|pf|carte)=([0-9A-Za-zÀ-ÿŒœ ?]{1,20})\}/g;   // « ? » : pas encore tiré (aperçu)
// message avec des tirages : son auteur ne peut ni le modifier ni l'effacer (le serveur refuse aussi)
export const hasRolls = text => new RegExp(GAME_RE.source).test(String(text || ''));
const gameOf = k => GAMES.find(g => g[0] === `{${k}}`);

// mise en forme des messages (forums, commentaires) : ## titre, **gras**, //italique//, ~~barré~~, __souligné__, ||spoiler||,
// « > » en début de ligne : citation, smileys, retours à la ligne ;
// games : les tirages des petits jeux (forums seulement)
// récompenses débloquées montrées dans un message : {r=chests:500} -> son icône, son nom au survol. Le serveur retire le code
// si l'auteur ne l'a pas (server/game/jeux.mjs rewardCodes).
export const REWARD_RE = /\{r=([a-zA-Z]+:\d+)\}/g;
// photos montrées dans un message : {photo=123} (le serveur en garde 10 au plus : server/game/jeux.mjs rewardCodes)
export const PHOTO_RE = /\{photo=(\d{1,9})\}/g;
const PHOTOS_MAX = 10;
// links : adresses web (http://, https://, www.) et [texte](https://adresse) en liens cliquables, ouverts dans un nouvel onglet
export function formatPost(text, games = false, rewards = games, links = false) {
	text = String(text).replace(/[\u0001-\u0004]/g, '');   // repères utilisés ci-dessous
	// codes de récompense mis de côté avant les smileys (« :5 »...), remis en image après
	const rw = [];
	if (rewards) text = text.replace(REWARD_RE, (m, k) => { const r = REWARDS.find(x => x.k === k); if (!r) return ''; rw.push(r); return `\u0001${rw.length - 1}\u0001`; });
	// photos du site : {photo=123} -> sa miniature, lien vers sa page. Mises de côté elles aussi (chiffres et « = » pris pour des smileys)
	const ph = [];
	if (rewards) text = text.replace(PHOTO_RE, (m, id) => ph.length < PHOTOS_MAX ? `\u0004${ph.push(+id) - 1}\u0004` : '');
	// texte -> HTML échappé, avec ses smileys, ses récompenses et ses tirages
	const dress = t => {
		const h = withSmileys(t).replace(/\u0001(\d+)\u0001/g, (m, i) => `<img src="${rw[i].icon}" class="freward" title="${esc(rw[i].label)}" alt="">`);
		return games ? h.replace(GAME_RE, (m, k, v) => `<span class="fgame" style="background-image:url(img/forum/${gameOf(k)[1]}.png)" title="${gameOf(k)[2]}">${v}</span>`) : h;
	};
	// adresses aussi mises de côté : elles contiennent souvent des codes de smiley (« :p », « :D », « :) ») ou un « // »
	const lk = [];   // [adresse, HTML du lien]
	// [texte](adresse) d'abord : son texte est mis en forme à part (gras, italique, smileys...), jamais pris pour une autre adresse
	if (links) text = text.replace(MDLINK_RE, (m, label, url) => {
		const x = webUrl(url);
		label = label.replace(BIDI_RE, '').trim();
		if (!x || !label.replace(/[\p{Cf}\p{Z}\u115f\u1160\u2800\u3164\uffa0]/gu, '')) return m;   // texte invisible : pas un lien
		lk.push([url, `${inline(dress(label))}${hostHidden(label, x) ? ` <small class="fhost">(${esc(x.hostname)})</small>` : ''}`, true]);
		return `\u0002${lk.length - 1}\u0002`;
	});
	if (links) text = text.replace(URL_RE, (m, b, u) => {
		const [url, tail] = urlEnd(u), href = /^www\./i.test(url) ? 'https://' + url : url;
		if (!webUrl(href)) return m;
		const cut = url.length > 70;   // très longue : le début et la fin
		lk.push([href, esc(cut ? url.slice(0, 50) + '…' + url.slice(-15) : url), cut]);
		return `${b}\u0002${lk.length - 1}\u0002${tail}`;
	});
	let h = dress(text);
	// spoilers et citations : leur contenu est mis en forme à part, puis remis à la fin. Un **gras** ouvert dehors et fermé dedans ne
	// peut donc pas couper un spoiler en deux (et en montrer la moitié)
	const held = [], hold = html => `\u0003${held.push(html) - 1}\u0003`;
	const marks = (t, deep = 0) => {
		t = t.replace(/\|\|([\s\S]+?)\|\|/g, (m, x) => hold(`<span class="spoil" role="button" tabindex="0" title="Spoiler : cliquez pour le lire">${marks(x, deep)}</span>`));
		// trois citations l'une dans l'autre au plus ; l'espace après « > » est obligatoire (« >_< » n'est pas une citation)
		if (deep < 3) t = t.replace(/^&gt; .*(?:\n&gt;(?: .*)?$)*\n?/gm, m => hold(`<span class="quote">${marks(m.trimEnd().replace(/^&gt; ?/gm, ''), deep + 1)}</span>`));
		return inline(t.replace(/^## (.+)\n?/gm, '<span class="posttitle">$1</span>')).replace(/\n/g, '<br>');
	};
	h = marks(h);
	while (h.includes('\u0003')) h = h.replace(/\u0003(\d+)\u0003/g, (m, i) => held[i]);
	return h
		.replace(/\u0004(\d+)\u0004/g, (m, i) => `<a class="fphoto" href="photo?id=${ph[i]}" target="_blank" title="Voir la photo"><img src="uploads/photos/${ph[i]}_t.jpg" width="100" height="75" loading="lazy" alt="Photo"></a>`)
		.replace(/\u0002(\d+)\u0002/g, (m, i) => `<a class="flink" href="${esc(lk[i][0])}" target="_blank" rel="noopener noreferrer nofollow ugc"${lk[i][2] ? ` title="${esc(lk[i][0])}"` : ''}>${lk[i][1]}</a>`);
}
// gras, italique, barré, souligné (texte déjà échappé)
const inline = h => h.replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
	.replace(/(^|[^:])\/\/([\s\S]+?)\/\//gm, '$1<em>$2</em>')
	// ni « ~~~~~~ » ni « ______ » (traits de séparation), ni les « __ » d'un pseudo ou d'un mot
	.replace(/(^|[^~])~~(?=[^\s~])([\s\S]*?[^\s~])~~(?!~)/g, '$1<s>$2</s>')
	.replace(/(^|[^\p{L}\p{N}_@])__(?=[^\s_])([\s\S]*?[^\s_])__(?![\p{L}\p{N}_])/gu, '$1<u>$2</u>');
// aperçu d'un message pas encore envoyé : comme formatPost ; les jeux ({d6}, ou un résultat écrit à la main, que le serveur
// tire à nouveau) montrent « ? », sauf les résultats déjà là avant (before : message qu'on modifie), que le serveur garde. En solo, pas
// de tirage : le code reste écrit. Autres noms des jeux ({D6}, {rps}...) : les mêmes que le serveur (server/game/jeux.mjs kind)
const ROLL_RE = new RegExp(GAME_RE.source.replace(/=.*$/, '=[^{}\\n]{0,20}\\}'), 'g');
const ROLL_NAMES = { lettre: ['letter', 'letra'], consonne: ['consonant', 'consonante'], voyelle: ['vowel', 'vocal'], pfc: ['rps', 'ssp', 'ppt'],
	pf: ['flip', 'coin', 'ht', 'mw', 'moneda', 'zk'], carte: ['card', 'skat', 'blatt', 'carta', 'karte'] };
function rollKind(name, n) {
	name = name.toLowerCase();
	const k = n !== undefined ? (/^(dice|dc|de|des|d|w|dado)$/.test(name) ? 'd' + n : '') : Object.keys(ROLL_NAMES).find(k => k === name || ROLL_NAMES[k].includes(name));
	return GAMES.some(g => g[0] === `{${k}}`) ? k : null;
}
export function previewPost(text, games = false, rewards = games, links = false, before = '') {
	text = String(text).trim();
	if (games && net.online) {
		const keep = String(before).match(ROLL_RE) || [];
		text = text.replace(ROLL_RE, (m, k) => { const i = keep.indexOf(m); if (i < 0) return `{${k}=?}`; keep.splice(i, 1); return m; })
			.replace(/\{([a-zA-Z]+)(\d+)?\}/g, (m, name, n) => { const k = rollKind(name, n); return k ? `{${k}=?}` : m; });
	}
	return formatPost(text, games, rewards, links);
}
// spoiler : un clic (ou Entrée) le montre
if (typeof document !== 'undefined') {
	const reveal = e => { const s = e.target.closest?.('.spoil:not(.on)'); if (s) { s.classList.add('on'); s.removeAttribute('title'); } };
	document.addEventListener('click', reveal);
	document.addEventListener('keydown', e => { if (e.key === 'Enter') reveal(e); });
}
// lien écrit [texte](https://adresse) : le texte sur une ligne, sans crochets ni photo ; l'adresse peut avoir des parenthèses qui se
// répondent (« …/Kube_(jeu) »). Même règle côté serveur (server/game/jeux.mjs MDLINK_RE)
export const MDLINK_RE = /\[([^\[\]\n\u0004]{1,200})\]\((https?:\/\/(?:[^\s<>"{}|()\u0001-\u0004]|\([^\s<>"{}|()\u0001-\u0004]*\))+)\)/gi;
const BIDI_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;   // caractères qui retournent le sens du texte (« moc.elgoog »)
// adresse web valable (http ou https, avec un nom de domaine), ou null
function webUrl(href) {
	try { const x = new URL(href); return /^https?:$/.test(x.protocol) && x.hostname.includes('.') ? x : null; } catch { return null; }
}
// le texte d'un lien ressemble à une adresse d'un autre site que le sien (ou l'adresse cache son site derrière un « nom@ ») : le vrai
// site est écrit à côté
function hostHidden(label, x) {
	const bare = h => h.replace(/^www\./, ''), t = label.normalize('NFKC').replace(/\p{Cf}|\*\*|~~|__/gu, '').replace(/[。｡․]/g, '.').toLowerCase();
	return !!x.username || [...t.matchAll(/(?:\d{1,3}\.){3}\d{1,3}|(?:[\p{L}\p{N}_-]+\s?\.\s?)+\p{L}[\p{L}\p{N}-]+/gu)].some(([h]) => bare(h.replace(/\s/g, '')) !== bare(x.hostname));
}
// une adresse : précédée d'un blanc ou d'une ponctuation (pas collée à un mot, ni à un @pseudo ; « //https://…// » : en italique),
// jusqu'au prochain blanc
const URL_RE = /(^|[^\p{L}\p{N}_@-]|(?<![\p{L}\p{N}_])__)((?:https?:\/\/|www\.)[^\s<>"{}|\u0001\u0002]+)/giu;
// la ponctuation qui suit une adresse n'en fait pas partie (« voir https://… . », « (https://…) », « **https://…** », « //…// »)
function urlEnd(u) {
	let tail = '';
	const n = (s, c) => s.split(c).length - 1;
	for (;;) {
		if (/(\/\/|~~|__)$/.test(u)) { tail = u.slice(-2) + tail; u = u.slice(0, -2); continue; }
		const c = u.slice(-1);
		if (/[.,;:!?'’»*\]]/.test(c) || (c === ')' && n(u, '(') < n(u, ')'))) { tail = c + tail; u = u.slice(0, -1); } else break;
	}
	return [u, tail];
}

// remplace les codes par les images (une seule passe, les codes les plus longs d'abord), le reste est échappé
const SMILEY_RE = new RegExp(SMILEYS.map(([c]) => c.split('').map(ch => '[' + ch + ']').join('')).join('|'), 'g');
export function withSmileys(text) {
	let out = '', last = 0;
	String(text).replace(SMILEY_RE, (m, i) => {
		out += esc(String(text).slice(last, i)) + `<img src="${smileySrc(SMILEYS.find(x => x[0] === m)[1])}" alt="${esc(m)}" class="smiley">`;
		last = i + m.length;
		return m;
	});
	return out + esc(String(text).slice(last));
}
