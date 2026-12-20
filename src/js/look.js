// Apparence des personnages : Garde-robe (couleurs, chapeaux, motifs de t-shirt) et équipements de la Boutique visibles.
// Mêmes listes que le serveur (LOOK_HATS, LOOK_PATS, LOOK_COLORS de server/game/constants.mjs, lookOut de server/game/players.mjs). Le dessin est dans renderer.js (AV_FS, drawAvatar),
// le même dans le jeu et dans l'aperçu 3D de la Garde-robe (js/avatar3d.js).

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
// les premières teintes de chaque liste sont celles tirées d'après le numéro du joueur (personnages d'avant la Garde-robe)
export const PALETTES = {
	s: ['#b8443c', '#3d6fae', '#3f8f4d', '#c98a32', '#74509e', '#2f8f88', '#bf5a2e', '#4d5d76', '#9e3a68', '#6d8c34',
		'#e8e8e8', '#2a2a2a', '#e05a9b', '#e6c229', '#7fb3e0', '#8a5a3a'],
	p: ['#2f3b5c', '#3a3a44', '#5a4632', '#2d4a3b', '#46394f', '#4a5560', '#d8d2c0', '#1f1f24', '#5b7fb5', '#8b2b2b'],
	h: ['#3b2617', '#1d1a17', '#74461f', '#c9a052', '#8c3b1b', '#5c5650', '#e8d9a8', '#b0b0b0', '#3d6fae', '#c04aa0'],
	k: ['#f0c8a3', '#e2ad82', '#c98e63', '#8f5c3c', '#f6d6ba', '#6b3f26'],
	e: ['#283873', '#337a61', '#5a3a22', '#2a1d14', '#4f86c6', '#8a6a2a', '#6f7b86', '#7a3f9e', '#a8322d'],
};
// yeux d'origine : bleus pour le garçon, verts pour la fille
export const defaultEye = fem => fem === 1 ? 1 : 0;
const DEF_MUL = { s: 7, p: 5, h: 11, k: 13 }, DEF_LEN = { s: 10, p: 6, h: 6, k: 5 };
// teinte d'origine d'un joueur (avant la Garde-robe, ou -1 : « couleur d'origine »)
export const defaultColor = (id, k) => (id * DEF_MUL[k] + 3) % DEF_LEN[k];

export const HATS = [
	{ n: 1, key: 'hat_cap', name: 'Casquette' }, { n: 2, key: 'hat_straw', name: 'Chapeau de paille' },
	{ n: 3, key: 'hat_beanie', name: 'Bonnet' }, { n: 4, key: 'hat_hard', name: 'Casque de chantier' },
	{ n: 5, key: 'hat_crown', name: 'Couronne' }, { n: 6, key: 'hat_propeller', name: 'Casquette à hélice' },
	{ n: 7, key: 'hat_viking', name: 'Casque viking' }, { n: 8, key: 'hat_top', name: 'Haut-de-forme' },
	{ n: 9, key: 'hat_wizard', name: 'Chapeau de sorcier' },
];
export const PATS = [
	{ n: 1, key: 'pat_stripes', name: 'Marinière' }, { n: 2, key: 'pat_logo', name: 'T-shirt Motion Twin' },
	{ n: 3, key: 'pat_check', name: 'Chemise à carreaux' }, { n: 4, key: 'pat_tux', name: 'Smoking' },
	{ n: 5, key: 'pat_kube', name: 'T-shirt Kube' },
];
// silhouette du personnage : gratuite pour tous, comme la couleur de peau (look.fem : 0 garçon, 1 fille : la même, un peu plus
// fine, cheveux longs avec la raie sur le côté, sourcils, lèvres)
export const BODIES = [{ n: 0, name: 'Masculine' }, { n: 1, name: 'Féminine' }];
// équipements de la Boutique visibles sur le personnage (le joueur peut les cacher dans la Garde-robe)
export const EQUIP = [
	{ key: 'bag', name: 'Sac à dos Bekatlon' }, { key: 'baskets', name: 'Baskets' }, { key: 'gloves', name: 'Gants de terrassier' },
	{ key: 'kwatch', name: 'Montre Kwatch' }, { key: 'camera', name: 'Appareil photo' },
	{ key: 'fins', name: 'Palmes (dans l\'eau)' }, { key: 'lava', name: 'Protection Kraft (semelles)' },
];

