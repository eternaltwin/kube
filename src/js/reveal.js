// Page montrée en une fois : barre, bannière, menu, cadre et contenu se construisent invisibles, et n'apparaissent ensemble que
// complets, images comprises. En attendant, la page d'avant reste à l'écran (vite.config.mjs, HOLD), ou le fond seul (page rechargée,
// navigateur sans « view transitions »).
import { net } from './net.js';
const QUIET = 60;        // ms sans requête ni changement : la page est complète
const PATIENCE = 8000;   // serveur muet : la page est montrée quand même (le forum attend Eternaltwin 3 s au plus)
const IMAGES = 1500;     // attente des images à l'écran : jusqu'à PATIENCE, et au moins ce temps

// copies de pages et habillage gardés dans le navigateur par les versions d'avant, plus utilisés
try { for (const k of Object.keys(localStorage)) if (k.startsWith('kube.page:') || k === 'kube.pages' || k === 'kube.chrome') localStorage.removeItem(k); } catch (e) { }

let placed = false;   // habillage en place, avec la page dedans (siteChrome)
export function pagePlaced() { placed = true; }

const body = document.body, game = location.pathname.split('/').pop() === 'play';   // le jeu a son propre écran de chargement, dans le cadre
// opacity : les images se chargent, les champs prennent le curseur et la page défile comme si elle était visible
body.style.opacity = '0';
body.style.pointerEvents = 'none';
const t0 = performance.now();
let last = t0;
const seen = new MutationObserver(() => { last = performance.now(); });
seen.observe(body, { childList: true, subtree: true, characterData: true, attributes: true });
const timer = setInterval(async () => {
	const now = performance.now();
	const full = document.querySelector('.mxmaintenance') || placed && (game || !net.busy && now - last > QUIET);
	if (!full && now - t0 < PATIENCE) return;
	clearInterval(timer); seen.disconnect();
	await Promise.race([images(), new Promise(r => setTimeout(r, Math.max(IMAGES, t0 + PATIENCE - now)))]);
	body.style.opacity = body.style.pointerEvents = '';
	window.kubeShown?.();   // la page d'avant s'en va dans la même image
}, 15);

// images à l'écran, fonds de la feuille de style compris (bannière, cadre, boutons)
function images() {
	const wait = [], urls = new Set();
	for (const el of body.querySelectorAll('*')) {
		const r = el.getBoundingClientRect();
		if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) continue;
		if (el.tagName === 'IMG') wait.push(el.decode());
		for (const part of [null, '::before', '::after'])
			for (const [, u] of getComputedStyle(el, part).backgroundImage.matchAll(/url\("([^"]+)"\)/g)) urls.add(u);
	}
	for (const u of urls) { const i = new Image(); i.src = u; wait.push(i.decode()); }
	return Promise.allSettled(wait);
}
