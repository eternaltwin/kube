// Réglages des contrôles, gardés dans ce navigateur (page Réglages, reglages.html) : lus par le jeu (game.js) au lancement, puis
// chaque fois qu'ils changent dans un autre onglet (événement « storage »).
//   sens : sensibilité de la vue quand on glisse la souris ou le doigt (1 : comme en 2010, un centième de radian par pixel)
//   invertY : glisser vers le haut fait regarder vers le bas
//   keyTurn : vitesse de rotation avec les flèches (et Q / D)
export const CONTROLS = {
	sens: { key: 'kube.lookSens', def: 1, min: 0.25, max: 3 },
	keyTurn: { key: 'kube.keyTurn', def: 1, min: 0.5, max: 2.5 },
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
// ------------------------------------------------------------------ lumière de la Montre Kwatch
// réglages de la lumière (panneau « Lumière » sous le jeu, page Réglages) : multiplicateurs, 1 = rendu prévu. exp : luminosité,
// sun : soleil, amb : ombres, sat : couleurs (pas de réglage du brouillard : il cache le monde au loin, le réduire serait de la triche)
export const TUNE0 = Object.freeze({ exp: 1, sun: 1, amb: 1, sat: 1 });   // Montre Kwatch : heure du monde (0 = rendu d'origine)
// lumière de base de chaque mode, revue le 2026-12-11 : ce qui s'affichait avant à ces pourcentages s'affiche maintenant à 100 %
// (Jour : luminosité 80 %, soleil 80 % ; Crépuscule : luminosité 80 %, soleil 50 % ; Nuit, le 2026-12-12 : soleil 50 %). Sert
// aussi à convertir les réglages déjà enregistrés par les joueurs (pages/jouer.js, TUNE_BASE_V), pour qu'ils gardent la même image.
export const TUNE_BASE = Object.freeze({ 1: { exp: 0.8, sun: 0.8 }, 2: { exp: 0.8, sun: 0.5 }, 3: { exp: 1, sun: 0.5 } });
// version de chaque base (pages/jouer.js : un navigateur converti à une version ne l'est plus pour elle)
export const TUNE_BASE_V = Object.freeze({ 1: 2, 2: 2, 3: 3 });
// limites des curseurs (les mêmes dans le panneau « Lumière » sous le jeu, jouer.html, et sur la page Réglages)
export const LIGHT_RANGE = Object.freeze({ exp: [0.5, 1.8], sun: [0, 2], amb: [0.3, 2.5], sat: [0, 2] });
// réglages de chaque mode (1 Jour, 2 Crépuscule, 3 Nuit, 4 Temps réel), dans les limites des curseurs : kube.light
export function loadLight(key = 'kube.light') {
	let all = {};
	try { all = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { }
	const out = {};
	for (const fx of [1, 2, 3, 4]) out[fx] = Object.fromEntries(Object.keys(TUNE0).map(k => {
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
