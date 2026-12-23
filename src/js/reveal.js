// Contenu d'une page montré en une fois : il se construit invisible sous l'habillage (site.js), et n'apparaît que complet et à jour.
import { net } from './net.js';
const QUIET = 60;        // ms sans requête ni changement : la page est complète
const PATIENCE = 1000;   // une réponse qui traîne (Eternaltwin...) : la page est montrée quand même
const IMAGES = 250;      // attente au plus des images à l'écran
const SKIP = new Set(['', 'play', 'admin']);   // l'accueil, le jeu, l'administration

// anciennes copies de pages gardées dans le navigateur, plus utilisées
try { for (const k of Object.keys(localStorage)) if (k.startsWith('kube.page:') || k === 'kube.pages') localStorage.removeItem(k); } catch (e) { }

export function revealWhenReady(box, page) {
	if (SKIP.has(location.pathname.split('/').pop())) return;
	// opacity : les images se chargent, les champs prennent le curseur et la page défile comme si elle était visible
	page.style.opacity = '0';
	page.style.pointerEvents = 'none';
	box.style.minHeight = '100vh';   // le pied de page ne passe pas à l'écran avant le contenu
	const t0 = performance.now();
	let last = t0;
	const seen = new MutationObserver(() => { last = performance.now(); });
	seen.observe(page, { childList: true, subtree: true, characterData: true, attributes: true });
	const timer = setInterval(async () => {
		const now = performance.now();
		if ((net.busy || now - last <= QUIET) && now - t0 < PATIENCE) return;
		clearInterval(timer); seen.disconnect();
		const imgs = [...page.querySelectorAll('img')].filter(i => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
		await Promise.race([Promise.all(imgs.map(i => i.decode().catch(() => { }))), new Promise(r => setTimeout(r, IMAGES))]);
		page.style.opacity = page.style.pointerEvents = box.style.minHeight = '';
	}, 15);
}