// tenue enregistrée (items.look) + équipements possédés -> ce que les autres voient (même calcul que lookOut, server/game/players.mjs)
export function lookArray(items) {
	items = items || {};
	const l = items.look || {}, hide = new Set(l.hide || []);
	const col = k => { const v = l[k] ?? -1; return v >= 0 && v < PALETTES[k].length && (k === 'k' || k === 'e' || k === 'h' || items.dye) ? v : -1; };
	const hat = HATS.find(h => h.n === l.hat && items[h.key]) ? l.hat : 0;
	const pat = PATS.find(p => p.n === l.pat && items[p.key]) ? l.pat : 0;
	const eq = k => hide.has(k) ? 0 : +(items[k] || 0) || (items[k] === true ? 1 : 0);
	const flags = (eq('kwatch') ? 1 : 0) | (eq('camera') ? 2 : 0) | (eq('swimsuit') ? 4 : 0) | (eq('lava') ? 8 : 0);
	return [col('s'), col('p'), col('h'), col('k'), hat, pat, eq('bag'), eq('baskets'), eq('gloves'), flags, eq('fins'), l.fem === 1 ? 1 : 0, col('e')];
}

// tableau de look_out -> champs du personnage pour renderer._drawAvatars (couleurs 0..1, chapeau, motif, équipements)
export function avatarLook(id, a) {
	a = a || [-1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, -1];
	const ok = (k, v) => v >= 0 && v < PALETTES[k].length;
	const c = (k, i) => hex(PALETTES[k][ok(k, a[i]) ? a[i] : defaultColor(id, k)]);
	const fem = a[11] === 1 ? 1 : 0;
	return { shirt: c('s', 0), pants: c('p', 1), hair: c('h', 2), skin: c('k', 3), hat: a[4] | 0, pat: a[5] | 0,
		eq: [a[6] | 0, a[7] | 0, a[8] | 0, a[9] | 0], fins: a[10] | 0, fem, eye: hex(PALETTES.e[ok('e', a[12]) ? a[12] : defaultEye(fem)]) };
}

