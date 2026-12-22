// Pages affichées tout de suite : la dernière version connue de chaque page (gardée dans ce navigateur, kube.page:<adresse>) est montrée
// avant toute réponse du serveur. La vraie page se construit dessous, invisible, puis la remplace d'un coup quand elle est complète.
// L'ancienne version est dans un « shadow root » : les getElementById et querySelector de la page ne la voient pas.
import { net } from './net.js';
const PRE = 'kube.page:', INDEX = 'kube.pages';   // INDEX : { id: numéro du joueur, l: { adresse: [heure, taille] } }
const MAX_PAGES = 40, MAX_ONE = 250e3, MAX_ALL = 1.5e6;   // en caractères (le navigateur en garde environ 5 millions pour tout le site)
const QUIET = 60;     // ms sans requête ni changement : la page est complète
const PATIENCE = 3000;   // une réponse qui traîne (Eternaltwin...) : la vraie page est montrée quand même
const SKIP = new Set(['', 'play', 'admin']);   // l'accueil des visiteurs, le jeu, l'administration
const name = () => location.pathname.split('/').pop();
const address = () => name() + location.search;
// une nouvelle version du site ne montre pas les pages de l'ancienne (autre mise en forme)
const VERSION = [import.meta.url, ...[...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href)].map(u => u.split('/').pop()).join(' ');

const readIndex = () => { try { const x = JSON.parse(localStorage.getItem(INDEX)); if (x?.l) return x; } catch (e) { } return { id: null, l: {} }; };
export function instantClear() {
	try { for (const k of Object.keys(localStorage)) if (k.startsWith(PRE) || k === INDEX) localStorage.removeItem(k); } catch (e) { }
}

let host = null;
// habillage affiché d'avance (site.js, earlyChrome) : la page gardée pour ce joueur, s'il y en a une
export function instantShow(box, id) {
	if (id == null || SKIP.has(name()) || !Element.prototype.attachShadow) return false;
	let p = null;
	try { if (readIndex().id === id) p = JSON.parse(localStorage.getItem(PRE + address())); } catch (e) { }
	if (!p || p.v !== VERSION) return false;
	const el = document.createElement('div'), root = el.attachShadow({ mode: 'open' });
	el.setAttribute('aria-hidden', 'true');
	try {
		root.adoptedStyleSheets = [...document.styleSheets].filter(s => s.href).map(s => {
			const c = new CSSStyleSheet();   // (adresses des images : relatives au fichier CSS, donc à écrire en entier)
			c.replaceSync([...s.cssRules].map(r => r.cssText).join('\n').replace(/url\("(?!data:|#)([^"]+)"\)/g, (m, u) => `url("${new URL(u, s.href)}")`)
				.replace(/(^|[\s,}{])body(?=[\s.,>:{])/g, '$1k-body'));
			return c;
		});
	} catch (e) { return false; }   // navigateur trop ancien : comme avant
	// mêmes parents que dans la page, sans leur boîte : seulement pour les sélecteurs du CSS
	root.innerHTML = `<k-body class="${document.body.className}" style="display:contents">` + ['mxtophead', 'mxhead', 'mxtopmaincontent', 'mxbottommaincontent', 'mxbordermaincontent'].map(c => `<div class="${c}" style="display:contents">`).join('')
		+ `<div class="mxcontent" id="mxcontent" style="display:contents">${p.html}`;
	document.title = p.title;
	// les liens marchent ; un autre clic (bouton, champ) fait passer tout de suite à la vraie page si elle est là
	root.addEventListener('click', e => { if (!e.target.closest('a[href]') || e.target.closest('a[href^="#"]')) e.preventDefault(); });
	root.addEventListener('submit', e => e.preventDefault());
	root.addEventListener('pointerdown', e => { if (!e.target.closest('a[href]:not([href^="#"])')) finish?.(); });
	box.append(el);
	host = el;
	return true;
}
let finish = null;
// vraie page mise en place (siteChrome) : invisible jusqu'à ce qu'elle soit complète, puis gardée pour la prochaine fois
export function instantMount(box, page, id) {
	if (host) {
		if (host.parentNode !== box) box.append(host);
		const html = document.documentElement;
		html.style.overflowAnchor = 'none';   // le navigateur ne déplace pas la page pendant l'échange
		// (opacity : les images se chargent et les champs prennent le curseur, au même endroit que l'ancienne version ; hors du flux
		// avant d'être mise au-dessus d'elle : sinon elle la pousse et l'écran défile)
		page.style.cssText = `position:absolute;opacity:0;pointer-events:none;box-sizing:border-box;width:${host.getBoundingClientRect().width}px`;
		box.insertBefore(page, host);
		finish = () => {
			finish = null; host.remove(); host = null; page.style.cssText = '';
			setTimeout(() => { html.style.overflowAnchor = ''; }, 200);
		};
	}
	const t0 = performance.now();
	let last = t0;
	const seen = new MutationObserver(() => { last = performance.now(); });
	seen.observe(page, { childList: true, subtree: true, characterData: true, attributes: true });
	const timer = setInterval(async () => {
		const now = performance.now(), quiet = !net.busy && now - last > QUIET;
		if (!quiet && now - t0 < PATIENCE) return;
		clearInterval(timer); seen.disconnect();
		if (finish) {
			// images à l'écran prêtes à être dessinées : pas de clignotement
			const imgs = [...page.querySelectorAll('img')].filter(i => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
			await Promise.race([Promise.all(imgs.map(i => i.decode().catch(() => { }))), new Promise(r => setTimeout(r, 250))]);
			finish?.();
		}
		if (quiet && id != null && net.logged && !SKIP.has(name())) (window.requestIdleCallback || setTimeout)(() => keep(page, id));
	}, 15);
}
// ce que innerHTML ne dit pas : dessins des canvas, cases cochées, valeurs des champs
function copy(page) {
	const out = page.cloneNode(true), all = 'canvas, input, select, textarea', to = out.querySelectorAll(all);
	page.querySelectorAll(all).forEach((el, i) => {
		const c = to[i];
		if (el.tagName === 'CANVAS') {
			let url = '';
			try { url = el.toDataURL('image/webp', 0.85); } catch (e) { }
			if (url.length > 100) c.style.background = `url(${url}) 0 0 / 100% 100% no-repeat content-box`;
		} else if (el.tagName === 'SELECT') [...c.options].forEach((o, k) => o.toggleAttribute('selected', k === el.selectedIndex));
		else if (el.type === 'checkbox' || el.type === 'radio') c.toggleAttribute('checked', el.checked);
		else if (el.type === 'range' || el.type === 'number') c.setAttribute('value', el.value);
	});
	return out;
}
function keep(page, id) {
	try {
		const old = readIndex();
		if (old.id !== id) { instantClear(); old.id = id; old.l = {}; }
		const key = address(), out = copy(page);
		const text = JSON.stringify({ v: VERSION, title: document.title, html: out.outerHTML });
		if (text.length > MAX_ONE) return;
		old.l[key] = [Date.now(), text.length];
		// les plus anciennes s'en vont
		let n = 0, sum = 0;
		for (const [k, [, size]] of Object.entries(old.l).sort((a, b) => b[1][0] - a[1][0]))
			if (++n > MAX_PAGES || (sum += size) > MAX_ALL) { delete old.l[k]; localStorage.removeItem(PRE + k); }
		localStorage.setItem(PRE + key, text);
		localStorage.setItem(INDEX, JSON.stringify(old));
	} catch (e) { instantClear(); }   // plus de place : la partie du joueur passe avant
}
