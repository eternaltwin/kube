// Définition des kubes — portée de Level.hx / Render3D.hx (Motion Twin, CC BY-NC-SA 4.0)
// L'identifiant 0 est le vide ; 1 à 77 suivent l'ordre du jeu d'origine. Les noms "B..." sont les classes de gfx.swf.
// Ajoutés depuis : 78 Super Ressort (mégakube de Ressorts, 2026-12-18 ; textures en fin d'atlas, après les 126 d'origine).

export const NAMES = [
	null,
	'BFixed',
	'BWater',
	'BSoilTree',
	'BSoilTree1',
	'BSoilTree2',
	'BAutumnTree',
	'BAutumnTree1',
	'BAutumnTree2',
	'BHighTree',
	'BHighTree1',
	'BHighTree2',
	'BHighTree3',
	'BClouds',
	'BClouds1',
	'BClouds2',
	'BSphereTree',
	'BSphereTree1',
	'BLargeTree',
	'BLargeTree1',
	'BLargeTree2',
	'BSnowSapin',
	'BSnowSapin1',
	'BSnowSapin2',
	'BJungle',
	'BJungle1',
	'BJungle2',
	'BJungle3',
	'BCaverns',
	'BCaverns1',
	'BCaverns2',
	'BField',
	'BField1',
	'BField2',
	'BSwamp',
	'BSwamp1',
	'BSwamp2',
	'BSwamp3',
	'BSoilPeaks',
	'BSoilPeaks1',
	'BPilarPlain',
	'BPilarPlain1',
	'BPilarPlain2',
	'BFlowerPlain',
	'BFlowerPlain1',
	'BFlowerPlain2',
	'BFlowerPlain3',
	'BSavana',
	'BSavana1',
	'BSavana2',
	'BSavana3',
	'BDesert',
	'BDesert1',
	'BFruit',
	'BLava',
	'BDolpart',
	'BDolmen',
	'BFlying',
	'BFlying1',
	'BFlying2',
	'BKoala',
	'BInvisible',
	'BAmethyste',
	'BEmeraude',
	'BRubis',
	'BSaphir',
	'BFog',
	'BShade',
	'BLight',
	'BGold',
	'BMessage',
	'BTeleport',
	'BJump',
	'BChest',
	'BMulticol',
	'BMTwin',
	'BCrate',
	'BNoel',
	'BSuperJump',
];

// B.BWater === 2, etc.
export const B = {};
NAMES.forEach((n, i) => { if (n) B[n] = i; });
export const COUNT = NAMES.length;
// rang d'un kube dans l'inventaire et la collection : l'ordre des numéros, sauf le Super Ressort (ajouté en fin de liste) rangé
// juste après le Ressort
export const kubeRank = id => id === B.BSuperJump ? B.BJump + 0.5 : id;

// noms officiels (Twinpedia, inventaire des kubes) ; l'identifiant est celui du jeu d'origine
export const LABELS = {
	BFixed: "Béton",
	BWater: "Eau",
	BSoilTree: "Terre Brune",
	BSoilTree1: "Bois Bouleau",
	BSoilTree2: "Feuilles Bouleau",
	BAutumnTree: "Terre d'Automne",
	BAutumnTree1: "Bois d'Automne",
	BAutumnTree2: "Feuilles d'Automne",
	BHighTree: "Terre Sombre",
	BHighTree1: "Bois Sombre",
	BHighTree2: "Feuilles Sombres",
	BHighTree3: "Herbes Sombres",
	BClouds: "Terre Bleue",
	BClouds1: "Coeur de Nuage",
	BClouds2: "Nuage",
	BSphereTree: "Bois Clair",
	BSphereTree1: "Feuilles Roses",
	BLargeTree: "Racines",
	BLargeTree1: "Bois Géant",
	BLargeTree2: "Feuilles Géantes",
	BSnowSapin: "Terre-Neige",
	BSnowSapin1: "Bois de Sapin",
	BSnowSapin2: "Feuilles-Neige",
	BJungle: "Jungle",
	BJungle1: "Lianes Sombres",
	BJungle2: "Lianes Claires",
	BJungle3: "Lianes Pourries",
	BCaverns: "Mur",
	BCaverns1: "Roc",
	BCaverns2: "Pilier",
	BField: "Prairie",
	BField1: "Herbes Claires",
	BField2: "Herbes",
	BSwamp: "Marais",
	BSwamp1: "Bois Marais",
	BSwamp2: "Feuilles Marais",
	BSwamp3: "Boue",
	BSoilPeaks: "Roche Froide",
	BSoilPeaks1: "Roche Volcanique",
	BPilarPlain: "Cendres",
	BPilarPlain1: "Grès",
	BPilarPlain2: "Totem Antique",
	BFlowerPlain: "Pâturages",
	BFlowerPlain1: "Fleur Blanche",
	BFlowerPlain2: "Fleur Rose",
	BFlowerPlain3: "Stonehenge",
	BSavana: "Savane",
	BSavana1: "Arbuste Sec",
	BSavana2: "Zèbre",
	BSavana3: "Eléphant",
	BDesert: "Sable",
	BDesert1: "Cactus",
	BFruit: "Gland",
	BLava: "Lave",
	BDolpart: "Sombre",
	BDolmen: "Dolmen",
	BFlying: "Méka",
	BFlying1: "Métal",
	BFlying2: "Acier",
	BKoala: "Koala",
	BInvisible: "Invisible",
	BAmethyste: "Améthyste",
	BEmeraude: "Emeraude",
	BRubis: "Rubis",
	BSaphir: "Saphir",
	BFog: "Brouillard",
	BShade: "Ombre",
	BLight: "Lumière",
	BGold: "Or",
	BMessage: "Forum",
	BTeleport: "Téléport",
	BJump: "Ressort",
	BChest: "Coffre",
	BMulticol: "Rubix",
	BMTwin: "MotionTwin",
	BCrate: "Caisse",
	BNoel: "Kube de Noël",
	BSuperJump: "Super Ressort",
};