// ------------------------------------------------------------------ morceaux en plus (mêmes mesures que renderer._drawAvatars)
const PX = 1.8 / 32, NECK = 24 * PX, HIP = 12 * PX, LY = 2 * PX;
// chapeaux : [taille x, y, z, décalage x, hauteur du bas] en pixels du personnage, par morceau (9 calotte, 12 bord, 13 pompon)
const HAT_BOXES = {
	1: [[9, 8.6, 8.6, 2.6, 0, 6], [12, 6.5, 8.6, 0.7, 5.25, 6]],
	2: [[9, 8.6, 8.6, 3.2, 0, 6.5], [12, 15, 15, 0.6, 0, 6.5]],
	3: [[9, 8.8, 8.8, 4, 0, 5], [13, 2.4, 2.4, 2.4, 0, 9]],
	// casque de chantier : dôme en deux étages, nervure d'avant en arrière, petit rebord et visière à l'avant
	4: [[9, 9, 9, 2.4, 0, 6], [9, 7.4, 7.4, 1.4, 0, 8.4], [13, 7.6, 1.6, 0.8, 0, 9.4], [12, 9.8, 9.8, 0.5, 0, 6], [12, 2.4, 9.4, 0.5, 5.6, 6]],
	5: [[9, 8.6, 8.6, 2.8, 0, 7.6]],
	6: [[9, 8.8, 8.8, 2.4, 0, 6.2], [13, 0.8, 0.8, 1.4, 0, 8.6], [13, 11, 1.2, 0.5, 0, 9.8]],
	7: [[9, 8.8, 8.8, 3.4, 0, 5.4], [13, 1.6, 2.4, 1.6, 0, 6.6, 5.4], [13, 1.6, 2.4, 1.6, 0, 6.6, -5.4],
		[13, 1.4, 1.4, 3, 0, 7.6, 6.2], [13, 1.4, 1.4, 3, 0, 7.6, -6.2]],
	8: [[9, 7.4, 7.4, 6.5, 0, 6.8], [12, 11.5, 11.5, 0.6, 0, 6.8]],
	9: [[12, 13, 13, 0.6, 0, 6.4], [9, 8.4, 8.4, 3, 0, 6.6], [9, 6.2, 6.2, 3, -0.4, 9.6], [9, 4, 4, 3, -1, 12.6], [9, 2, 2, 2.4, -1.8, 15.6]],
};
// fille : une seule mèche, du côté où les cheveux tombent (raie à l'opposé), qui descend devant l'épaule : [taille x, y, z,
// centre x, y, bas] en pixels du personnage, le bas compté depuis le cou ; elle suit la tête
const FEM_LOCK = [1.8, 1.3, 8.5, 2.9, 4.65, -1.5];
// et le volume des cheveux dans le dos, jusqu'au milieu du dos
const FEM_BACK = [2.4, 8.6, 13.5, -3.2, 0, -6];
// morceaux à ajouter au personnage p (avatarLook + p.swim), au format de renderer._drawAvatars
export function lookParts(p) {
	const out = [];
	const eq = p.eq || [0, 0, 0, 0];
	// demi-épaisseur du corps et écart des jambes (fille : renderer.js, AVATAR_PARTS_F)
	const bk = p.fem ? 1.95 : 2, ly = p.fem ? 1.925 * PX : LY;
	if (p.fem) {
		for (const [sx, sy, sz, ox, oy, z] of [FEM_LOCK, FEM_BACK])
			out.push({ part: 15, size: [sx * PX, sy * PX, sz * PX], off: [ox * PX, oy * PX, NECK + z * PX], pivot: [0, 0, NECK], ang: 'pitch', lean: 1, head: 1 });
	}
	for (const [part, sx, sy, sz, ox, z, oy = 0] of HAT_BOXES[p.hat] || [])
		out.push({ part, size: [sx * PX, sy * PX, sz * PX], off: [ox * PX, oy * PX, NECK + z * PX], pivot: [0, 0, NECK], ang: 'pitch', lean: 1, head: 1 });
	if (eq[0]) {   // sac : plus gros à chaque niveau
		const L = eq[0], d = 2 + L * 0.4, w = Math.min(8, 6 + L * 0.3), h = 7 + L * 0.5;
		out.push({ part: 8, size: [d * PX, w * PX, h * PX], off: [-(bk + d / 2) * PX, 0, HIP + (11.5 - h) * PX], lean: 1 });
	}
	// appareil photo : en bandoulière ; pendant une photo (game.animOther, p.cam), sur son œil droit, l'objectif vers ce qu'il
	// vise (l'œil gauche fermé : renderer.js, uWink)
	// (en route, p.camB de 0 à 1 : du torse à l'œil, avec la main)
	const cb = p.camB || 0;
	if (cb >= 0.97) out.push({ part: 10, size: [2.5 * PX, 3.5 * PX, 2.6 * PX], off: [5.25 * PX, -2 * PX, NECK + 3.2 * PX], pivot: [0, 0, NECK], ang: 'pitch', lean: 1, head: 1 });
	else if (cb > 0) {
		const l = (a, b) => a + (b - a) * cb;
		out.push({ part: 10, size: [l(1.6, 2.5) * PX, l(3, 3.5) * PX, l(2.2, 2.6) * PX], off: [l(bk + 0.8, 5.25) * PX, l(-1.2, -2) * PX, l(HIP + 6 * PX, NECK + 3.2 * PX)], lean: 1 });
	} else if (eq[3] & 2 || p.cam) out.push({ part: 10, size: [1.6 * PX, 3 * PX, 2.2 * PX], off: [(bk + 0.8) * PX, -1.2 * PX, HIP + 6 * PX], lean: 1 });
	if (p.fins && (p.swim || 0) > 0.3) for (const s of ['L', 'R']) {
		const y = s === 'L' ? ly : -ly;
		out.push({ part: 11, size: [1 * PX, 5.5 * PX, 7 * PX], off: [0, y, -6.5 * PX], pivot: [0, y, HIP], ang: 'leg' + s, joint: [0, y, 6 * PX], jang: 'knee' + s });
	}
	return out;
}
