// Changement de page sans recharger le site : la barre et le menu restent, seul #page est remplacé. L'ancienne page reste affichée
// pendant que la nouvelle se construit, cachée, devant elle. Le jeu, l'accueil et l'administration gardent un vrai chargement.
import { forget } from './net.js';
import { pageNext, pagePlaced, shown } from './reveal.js';

const PAGES = new Set(['aide', 'boutique', 'carte', 'classement', 'forum', 'forums', 'garderobe', 'groupe', 'groupes', 'jetons', 'joueur', 'louer',
	'mapage', 'messages', 'meszones', 'nouveautes', 'photo', 'photos', 'reglages']);
const KEEP = 300000;   // ms : fichier d'une page gardé
const PATIENCE = 250;  // ms avant de montrer que ça charge
const EMPTY = 400;     // ms de construction au bout desquelles l'ancienne page s'en va quand même

const ROOT = new URL('./', document.baseURI);
const nameOf = u => u.pathname.slice(ROOT.pathname.length);
export const inSite = () => PAGES.has(nameOf(location));
const reachable = u => u.origin === ROOT.origin && PAGES.has(nameOf(u)) && inSite() && shown && !document.querySelector('.mxmaintenance');

// ------------------------------------------------------------------ ce qui s'arrête avec la page
let quit = new AbortController();
// signal : à donner aux écouteurs posés hors de la page ; onpop : la page gère elle-même le retour arrière entre ses vues
export const page = { get signal() { return quit.signal; }, onpop: null };
export const onLeave = fn => quit.signal.addEventListener('abort', fn);
export function every(ms, fn) {
	const t = setInterval(fn, ms);
	onLeave(() => clearInterval(t));
}
// réponse arrivée après le départ de la page qui l'attendait : jamais rendue
export function scoped(promise) {
	const { signal } = quit;
	return new Promise((ok, ko) => promise.then(v => signal.aborted || ok(v), e => signal.aborted || ko(e)));
}
// défilement voulu par une page (premier message non lu...) : une fois qu'elle est affichée
let landing = null;
export function landAt(fn) { if (landing) landing = fn; else fn(); }

// ------------------------------------------------------------------ fichiers des pages
const files = new Map(), runs = new Map();
const build = doc => doc.querySelector('meta[name="kube-build"]')?.content;
const moduleOf = doc => new URL(doc.querySelector('script[type="module"][src]').getAttribute('src'), ROOT).href;
const sheetsOf = doc => [...doc.querySelectorAll('link[rel="stylesheet"]')].map(l => new URL(l.getAttribute('href'), ROOT).href);
// un module ne s'exécute qu'une fois par adresse : une adresse par visite
const visitOf = src => runs.get(src) ? `${src}?${runs.get(src)}` : src;

function load(name) {
	let f = files.get(name);
	if (!f || Date.now() - f.at > KEEP) {
		const doc = fetch(new URL(name, ROOT)).then(async r => {
			if (!r.ok || r.redirected) throw new Error(`${name} : ${r.status}`);
			const d = new DOMParser().parseFromString(await r.text(), 'text/html');
			if (!d.getElementById('page') || build(d) !== build(document)) throw new Error(`${name} : autre version du site`);
			return d;
		});
		doc.catch(() => files.delete(name));
		files.set(name, f = { at: Date.now(), doc });
	}
	return f.doc;
}
function link(attrs) {
	const l = document.createElement('link');
	for (const k in attrs) l.setAttribute(k, attrs[k]);
	document.head.append(l);
	return l;
}
// lien survolé ou touché : la page et ses scripts arrivent avant le clic
const ahead = new Set();
function prepare(doc) {
	for (const href of [visitOf(moduleOf(doc)), ...[...doc.querySelectorAll('link[rel="modulepreload"]')].map(l => new URL(l.getAttribute('href'), ROOT).href)])
		if (!ahead.has(href)) { ahead.add(href); link({ rel: 'modulepreload', crossorigin: '', href }); }
}
const sheets = () => [...document.querySelectorAll('link[rel="stylesheet"]')];
function dress(doc) {
	return Promise.all(sheetsOf(doc).map(href => {
		const l = sheets().find(s => s.href === href);
		if (l) { if (l.sheet) l.sheet.disabled = false; return null; }
		return new Promise((ok, ko) => Object.assign(link({ rel: 'stylesheet', crossorigin: '', href }), { onload: ok, onerror: ko }));
	}));
}