// Kubes "spéciaux" : rendus comme du verre teinté (couleur ARGB, multiplicateur de lumière)
export const SPECIAL = {
	BAmethyste: { argb: [0x20, 100, 40, 125], mult: 8 },
	BEmeraude: { argb: [0x20, 10, 150, 70], mult: 8 },
	BRubis: { argb: [0x20, 110, 5, 40], mult: 8 },
	BSaphir: { argb: [0x40, 0, 56, 214], mult: 6 },
	BShade: { argb: [0x80, 0, 0, 0], mult: 1 },
	BLight: { argb: [0x20, 255, 255, 255], mult: 5 },
	BFog: { argb: [0x80, 255, 255, 255], mult: 1 },
};

// Vitesse de défilement des textures animées (pixels/seconde)
export const ANIM = { BWater: 48, BLava: 28 };

// Kubes qui servent de "sol" d'une île (Level.isSoil)
export const SOILS = new Set(['BFixed', 'BSoilTree', 'BAutumnTree', 'BHighTree', 'BClouds', 'BSphereTree', 'BLargeTree',
	'BSnowSapin', 'BJungle', 'BCaverns', 'BField', 'BSwamp', 'BSoilPeaks', 'BSoilPeaks1', 'BPilarPlain', 'BPilarPlain1',
	'BFlowerPlain', 'BSavana', 'BDesert', 'BLava'].map(n => B[n]));

// Kind de rendu
export const K_SOLID = 0, K_ALPHA = 1, K_SPECIAL = 2, K_INVISIBLE = 3;

// Couleurs de carte (vue du dessus) pour chaque kube
export function blockMapColors(table) {
	return table.map(b => {
		if (!b) return null;
		let c = b.color;
		if (b.name === 'BField1' || b.name === 'BField2' || c[0] + c[1] + c[2] < 30) c = b.sideColor;
		if (b.special) c = b.special.argb.slice(1);
		return { c, soil: SOILS.has(b.id) };
	});
}

// Construit la table des faces/ombrages à partir de l'atlas (atlas.json)
// faces : [haut, bas, côté]
export function buildBlockTable(atlas) {
	const tex = name => {
		const k = Object.keys(atlas).find(n => n.toLowerCase() === name.toLowerCase());
		return k ? atlas[k] : null;
	};
	const table = [null];
	for (let id = 1; id < COUNT; id++) {
		const n = NAMES[id];
		const base = tex(n) || tex('BFixed');
		let up = base, down = base, side = tex('lr.' + n) || base;
		const ud = tex('ud.' + n);
		if (ud) up = down = ud;
		if (tex('u.' + n)) up = tex('u.' + n);
		if (tex('d.' + n)) down = tex('d.' + n);
		let kind = K_SOLID;
		if (up.t || down.t || side.t) kind = K_ALPHA;
		if (SPECIAL[n]) kind = K_SPECIAL;
		if (n === 'BInvisible') kind = K_INVISIBLE;
		// ombrages : [haut, bas, X, Y] normal / à l'ombre
		let sh = [1.0, 0.5, 0.8, 0.68], shs = [0.7, 0.5, 0.7, 0.7];
		if (n === 'BClouds1' || n === 'BClouds2') sh = shs = [1, 1, 1, 1];
		// eau : pleine lumière, sauf à l'ombre (sous un pont, une île…), comme Level.hx (seul getBlock(BWater) est à 1, pas getShadeBlock)
		if (n === 'BWater') sh = [1, 1, 1, 1];
		if (n === 'BGold') sh = [0.95, 0.95, 0.95, 0.95];
		if (n === 'BFog' || n === 'BShade' || n === 'BLight') sh = shs = [n === 'BShade' ? 0.6 : 1.0, 0.3, 0.7, 0.5];
		if (n === 'BAmethyste' || n === 'BEmeraude' || n === 'BRubis' || n === 'BSaphir') {
			sh = [1.0, 0.5, 0.8, 0.6];
			shs = [0.95, 0.45, 0.75, 0.55];
		}
		table.push({
			id, name: n, label: LABELS[n] || n, kind,
			up: up.i, down: down.i, side: side.i,
			icon: { up: up.i, side: side.i },
			color: up.c, sideColor: side.c,
			shade: sh, shadeS: shs,
			special: SPECIAL[n] || null,
			anim: ANIM[n] || 0,
		});
	}
	return table;
}

// Kube béton : il se pose contre un autre kube béton, diagonales comprises (les 26 cases autour ; dans Kube.hx, les 6 faces
// seulement). Même règle pour le jeu (game.js, click) et le serveur (game/anticheat.mjs, placeRule). get(x, y, z) : kube de la case
export const BETON_AROUND = [];
for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz) BETON_AROUND.push([dx, dy, dz]);
export const betonAround = (get, x, y, z) => BETON_AROUND.some(([dx, dy, dz]) => get(x + dx, y + dy, z + dz) === B.BFixed);