// ------------------------------------------------------------------ changement de page
let turn = 0, slow = 0, empty = 0, site = null, jump = false;
const scrolls = new Map();   // adresse -> défilement, pour le retour arrière
let here = location.href;

async function visit(url, { replace = false, pop = false } = {}) {
	const n = ++turn, account = site.account();
	clearTimeout(slow);
	slow = setTimeout(() => document.body.classList.add('loading'), PATIENCE);
	let doc;
	try { doc = await load(nameOf(url)); prepare(doc); await dress(doc); }
	catch (e) { if (n === turn) { if (pop) location.reload(); else location.href = url.href; } return; }
	if (n !== turn) return;

	scrolls.set(pop ? here : location.href, scrollY);
	quit.abort(); quit = new AbortController();
	const { signal } = quit;
	page.onpop = null;
	forget();
	clearTimeout(empty);
	if (landing) document.getElementById('page').remove();   // page encore cachée, quittée avant d'être montrée
	if (!pop) history[replace || url.href === location.href ? 'replaceState' : 'pushState'](null, '', url.href);
	here = location.href;
	document.title = doc.title;

	const box = document.getElementById('mxcontent'), old = document.getElementById('page');
	const el = document.importNode(doc.getElementById('page'), true);
	const width = old ? old.offsetWidth + 'px' : '100%';
	Object.assign(el.style, { display: '', position: 'absolute', width, opacity: '0', pointerEvents: 'none' });
	// devant l'ancienne : les recherches par id trouvent la nouvelle
	if (old) { old.inert = true; old.before(el); } else box.append(el);
	landing = () => {
		const at = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
		if (at && !pop) at.scrollIntoView(); else scrollTo(0, pop && scrolls.get(location.href) || 0);
	};
	empty = setTimeout(() => { box.style.minHeight = '100vh'; old?.remove(); scrollTo(0, 0); }, EMPTY);
	pageNext(el, () => {
		clearTimeout(slow); clearTimeout(empty);
		document.body.classList.remove('loading');
		old?.remove();
		box.style.minHeight = '';
		Object.assign(el.style, { position: '', width: '', opacity: '', pointerEvents: '' });
		const wanted = sheetsOf(doc);
		for (const s of sheets()) if (s.sheet && !wanted.includes(s.href)) s.sheet.disabled = true;
		const land = landing;
		landing = null;
		land();
	});
	site.enter(scoped(account));
	const src = moduleOf(doc), href = visitOf(src);
	runs.set(src, (runs.get(src) || 0) + 1);
	import(/* @vite-ignore */ href).catch(e => {
		if (signal.aborted) return;
		if (/module/i.test(e.message)) { location.reload(); return; }   // script introuvable : site mis à jour entre-temps
		console.error(e);
		pagePlaced(el);
	});
}

// aller à une page du site
export function go(url) {
	const u = new URL(url, document.baseURI);
	if (reachable(u)) visit(u); else location.href = u.href;
}
const targetOf = e => {
	const a = e.target.closest?.('a[href], [data-href]');
	if (!a || a.target && a.target !== '_self' || a.hasAttribute('download')) return null;
	const raw = a.getAttribute('href') ?? a.dataset.href;
	return { raw, link: a.tagName === 'A', url: new URL(raw, document.baseURI) };
};
// account() : demande le compte au serveur ; enter(promesse) : la page suivante commence
export function navStart(hooks) {
	site = hooks;
	if (!inSite()) return;
	const first = document.querySelector('script[type="module"][src]');
	if (first) runs.set(first.src, 1);
	history.scrollRestoration = 'manual';
	addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });
	document.addEventListener('click', e => {
		if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
		const t = targetOf(e);
		if (!t) return;
		// ancre de la page affichée : au navigateur
		if (t.raw.startsWith('#') || t.url.hash && t.url.href.split('#')[0] === location.href.split('#')[0]) { jump = t.url.href !== location.href; return; }
		if (t.link && !reachable(t.url)) return;
		e.preventDefault();
		go(t.url);
	});
	for (const ev of ['pointerover', 'pointerdown']) document.addEventListener(ev, e => {
		const t = targetOf(e);
		if (t && !t.raw.startsWith('#') && reachable(t.url)) load(nameOf(t.url)).then(prepare, () => { });
	}, { passive: true });
	addEventListener('popstate', () => {
		if (jump) { jump = false; return; }
		const u = new URL(location.href);
		if (page.onpop && nameOf(u) === nameOf(new URL(here))) page.onpop();
		else if (reachable(u)) visit(u, { pop: true });
		else location.reload();
	});
}
