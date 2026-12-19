// Photo témoin (anti-triche des photos) : le serveur refait la photo en petit avec SES données (le vrai monde, les textures
// officielles, la caméra notée avec la photo) et la compare à l'image reçue. Des textures truquées, ou une image retouchée,
// changent les couleurs de zones entières : l'écart se voit. Rien n'est secret ici : le joueur ne contrôle aucune de ces données,
// connaître ce code ne l'aide pas.
// Le rendu est volontairement simple (pas d'eau, de reflets ni de personnages) : on ne compare que ce qui est sûr (les kubes, et
// le ciel), avec une tolérance pour la lumière du jeu. Montre Kwatch : son éclairage est refait (soleil ou lune, ombres portées,
// ciel, réglages « Lumière » du joueur envoyés avec la photo). Lancer de rayons de case en case (Amanatides et Woo) dans un cube
// de monde autour de la caméra, qui saute d'un coup les colonnes vides : ~50 000 rayons, une vingtaine de millisecondes, sans
// carte graphique.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildBlockTable, K_SOLID, K_ALPHA, K_SPECIAL, K_INVISIBLE, B } from '../../src/js/blocks.js';
import { FACES, LAVA_LEVEL, LIGHT_LEVEL } from '../../src/js/chunkbuild.js';
import { luxAt } from '../../src/js/soleil.js';

const ZS = 32;                    // hauteur du monde
export const FOG_D2 = 8160;       // brouillard opaque à ~90 kubes (renderer.js, fogD2)
export const TW = 128;            // largeur de la photo témoin (hauteur : selon la forme de la photo)

// ------------------------------------------------------------------ PNG (l'atlas des textures : RGBA ou RGB 8 bits, sans entrelacement)
export function decodePng(buf) {
	if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('PNG illisible');
	let i = 8, w = 0, h = 0, ct = 0;
	const idat = [];
	while (i < buf.length) {
		const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8), d = buf.subarray(i + 8, i + 8 + len);
		if (type === 'IHDR') {
			w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9];
			if (d[8] !== 8 || (ct !== 6 && ct !== 2) || d[12] !== 0) throw new Error('PNG non pris en charge');
		} else if (type === 'IDAT') idat.push(d);
		else if (type === 'IEND') break;
		i += 12 + len;
	}
	const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat));
	const px = new Uint8Array(w * h * bpp);
	for (let y = 0; y < h; y++) {
		const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
		for (let x = 0; x < stride; x++) {
			const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
			let v = raw[src + x];
			if (f === 1) v += a;
			else if (f === 2) v += b;
			else if (f === 3) v += (a + b) >> 1;
			else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
			px[o + x] = v;
		}
	}
	if (bpp === 4) return { w, h, data: px };
	const rgba = new Uint8Array(w * h * 4);
	for (let k = 0; k < w * h; k++) { rgba[k * 4] = px[k * 3]; rgba[k * 4 + 1] = px[k * 3 + 1]; rgba[k * 4 + 2] = px[k * 3 + 2]; rgba[k * 4 + 3] = 255; }
	return { w, h, data: rgba };
}

// atlas officiel (256 x 256, tuiles de 16) et ses niveaux réduits, faits comme le jeu (renderer.js, MIP_FS : moyenne de 2 x 2 pixels
// pondérée par l'opacité)
function mips(base) {
	const L = [base];
	for (let s = base.w >> 1; s >= 16; s >>= 1) {
		const p = L[L.length - 1], d = new Uint8Array(s * s * 4);
		for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
			let r = 0, g = 0, b = 0, a = 0;
			for (let k = 0; k < 4; k++) {
				const o = (((y * 2 + (k >> 1)) * p.w) + x * 2 + (k & 1)) * 4, sa = p.data[o + 3];
				r += p.data[o] * sa; g += p.data[o + 1] * sa; b += p.data[o + 2] * sa; a += sa;
			}
			const o = (y * s + x) * 4;
			if (a) { d[o] = Math.floor(r / a); d[o + 1] = Math.floor(g / a); d[o + 2] = Math.floor(b / a); }
			d[o + 3] = a >> 2;
		}
		L.push({ w: s, h: s, data: d });
	}
	return L;
}
let REF = null;
// textures et kubes officiels (une fois). atlasPng / atlasJson : pour les essais (autres textures) ; sinon ceux du jeu
export function reference(atlasPng, atlasJson) {
	if (!atlasPng && REF) return REF;
	const png = atlasPng ?? fs.readFileSync(new URL('../../src/public/tex/atlas.png', import.meta.url));
	const meta = atlasJson ?? JSON.parse(fs.readFileSync(new URL('../../src/public/tex/atlas.json', import.meta.url), 'utf8'));
	const blocks = buildBlockTable(meta);
	const ref = { levels: mips(decodePng(png)), blocks };
	if (!atlasPng) REF = ref;
	return ref;
}

// coordonnées de texture d'une face : u, v = u0 + ua * a + ub * b, (a, b) le point dans le plan de la face (axes F.t), comme les
// coins de chunkbuild.js (FACES[f].c : x, y, z, u, v)
const LIN = Float32Array.from({ length: 256 }, (_, v) => Math.pow(v / 255, 2.2));   // couleur -> lumière brute
const UV = FACES.map(F => {
	const [ta, tb] = F.t, at = (a, b) => F.c.find(c => c[ta] === a && c[tb] === b);
	const c00 = at(0, 0), c10 = at(1, 0), c01 = at(0, 1);
	return { ta, tb, u0: c00[3], ua: c10[3] - c00[3], ub: c01[3] - c00[3], v0: c00[4], va: c10[4] - c00[4], vb: c01[4] - c00[4] };
});

// ------------------------------------------------------------------ Montre Kwatch
// Les trois éclairages de la Montre (copie de renderer.js, _luxParams et TUNE_BASE : à garder pareils) : direction de l'astre,
// couleurs de sa lumière et de l'ambiance, exposition. Les réglages « Lumière » du joueur (luminosité, soleil, ombres, couleurs)
// ne sont pas connus : ils sont estimés sur la photo.
export const LUX = [null,
	{ az: 2.25, el: 0.72, sunCol: [2.3, 2.05, 1.75], amb: [0.28, 0.38, 0.62], top: [0.08, 0.24, 0.72], hor: [0.32, 0.5, 0.86], sun: 0.8, exp: 0.75 * 0.8, night: 0 },
	{ az: 2.6, el: 0.2, sunCol: [1.75, 1.15, 0.72], amb: [0.3, 0.3, 0.48], top: [0.12, 0.12, 0.32], hor: [0.68, 0.46, 0.4], sun: 0.5, exp: 0.85 * 0.8, night: 0 },
	{ az: 0.9, el: 0.62, sunCol: [0.42, 0.55, 0.95], amb: [0.07, 0.1, 0.22], top: [0.004, 0.007, 0.03], hor: [0.03, 0.05, 0.13], sun: 0.5, exp: 1.9, night: 1 },
].map(P => P && { ...P, dir: [Math.cos(P.az) * Math.cos(P.el), Math.sin(P.az) * Math.cos(P.el), Math.sin(P.el)] });
// 4e éclairage, « Temps réel » : celui de l'heure de Paris à l'instant rt de la photo (ms, envoyé par le jeu), calculé comme dans
// le jeu (soleil.js : position du soleil, passage du jour à la nuit ; la lumière de base y est déjà comprise, d'où sun : 1)
export function luxReal(rt) {
	const P = luxAt(rt);
	return { ...P, sun: 1, dir: [Math.cos(P.az) * Math.cos(P.el), Math.sin(P.az) * Math.cos(P.el), Math.sin(P.el)] };
}
const SHADOW_R = 72;   // la carte d'ombre du jeu couvre 72 kubes autour de la caméra (renderer.js, SHR)
// reflet de l'astre sur l'eau (Montre) : le regard renvoyé par une eau plate à moins de ~18° de l'astre, là où il éblouit. Plus
// large (les vagues l'étalent jusqu'à ~45°), les encadrés collés sur l'eau passaient plus souvent, sans moins de fausses alertes
// (banc outils-hors-depot/temoin-photo, mer*)
const WGLINT = 0.95;

// ------------------------------------------------------------------ rendu témoin
// vol : { x0, y0, S, data } (case (x, y, z) = data[(x - x0) + (y - y0) * S + z * S * S]), autour de la caméra
// cam : { x, y, z, angle, angleZ, sx, sy } (sx, sy : focales de la projection du jeu, renderer.camera)
// Renvoie, par pixel : couleur attendue sans Montre (texture x ombrage du kube), part de brouillard, orientation de la face,
// sorte (0 ciel, 1 kube, 2 à ignorer : verre, mirage, lave, bords mêlés, 3 eau), tuile de texture (-1 : plusieurs), et pour la
// Montre, en lumière brute : texture x lumière ambiante (amb) et, pour chacun des trois éclairages, texture x soleil (sun[1..3],
// ombre portée comprise)
// lumière des kubes (Montre : chunkbuild.js, glowField) : la lave et les kubes Lumière éclairent autour d'eux, d'un niveau de
// moins par case (en largeur, arrêtée par les kubes pleins). Deux niveaux par case du cube (lave, Lumière), ou null sans source
function glowLevels(vol, blocks) {
	const { S, data } = vol, SS = S * S, ZN = data.length / SS, lavaId = B.BLava, lightId = B.BLight;
	const src = [[], []];
	for (let i = 0; i < data.length; i++) { const v = data[i]; if (v === lavaId) src[0].push(i); else if (v === lightId) src[1].push(i); }
	if (!src[0].length && !src[1].length) return null;
	const op = new Uint8Array(256);
	for (let v = 1; v < 256; v++) op[v] = blocks[v] && blocks[v].kind === K_SOLID ? 1 : 0;
	const lv = [null, null], E = [LAVA_LEVEL, LIGHT_LEVEL];
	for (let ch = 0; ch < 2; ch++) {
		if (!src[ch].length) continue;
		const L = lv[ch] = new Uint8Array(data.length);
		let q = src[ch];
		for (const k of q) L[k] = E[ch];
		while (q.length) {
			const nq = [];
			for (const k of q) {
				const l = L[k] - 1;
				if (l <= 0) continue;
				const x = k % S, y = ((k / S) | 0) % S, z = (k / SS) | 0;
				if (x > 0 && !op[data[k - 1]] && L[k - 1] < l) { L[k - 1] = l; nq.push(k - 1); }
				if (x < S - 1 && !op[data[k + 1]] && L[k + 1] < l) { L[k + 1] = l; nq.push(k + 1); }
				if (y > 0 && !op[data[k - S]] && L[k - S] < l) { L[k - S] = l; nq.push(k - S); }
				if (y < S - 1 && !op[data[k + S]] && L[k + S] < l) { L[k + S] = l; nq.push(k + S); }
				if (z > 0 && !op[data[k - SS]] && L[k - SS] < l) { L[k - SS] = l; nq.push(k - SS); }
				if (z < ZN - 1 && !op[data[k + SS]] && L[k + SS] < l) { L[k + SS] = l; nq.push(k + SS); }
			}
			q = nq;
		}
	}
	return { lv, op };
}

// lux : éclairages de la Montre à calculer (le serveur connaît celui de la photo : un seul ; sans Montre : aucun)
// rt : instant de la photo, pour l'éclairage 4 (Temps réel)
export function renderTemoin(vol, cam, W, H, { ss = 2, fogD2 = FOG_D2, ref = reference(), lux = [1, 2, 3], rt = null } = {}) {
	const LX = rt != null ? [...LUX.slice(0, 4), luxReal(rt)] : LUX;
	const { levels, blocks } = ref, maxLod = levels.length - 1, water = B.BWater, lava = B.BLava;
	const { x0, y0, S, data } = vol, SS = S * S, maxD = Math.sqrt(fogD2);
	const fx = Math.cos(cam.angle), fy = Math.sin(cam.angle);
	const p = Math.atan(cam.angleZ || 0), cp = Math.cos(p), sp = Math.sin(p);
	const Fx = cp * fx, Fy = cp * fy, Fz = sp, Ux = -sp * fx, Uy = -sp * fy, Uz = cp, Rx = -fy, Ry = fx;
	const n = W * H, col = new Float32Array(n * 3), fog = new Float32Array(n), cls = new Int8Array(n).fill(-1), kind = new Uint8Array(n);
	// eau (Montre) : wmark[q][k] 1 à l'ombre d'un kube, 2 dans le reflet de l'astre ; compteurs par sous-pixel (wGl, wSh)
	const wmark = lux.length ? [0, 1, 2, 3, 4].map(q => lux.includes(q) && LX[q] ? new Uint8Array(n) : null) : null, wGl = [0, 0, 0, 0, 0], wSh = [0, 0, 0, 0, 0];
	const tiles = new Int16Array(n).fill(-1), amb = new Float32Array(n * 3), sun = [0, 1, 2, 3, 4].map(q => lux.includes(q) && LX[q] ? new Float32Array(n * 3) : null);
	// lumière de la lave et des kubes Lumière (Montre seulement) : glow[q], la part reçue (couleur du kube comprise), avant exposition
	const GL = lux.length ? glowLevels(vol, blocks) : null, glow = [0, 1, 2, 3, 4].map(q => GL && lux.includes(q) && LX[q] ? new Float32Array(n * 3) : null);
	// la nuit, un kube Lumière brille de lui-même (renderer.js : alb * 1,6) : pas comparé (temps réel : dès que la nuit commence)
	const lightNight = lux.some(q => LX[q] && LX[q].night > 0) ? B.BLight : -1;
	const pixAng = 2 / (cam.sx * W);   // largeur d'un pixel témoin à 1 kube de distance
	const leafy = new Uint8Array(blocks.length);
	for (const bk of blocks) if (bk && /^(Feuilles|Lianes|Herbes)/.test(bk.label)) leafy[bk.id] = 1;
	// ombre « de colonne » du jeu (chunkbuild.js) : sous le premier trou en partant du haut, l'ombrage à l'ombre (shadeS)
	const zbCache = new Int8Array(SS).fill(-2);
	// plus haut kube du cube : un rayon qui monte au-dessus ne touchera plus rien
	let zTop = -1;
	for (let i = data.length - 1; i >= 0; i--) if (data[i]) { zTop = Math.floor(i / SS); break; }
	// colonnes de 4 x 4 cases : hauteur au-dessus de laquelle tout est vide. Un rayon qui y passe plus haut saute la colonne
	// d'un coup au lieu d'aller de case en case (même résultat : seules des cases vides sont sautées)
	// (et de 16 x 16 : les grands vides, mer, plaines, sont sautés en moins de fois)
	const CB = (S + 3) >> 2, ctop = new Int8Array(CB * CB), CB16 = (S + 15) >> 4, ctop16 = new Int8Array(CB16 * CB16);
	for (let ly = 0; ly < S; ly++) for (let lx = 0; lx < S; lx++) {
		const c = lx + ly * S;
		let z = zTop;
		while (z >= 0 && data[c + z * SS] === 0) z--;
		const ci = (lx >> 2) + (ly >> 2) * CB, cj = (lx >> 4) + (ly >> 4) * CB16;
		if (z + 1 > ctop[ci]) ctop[ci] = z + 1;
		if (z + 1 > ctop16[cj]) ctop16[cj] = z + 1;
	}
	const zbOf = (lx, ly) => {
		const c = lx + ly * S;
		if (zbCache[c] !== -2) return zbCache[c];
		let z = ZS - 1;
		while (z >= 0 && data[c + z * SS] === 0) z--;
		while (z > 0 && data[c + (z - 1) * SS] !== 0) z--;
		return (zbCache[c] = z);
	};
	const hit = { r: 0, g: 0, b: 0, d: 0, s: 0, t: 0, f: 0, lr: 0, lg: 0, lb: 0, sh: 0, x: 0, y: 0, z: 0, leaf: 0, cell: 0, lod: 0 };
	// ce que le rayon lit des kubes, en tableaux de nombres (plus rapide que les objets des kubes, de formes diverses) : sorte,
	// tuile de chaque face, ombrage de chaque face (au soleil, à l'ombre « de colonne »)
	const KD = new Int8Array(256).fill(-1), TL = new Int16Array(256 * 6), SHD = new Float64Array(256 * 12);
	for (let id = 0; id < 256; id++) {
		const bk = blocks[id];
		if (!bk) continue;
		KD[id] = bk.kind;
		for (let f = 0; f < 6; f++) {
			TL[id * 6 + f] = f === 4 ? bk.up : f === 5 ? bk.down : bk.side;
			SHD[id * 12 + f] = bk.shade[FACES[f].s]; SHD[id * 12 + 6 + f] = bk.shadeS[FACES[f].s];
		}
	}
	const LD = levels.map(L => L.data), LW = levels.map(L => L.w);
	// rayon de case en case depuis (ox, oy, oz). Vue : 0 ciel, 1 kube (hit rempli), 2 à ignorer, 3 eau. Ombre (shadow) : 1 si
	// quelque chose arrête la lumière (les trous des feuillages la laissent passer, comme la carte d'ombre du jeu)
	// shadow : -1 rayon de vue ; sinon rayon vers l'astre, et le niveau de détail des textures pour les trous des feuillages : la
	// carte d'ombre du jeu, filtrée, en fait une ombre partielle. Renvoie alors la part de lumière arrêtée (0 à 1)
	let wT = 0;   // rayon de vue arrêté par l'eau (cast renvoie 3) : distance du point touché
	const cast = (ox, oy, oz, dx, dy, dz, maxT, shadow) => {
		let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz), trans = 1;
		const sh0 = shadow >= 0;
		const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
		const ddx = dx ? Math.abs(1 / dx) : Infinity, ddy = dy ? Math.abs(1 / dy) : Infinity, ddz = dz ? Math.abs(1 / dz) : Infinity;
		let tx = dx ? (dx > 0 ? x + 1 - ox : ox - x) * ddx : Infinity;
		let ty = dy ? (dy > 0 ? y + 1 - oy : oy - y) * ddy : Infinity;
		let tz = dz ? (dz > 0 ? z + 1 - oz : oz - z) * ddz : Infinity;
		for (;;) {
			let t, f;
			if (tx < ty && tx < tz) { x += sx; t = tx; tx += ddx; f = sx > 0 ? 1 : 0; }
			else if (ty < tz) { y += sy; t = ty; ty += ddy; f = sy > 0 ? 3 : 2; }
			else { z += sz; t = tz; tz += ddz; f = sz > 0 ? 5 : 4; }
			if (t > maxT) return sh0 ? 1 - trans : 0;
			if (z > zTop) { if (dz >= 0) return sh0 ? 1 - trans : 0; continue; }
			if (z < 0) return sh0 ? 1 - trans : 2;
			const lx = x - x0, ly = y - y0;
			if (lx < 0 || ly < 0 || lx >= S || ly >= S) return sh0 ? 1 - trans : 0;   // au-delà du cube (plus loin que le brouillard)
			const id = data[lx + ly * S + z * SS];
			if (!id) {
				let top = ctop16[(lx >> 4) + (ly >> 4) * CB16], bw = 16;
				if (z < top) { top = ctop[(lx >> 2) + (ly >> 2) * CB]; bw = 4; if (z < top) continue; }
				// sortie de la colonne (en x, en y), ou passage sous son sommet pour un rayon qui descend
				const bx = (lx & -bw) + x0, by = (ly & -bw) + y0;
				let te = Math.min(dx > 0 ? (bx + bw - ox) / dx : dx < 0 ? (bx - ox) / dx : Infinity, dy > 0 ? (by + bw - oy) / dy : dy < 0 ? (by - oy) / dy : Infinity);
				if (dz < 0) te = Math.min(te, (top - oz) / dz);
				if (te > maxT) te = maxT;
				te -= 1e-7;
				if (te <= t) continue;
				// on se place juste avant ce point, dans une case vide, et le pas suivant reprend normalement
				x = Math.floor(ox + dx * te); y = Math.floor(oy + dy * te); z = Math.floor(oz + dz * te);
				tx = dx ? ((dx > 0 ? x + 1 : x) - ox) / dx : Infinity;
				ty = dy ? ((dy > 0 ? y + 1 : y) - oy) / dy : Infinity;
				tz = dz ? ((dz > 0 ? z + 1 : z) - oz) / dz : Infinity;
				continue;
			}
			const kd = KD[id];
			if (kd < 0) continue;
			if (sh0) { if (kd === K_INVISIBLE || kd === K_SPECIAL) continue; if (kd !== K_ALPHA) return 1; }
			else {
				if (id === water) { wT = t; return 3; }
				if (kd === K_INVISIBLE || kd === K_SPECIAL || id === lava || id === lightNight) return 2;
			}
			// point d'entrée dans la case, sur la face f
			const q = UV[f], pa = q.ta === 0 ? ox + dx * t - x : q.ta === 1 ? oy + dy * t - y : oz + dz * t - z, pb = q.tb === 0 ? ox + dx * t - x : q.tb === 1 ? oy + dy * t - y : oz + dz * t - z;
			const a = Math.min(1, Math.max(0, pa)), b = Math.min(1, Math.max(0, pb));
			const u = q.u0 + q.ua * a + q.ub * b, v = q.v0 + q.va * a + q.vb * b;
			// niveau de détail, comme le jeu : selon les pixels de texture couverts par un pixel (face vue de biais : plus)
			const cosi = Math.abs(f < 2 ? dx : f < 4 ? dy : dz);
			const lod = sh0 ? Math.min(maxLod, shadow) : Math.min(maxLod, Math.max(0, Math.floor(Math.log2(Math.max(16 * t * pixAng / Math.max(cosi, 0.15), 1)))));
			const Ld = LD[lod], ts = 16 >> lod, tile = TL[id * 6 + f];
			const px = (tile % 16) * ts + Math.min(ts - 1, Math.floor(u * ts)), py = Math.floor(tile / 16) * ts + Math.min(ts - 1, Math.floor(v * ts));
			const o = (py * LW[lod] + px) * 4;
			if (sh0) { trans *= 1 - Ld[o + 3] / 255; if (trans < 0.03) return 1; continue; }
			if (Ld[o + 3] < 128 && kd === K_ALPHA) continue;
			const sh = SHD[id * 12 + (z < zbOf(lx, ly) ? 6 : 0) + f];
			hit.r = Ld[o] * sh; hit.g = Ld[o + 1] * sh; hit.b = Ld[o + 2] * sh; hit.d = t; hit.s = FACES[f].s; hit.t = tile; hit.f = f;
			hit.lr = LIN[Ld[o]]; hit.lg = LIN[Ld[o + 1]]; hit.lb = LIN[Ld[o + 2]]; hit.sh = sh; hit.leaf = leafy[id]; hit.lod = lod;
			hit.x = ox + dx * t; hit.y = oy + dy * t; hit.z = oz + dz * t; hit.cell = (lx + ly * S + z * SS) * 6 + f; hit.u = u; hit.v = v;
			return 1;
		}
	};
	// lumière de la Montre sur le point touché (renderer.js, lux) : ambiance selon la face et l'ombrage du kube (occlusion),
	// soleil selon l'angle et l'ombre portée (rayon vers l'astre, dans la zone de la carte d'ombre du jeu)
	// (ombre : une fois par face de kube dans un pixel, les autres points du pixel sur la même face la reprennent)
	const visMemo = [null, { cell: -1, vis: 1 }, { cell: -1, vis: 1 }, { cell: -1, vis: 1 }, { cell: -1, vis: 1 }];
	// lueur reçue au point touché, par canal (0 lave, 1 Lumière) : chaque coin de la face prend la moyenne des 4 cases devant lui
	// (sans les kubes pleins non éclairés), arrondie à 1/255 comme le sommet envoyé à la carte graphique ; entre les coins, interpolée
	const glowCell = (L, x, y, z) => {
		if (x < 0 || y < 0 || z < 0 || x >= S || y >= S || z >= ZS) return -1;
		const k = x + y * S + z * SS;
		return GL.op[data[k]] && !L[k] ? -1 : L[k];
	};
	// (les 4 coins d'une face ne dépendent que de la case et de la face : gardés pour la dernière face touchée, sans rien allouer ;
	// les rayons d'un même pixel tombent presque toujours sur la même face)
	const gcKey = [-1, -1], gcVal = [new Float64Array(4), new Float64Array(4)];
	const glowAt = (ch, cellIdx, f) => {
		const L = GL.lv[ch];
		if (!L) return 0;
		const F = FACES[f], N = F.n, ta = F.t[0], tb = F.t[1];
		const cx = cellIdx % S, cy = ((cellIdx / S) | 0) % S, cz = (cellIdx / SS) | 0, cv = gcVal[ch], key = cellIdx * 6 + f;
		if (gcKey[ch] !== key) {
			gcKey[ch] = key;
			const ox = cx + N[0], oy = cy + N[1], oz = cz + N[2], lev = ch ? LIGHT_LEVEL : LAVA_LEVEL;
			for (let ca = 0; ca < 2; ca++) for (let cb = 0; cb < 2; cb++) {
				const sa = ca ? 1 : -1, sb = cb ? 1 : -1;
				let sum = 0, cnt = 0;
				// les 4 cases devant le coin (o, o + A, o + B, o + A + B)
				for (let e = 0; e < 4; e++) {
					const da = e & 1 ? sa : 0, db = e & 2 ? sb : 0;
					const X = ox + (ta === 0 ? da : 0) + (tb === 0 ? db : 0), Y = oy + (ta === 1 ? da : 0) + (tb === 1 ? db : 0), Z = oz + (ta === 2 ? da : 0) + (tb === 2 ? db : 0);
					const l = glowCell(L, X, Y, Z);
					if (l >= 0) { sum += l; cnt++; }
				}
				cv[ca * 2 + cb] = cnt ? Math.min(255, Math.round(sum / cnt / lev * 255)) / 255 : 0;
			}
		}
		const pa = ta === 0 ? hit.x - x0 - cx : ta === 1 ? hit.y - y0 - cy : hit.z - cz, pb = tb === 0 ? hit.x - x0 - cx : tb === 1 ? hit.y - y0 - cy : hit.z - cz;
		const fa = Math.min(1, Math.max(0, pa)), fb = Math.min(1, Math.max(0, pb));
		let g = 0;
		for (let ca = 0; ca < 2; ca++) for (let cb = 0; cb < 2; cb++) {
			const w = (ca ? fa : 1 - fa) * (cb ? fb : 1 - fb);
			if (w > 0 && cv[ca * 2 + cb]) g += w * cv[ca * 2 + cb];
		}
		return g;
	};
	let direct = 0;   // soleil direct reçu par le dernier point (sans la part à travers les feuilles) : sunOf
	const sunOf = (q, N, dx, dy, dz) => {
		const P = LX[q], ndl = N[0] * P.dir[0] + N[1] * P.dir[1] + N[2] * P.dir[2];
		direct = 0;
		if (ndl <= 0 && !hit.leaf) return 0;
		let vis = 1;
		const mm = visMemo[q];
		if (mm.cell === hit.cell) vis = mm.vis;
		else if ((hit.x - cam.x) * (hit.x - cam.x) + (hit.y - cam.y) * (hit.y - cam.y) < SHADOW_R * SHADOW_R)
			vis = 1 - cast(hit.x + N[0] * 0.04 + P.dir[0] * 0.02, hit.y + N[1] * 0.04 + P.dir[1] * 0.02, hit.z + N[2] * 0.04 + P.dir[2] * 0.02, P.dir[0], P.dir[1], P.dir[2], SHADOW_R * 1.5, Math.max(2, hit.lod));
		mm.cell = hit.cell; mm.vis = vis;
		let s = Math.max(ndl, 0) * vis;
		direct = s;
		if (hit.leaf) s += 0.18 * vis * (0.4 + 0.6 * Math.max(dx * P.dir[0] + dy * P.dir[1] + dz * P.dir[2], 0));   // à travers les feuilles
		return s;
	};
	for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
		const k = py * W + px, m = ss * ss;
		let nb = 0, nsky = 0, nw = 0, r = 0, g = 0, b = 0, fg = 0, c = -1, tl = -1;
		if (wmark) for (const q of lux) { wGl[q] = 0; wSh[q] = 0; }
		visMemo[1].cell = visMemo[2].cell = visMemo[3].cell = visMemo[4].cell = -1;
		for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
			const nx = ((px + (i + 0.5) / ss) / W) * 2 - 1, ny = 1 - ((py + (j + 0.5) / ss) / H) * 2;
			let dx = Fx + Rx * nx / cam.sx + Ux * ny / cam.sy, dy = Fy + Ry * nx / cam.sx + Uy * ny / cam.sy, dz = Fz + Uz * ny / cam.sy;
			const l = Math.sqrt(dx * dx + dy * dy + dz * dz); dx /= l; dy /= l; dz /= l;
			const kd = cast(cam.x, cam.y, cam.z, dx, dy, dz, maxD, -1);
			if (kd === 0) nsky++;
			else if (kd === 3) {
				nw++;
				// Montre : l'eau reflète le soleil (ou la lune) et reçoit l'ombre des kubes (renderer.js, eau) ; le témoin ne dessine pas
				// l'eau, il note seulement où sont ce reflet et ces ombres, que la comparaison ne juge pas comme le reste de l'eau
				if (wmark) for (const q of lux) {
					const P = LX[q];
					if (!wmark[q]) continue;
					// reflet : le regard renvoyé par une eau plate, près de l'astre (cos > WGLINT)
					if (dx * P.dir[0] + dy * P.dir[1] - dz * P.dir[2] > WGLINT) { wGl[q]++; continue; }
					if (P.dir[2] <= 0.02) continue;   // astre couché : pas d'ombre portée
					const hx = cam.x + dx * wT, hy = cam.y + dy * wT, hz = cam.z + dz * wT;
					if ((hx - cam.x) * (hx - cam.x) + (hy - cam.y) * (hy - cam.y) >= SHADOW_R * SHADOW_R) continue;
					if (cast(hx + P.dir[0] * 0.02, hy + P.dir[1] * 0.02, hz + 0.04 + P.dir[2] * 0.02, P.dir[0], P.dir[1], P.dir[2], SHADOW_R * 1.5, 2) > 0.5) wSh[q]++;
				}
			}
			else if (kd === 1) {
				nb++; r += hit.r; g += hit.g; b += hit.b;
				fg += Math.max(0, Math.min(1, 1 - hit.d * hit.d / fogD2));
				c = c === -1 || c === hit.s ? hit.s : -2;
				tl = tl === -1 || tl === hit.t ? hit.t : -2;
				const N = FACES[hit.f].n, la = (0.55 + 0.45 * N[2]) * Math.min(1, Math.max(0.25, hit.sh * 1.15));
				amb[k * 3] += hit.lr * la; amb[k * 3 + 1] += hit.lg * la; amb[k * 3 + 2] += hit.lb * la;
				const lr = hit.lr, lg = hit.lg, lb = hit.lb;
				// lueur des kubes : orange de la lave, blanc chaud des kubes Lumière ; plus faible sur une face en plein soleil, de jour
				let g0 = 0, g1 = 0;
				if (GL) { const ci = (hit.cell / 6) | 0; g0 = glowAt(0, ci, hit.f); g1 = glowAt(1, ci, hit.f); g0 *= g0 * 2.4; g1 *= g1 * 2.0; }
				for (const q of lux) {
					const sv = sunOf(q, N, dx, dy, dz);
					sun[q][k * 3] += lr * sv; sun[q][k * 3 + 1] += lg * sv; sun[q][k * 3 + 2] += lb * sv;
					if (g0 || g1) {
						const sl = 1 - 0.75 * Math.min(1, direct * 2.5) * (1 - LX[q].night), G = glow[q];
						G[k * 3] += lr * (g0 + g1) * sl; G[k * 3 + 1] += lg * (0.55 * g0 + 0.86 * g1) * sl; G[k * 3 + 2] += lb * (0.2 * g0 + 0.62 * g1) * sl;
					}
				}
			}
		}
		if (nb === m) {
			kind[k] = 1; col[k * 3] = r / m; col[k * 3 + 1] = g / m; col[k * 3 + 2] = b / m; fog[k] = fg / m; cls[k] = c; tiles[k] = tl;
			for (let c3 = 0; c3 < 3; c3++) { amb[k * 3 + c3] /= m; for (const q of lux) { sun[q][k * 3 + c3] /= m; if (glow[q]) glow[q][k * 3 + c3] /= m; } }
		}
		else if (nsky === m) kind[k] = 0;
		else if (nw === m) {
			kind[k] = 3;
			if (wmark) for (const q of lux) if (wmark[q]) wmark[q][k] = wGl[q] ? 2 : wSh[q] * 2 >= m ? 1 : 0;
		}
		else kind[k] = 2;
	}
	// tuiles des kubes à trous (feuillages, herbes) : le témoin les rend moins bien (ce qu'on voit à travers, lumière des
	// feuillages avec la Montre), on les juge avec plus de tolérance
	const alpha = new Set();
	for (const bk of blocks) if (bk && bk.kind === K_ALPHA) { alpha.add(bk.up); alpha.add(bk.down); alpha.add(bk.side); }
	// rayon de vue isolé, pour le contrôle du dessin des textures (detailCheck) : point (nx, ny) de l'image, de -1 à 1. Renvoie le
	// point touché (objet réutilisé : à lire avant le rayon suivant), ou null (ciel, eau, kube à ignorer)
	const probe = (nx, ny) => {
		let dx = Fx + Rx * nx / cam.sx + Ux * ny / cam.sy, dy = Fy + Ry * nx / cam.sx + Uy * ny / cam.sy, dz = Fz + Uz * ny / cam.sy;
		const l = Math.sqrt(dx * dx + dy * dy + dz * dz); dx /= l; dy /= l; dz /= l;
		return cast(cam.x, cam.y, cam.z, dx, dy, dz, maxD, -1) === 1 ? hit : null;
	};
	// soleil (ou lune) de l'éclairage q reçu en un point d'une face f : -1 si la face ne lui fait pas face, sinon la part qui passe
	// (ombre portée, comme sunOf)
	const sunVis = (q, x, y, z, f) => {
		const P = LX[q], N = FACES[f].n;
		if (N[0] * P.dir[0] + N[1] * P.dir[1] + N[2] * P.dir[2] <= 0) return -1;
		if ((x - cam.x) * (x - cam.x) + (y - cam.y) * (y - cam.y) >= SHADOW_R * SHADOW_R) return 1;
		return 1 - cast(x + N[0] * 0.04 + P.dir[0] * 0.02, y + N[1] * 0.04 + P.dir[1] * 0.02, z + N[2] * 0.04 + P.dir[2] * 0.02, P.dir[0], P.dir[1], P.dir[2], SHADOW_R * 1.5, 2);
	};
	// tuiles des feuillages pleins (Feuilles..., ni trous ni transparence) : avec la Montre, ils ondulent et le soleil les traverse
	const leafTiles = new Set();
	for (const bk of blocks) if (bk && leafy[bk.id]) { leafTiles.add(bk.up); leafTiles.add(bk.down); leafTiles.add(bk.side); }
	return { W, H, col, amb, sun, glow, fog, cls, kind, tiles, alpha, cam, probe, sunVis, atlas: levels[0], leafy, leafTiles, LX, wmark };
}

// Ce que le témoin ne dessine pas (autres joueurs, avec une marge pour leur mouvement) : boîtes { x0, y0, z0, x1, y1, z1 } en
// kubes ; les pixels qu'elles couvrent sur la photo sont ignorés (sorte 2). Une boîte toute derrière la caméra ne cache rien ;
// à cheval sur elle, seule sa partie devant compte (coupée au plan proche) ; la caméra dedans : elle cache tout
export function maskBoxes(t, cam, boxes) {
	const { W, H, kind } = t;
	const fx = Math.cos(cam.angle), fy = Math.sin(cam.angle), p = Math.atan(cam.angleZ || 0), cp = Math.cos(p), sp = Math.sin(p);
	const F = [cp * fx, cp * fy, sp], U = [-sp * fx, -sp * fy, cp], R = [-fy, fx, 0];
	const NEAR = 0.05, EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
	let masked = 0;
	for (const bx of boxes) {
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, all = false;
		if (cam.x > bx.x0 && cam.x < bx.x1 && cam.y > bx.y0 && cam.y < bx.y1 && cam.z > bx.z0 && cam.z < bx.z1) all = true;
		else {
			// coins (vus de la caméra : d, et leur distance devant elle : f)
			const d = [], f = [];
			for (let i = 0; i < 8; i++) {
				const v = [(i & 1 ? bx.x1 : bx.x0) - cam.x, (i & 2 ? bx.y1 : bx.y0) - cam.y, (i & 4 ? bx.z1 : bx.z0) - cam.z];
				d.push(v); f.push(v[0] * F[0] + v[1] * F[1] + v[2] * F[2]);
			}
			const put = v => {
				const ff = v[0] * F[0] + v[1] * F[1] + v[2] * F[2];
				const nx = cam.sx * (v[0] * R[0] + v[1] * R[1]) / ff, ny = cam.sy * (v[0] * U[0] + v[1] * U[1] + v[2] * U[2]) / ff;
				const px = (nx + 1) / 2 * W, py = (1 - ny) / 2 * H;
				x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
			};
			for (let i = 0; i < 8; i++) if (f[i] >= NEAR) put(d[i]);
			// arêtes qui traversent le plan proche : là où elles le coupent
			for (const [i, j] of EDGES) if ((f[i] >= NEAR) !== (f[j] >= NEAR)) {
				const k = (NEAR - f[i]) / (f[j] - f[i]);
				put([d[i][0] + (d[j][0] - d[i][0]) * k, d[i][1] + (d[j][1] - d[i][1]) * k, d[i][2] + (d[j][2] - d[i][2]) * k]);
			}
			if (x0 === Infinity) continue;   // toute derrière la caméra
		}
		if (all) { x0 = y0 = 0; x1 = W; y1 = H; }
		if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) continue;   // hors de l'image
		const ax = Math.max(0, Math.floor(x0) - 1), bx2 = Math.min(W - 1, Math.ceil(x1) + 1), ay = Math.max(0, Math.floor(y0) - 1), by2 = Math.min(H - 1, Math.ceil(y1) + 1);
		for (let y = ay; y <= by2; y++) for (let x = ax; x <= bx2; x++) { if (kind[y * W + x] !== 2) masked++; kind[y * W + x] = 2; }
	}
	return masked / (W * H);
}

// ------------------------------------------------------------------ comparaison
// img : { w, h, data RGBA } (la photo reçue, décodée), réduite à la taille du témoin par moyenne
export function shrink(img, W, H) {
	const out = new Float32Array(W * H * 3);
	for (let y = 0; y < H; y++) {
		const ya = Math.floor(y * img.h / H), yb = Math.max(ya + 1, Math.floor((y + 1) * img.h / H));
		for (let x = 0; x < W; x++) {
			const xa = Math.floor(x * img.w / W), xb = Math.max(xa + 1, Math.floor((x + 1) * img.w / W));
			let r = 0, g = 0, b = 0, n = 0;
			for (let v = ya; v < yb; v++) for (let u = xa; u < xb; u++) { const o = (v * img.w + u) * 4; r += img.data[o]; g += img.data[o + 1]; b += img.data[o + 2]; n++; }
			const k = (y * W + x) * 3;
			out[k] = r / n; out[k + 1] = g / n; out[k + 2] = b / n;
		}
	}
	return out;
}
// médiane (l'élément du milieu, comme un tri) par sélection : sans trier tout le tableau
const median = a => {
	const n = a.length;
	if (!n) return NaN;
	// (valeurs non définies : rangées à la fin, comme le tri)
	const s = new Float64Array(n), k = n >> 1;
	let m = 0;
	for (let i = 0; i < n; i++) if (a[i] === a[i]) s[m++] = a[i];
	if (k >= m) return NaN;
	let lo = 0, hi = m - 1;
	while (lo < hi) {
		const pv = s[(lo + hi) >> 1];
		let i = lo, j = hi;
		while (i <= j) {
			while (s[i] < pv) i++;
			while (s[j] > pv) j--;
			if (i <= j) { const t = s[i]; s[i] = s[j]; s[j] = t; i++; j--; }
		}
		if (k <= j) hi = j; else if (k >= i) lo = i; else break;
	}
	return s[k];
};


// Montre : courbe de tons (ACES, renderer.js) puis couleurs d'écran (puissance 1 / 2,2), saturation (réglage « Couleurs ») et
// bords assombris (vignette) dans la passe finale (FX_FS)
const aces = x => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
// couleur d'écran d'une lumière x (déjà exposée) : aces puis gamma ; table indexée par la racine de x (précise près du noir),
// au-delà de ACES_MAX, aces vaut 1
const ACES_MAX = 7.3, DISP_N = 2048, DISP = new Float32Array(DISP_N + 2);
for (let i = 0; i <= DISP_N + 1; i++) { const u = i / DISP_N; DISP[i] = Math.pow(aces(u * u * ACES_MAX), 1 / 2.2); }
const dispOf = x => {
	if (x <= 0) return 0;
	if (x >= ACES_MAX) return 1;
	const u = Math.sqrt(x / ACES_MAX) * DISP_N, i = u | 0;
	return DISP[i] + (DISP[i + 1] - DISP[i]) * (u - i);
};
const acesInv = y => { y = Math.min(Math.max(y, 0), 0.985); const a = 2.43 * y - 2.51, b = 0.59 * y - 0.03, c = 0.14 * y; return (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a); };
// l'inverse pour une couleur d'écran y (0 à 1) : acesInv(y ^ 2,2), en table (négative : NaN, comme le calcul direct)
const UNDISP_N = 4096, UNDISP = Float64Array.from({ length: UNDISP_N + 2 }, (_, i) => acesInv(Math.min(1, i / UNDISP_N) ** 2.2));
const undispOf = y => {
	if (!(y >= 0)) return NaN;
	if (y >= 1) return UNDISP[UNDISP_N];
	const u = y * UNDISP_N, i = u | 0;
	return UNDISP[i] + (UNDISP[i + 1] - UNDISP[i]) * (u - i);
};
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
// halo de la Montre pour chaque pixel du témoin (BLOOM_FS, rayons en pixels d'une image de 300 de haut, ramenés au témoin) :
// 24 points en spirale dans un disque, la part au-dessus du seuil ; petit halo (7, seuil 0,8) et grand halo teinté (22, seuil
// 0,72, plus fort la nuit). Image source : la photo, vignette et couleurs défaites (sat : réglage « Couleurs »)
const SPIRAL = Array.from({ length: 24 }, (_, i) => { const a = i * 2.39996, r = Math.sqrt((i + 0.5) / 24); return [Math.cos(a) * r, Math.sin(a) * r]; });
function bloomOf(t, P, vig, sat, night) {
	const { W, H } = t, n = W * H, Sg = Math.max(1.06 * sat, 0.2);
	// part au-dessus de chaque seuil (e1 : 0,8, e2 : 0,72), une fois par pixel ; carrés de 8 x 8 qui en ont
	const e1 = new Float32Array(n * 3), e2 = new Float32Array(n * 3), CW = (W + 7) >> 3, CH = (H + 7) >> 3, hot = new Uint8Array(CW * CH);
	let bright = false;
	for (let k = 0; k < n; k++) {
		const v = vig[k], r = P[k * 3] / 255 / v, g = P[k * 3 + 1] / 255 / v, b = P[k * 3 + 2] / 255 / v, lu = luma(r, g, b);
		const s0 = lu + (r - lu) / Sg, s1 = lu + (g - lu) / Sg, s2 = lu + (b - lu) / Sg;
		if (s0 > 0.72 || s1 > 0.72 || s2 > 0.72) {
			bright = true; hot[((k % W) >> 3) + (((k / W) | 0) >> 3) * CW] = 1;
			e2[k * 3] = Math.max(s0 - 0.72, 0); e2[k * 3 + 1] = Math.max(s1 - 0.72, 0); e2[k * 3 + 2] = Math.max(s2 - 0.72, 0);
			e1[k * 3] = Math.max(s0 - 0.8, 0); e1[k * 3 + 1] = Math.max(s1 - 0.8, 0); e1[k * 3 + 2] = Math.max(s2 - 0.8, 0);
		}
	}
	if (!bright) return null;
	const S = H / 300, r1 = 7 * S, r2 = 22 * S, w2 = 0.45 * (0.3 + 0.7 * night), T0 = 0.9 * w2, T1 = 0.7 * w2, T2 = 0.45 * w2;
	// décalages entiers des 24 points (x entier : arrondir x + c revient à x + arrondi de c)
	const o1x = SPIRAL.map(([c]) => Math.round(c * r1)), o1y = SPIRAL.map(([, c]) => Math.round(c * r1));
	const o2x = SPIRAL.map(([c]) => Math.round(c * r2)), o2y = SPIRAL.map(([, c]) => Math.round(c * r2));
	// un pixel loin de tout carré clair ne reçoit rien (ses points sont tous à moins de r2 de lui, bords compris) : sauté
	const reach = Math.ceil((Math.ceil(r2) + 1) / 8), near = new Uint8Array(CW * CH);
	for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) if (hot[cx + cy * CW])
		for (let j = Math.max(0, cy - reach); j <= Math.min(CH - 1, cy + reach); j++) for (let i = Math.max(0, cx - reach); i <= Math.min(CW - 1, cx + reach); i++) near[i + j * CW] = 1;
	const out = new Float32Array(n * 3), cl = (v, m) => v < 0 ? 0 : v > m ? m : v;
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		if (!near[(x >> 3) + (y >> 3) * CW]) continue;
		let a0 = 0, a1 = 0, a2 = 0, b0 = 0, b1 = 0, b2 = 0;
		for (let i = 0; i < 24; i++) {
			let q = (cl(y + o1y[i], H - 1) * W + cl(x + o1x[i], W - 1)) * 3;
			a0 += e1[q]; a1 += e1[q + 1]; a2 += e1[q + 2];
			q = (cl(y + o2y[i], H - 1) * W + cl(x + o2x[i], W - 1)) * 3;
			b0 += e2[q]; b1 += e2[q + 1]; b2 += e2[q + 2];
		}
		const k = (y * W + x) * 3;
		out[k] = (a0 * 0.55 + b0 * T0) / 24; out[k + 1] = (a1 * 0.55 + b1 * T1) / 24; out[k + 2] = (a2 * 0.55 + b2 * T2) / 24;
	}
	return out;
}
const vignette = (u, v) => 1 - 0.32 * ((u - 0.5) ** 2 + (v - 0.5) ** 2) * 2.2;

// Ciel de la photo Q, ligne par ligne (il est en dégradé) : { rows, med } ; une ligne sans assez de ciel prend la médiane
function skyRows(W, H, kind, Q) {
	const all = [[], [], []], rows = [];
	for (let y = 0; y < H; y++) {
		const row = [[], [], []];
		for (let x = 0; x < W; x++) { const k = y * W + x; if (kind[k] === 0) for (let c = 0; c < 3; c++) { row[c].push(Q[k * 3 + c]); all[c].push(Q[k * 3 + c]); } }
		rows.push(row[0].length >= 4 ? row.map(median) : null);
	}
	const med = all[0].length >= 20 ? all.map(median) : [153, 191, 229];
	for (let y = 0; y < H; y++) if (!rows[y]) rows[y] = med;
	return { rows, med };
}
// Lecture sans Montre : couleur = texture x ombrage du kube, directement en couleurs d'écran ; la lumière (blanche) est estimée.
// Le brouillard est d'abord retiré de la photo : le jeu fond chaque kube dans le ciel derrière lui (part 1 - fog). Même léger, ce
// voile bleuté faussait la teinte des textures presque sans bleu (l'Or au loin, retenu « textures différentes »)
function prepBase(t, P) {
	const { W, H, kind, fog } = t, sky = skyRows(W, H, kind, P).rows, Pl = new Float32Array(P.length);
	for (let k = 0; k < W * H; k++) {
		const f = fog[k], s = sky[(k / W) | 0];
		for (let c = 0; c < 3; c++) Pl[k * 3 + c] = kind[k] === 1 && f > 0 && f < 1 ? Math.max(0, (P[k * 3 + c] - (1 - f) * s[c]) / f) : P[k * 3 + c];
	}
	return { name: 'base', Pl, El: t.col, off: 16, perClass: true, display: (k, lin, out) => { out[0] = lin[0]; out[1] = lin[1]; out[2] = lin[2]; } };
}
// Lecture Montre, éclairage q (1 jour, 2 crépuscule, 3 nuit) : tout est connu sauf les réglages du joueur, estimés ici en essayant
// des valeurs (couleurs s, part du soleil r, puis luminosité a, la médiane des rapports) : la photo, ramenée en lumière brute
// (vignette, saturation, courbe défaites), doit valoir a x (ambiance + r x soleil) pour chaque pixel.
// decl : réglages « Lumière » envoyés par le jeu avec la photo { exp, sun, amb, sat } (sinon : estimés)
function prepLux(t, P, q, tune, decl) {
	const { W, H, kind, fog, cls, tiles, alpha, amb, sun } = t, n = W * H, L = (t.LX || LUX)[q];
	const ambC = L.amb, sunC = L.sunCol.map(v => v * L.sun);
	// lueur des kubes : ajoutée à la lumière (a la multiplie, et a contient le réglage « Ombres », que la lueur ne suit pas)
	const Gq = t.glow && t.glow[q], gw = decl ? 1 / decl.amb : 1;
	const ambOf = (k, c) => ambC[c] * amb[k * 3 + c] + (Gq ? gw * Gq[k * 3 + c] : 0);
	const vig = new Float32Array(n);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) vig[y * W + x] = vignette((x + 0.5) / W, 1 - (y + 0.5) / H);
	// pixels pour l'estimation : kubes proches, une face, pas à trous, pas saturés (au plus 2 000, répartis)
	// (peu de kubes proches : on prend aussi les plus lointains, le brouillard y fausse un peu la mesure)
	let pick = [];
	// (vue pleine de feuillages : eux aussi, en dernier)
	for (const [fmin, holes] of [[0.85, false], [0.6, false], [0.35, false], [0.35, true]]) {
		pick = [];
		for (let k = 0; k < n; k++) if (kind[k] === 1 && fog[k] >= fmin && cls[k] >= 0 && tiles[k] >= 0 && (holes || !alpha.has(tiles[k])) && P[k * 3] < 250 && P[k * 3 + 1] < 250 && P[k * 3 + 2] < 250) pick.push(k);
		if (pick.length >= 200) break;
	}
	const step = Math.max(1, Math.ceil(pick.length / 2000)), K = pick.filter((_, i) => i % step === 0);
	// halo de la Montre (renderer.js, BLOOM_FS) : ajouté à l'image, en couleurs d'écran, autour de ce qui est très clair (la lave, les
	// kubes Lumière, l'astre…). Estimé d'après la photo elle-même (ses pixels clairs, vignette et couleurs défaites) : retiré de la
	// photo avant d'en lire la lumière, ajouté à l'image attendue. bl : null s'il n'y a rien d'assez clair
	const bl = bloomOf(t, P, vig, decl ? Math.max(decl.sat, 0.02) : 1, L.night);
	const lin = (k, s, out) => {
		const v = vig[k], r = P[k * 3] / 255 / v, g = P[k * 3 + 1] / 255 / v, b = P[k * 3 + 2] / 255 / v, lu = luma(r, g, b), f = 1 / Math.max(1.06 * s, 0.05);
		const h0 = bl ? bl[k * 3] : 0, h1 = bl ? bl[k * 3 + 1] : 0, h2 = bl ? bl[k * 3 + 2] : 0;
		out[0] = undispOf(lu + (r - lu) * f - h0); out[1] = undispOf(lu + (g - lu) * f - h1); out[2] = undispOf(lu + (b - lu) * f - h2);
	};
	const off = 0.01, tmp = [0, 0, 0], nK = K.length * 3;
	// photo « défaite » des pixels choisis, une fois par réglage des couleurs essayé ; ambiance et soleil attendus, une fois
	const linK = new Map(), Am = new Float64Array(nK), Su = new Float64Array(nK);
	K.forEach((k, i) => { for (let c = 0; c < 3; c++) { Am[i * 3 + c] = ambOf(k, c); Su[i * 3 + c] = sunC[c] * sun[q][k * 3 + c]; } });
	const linOf = s => {
		let L = linK.get(s);
		if (!L) { L = new Float64Array(nK); K.forEach((k, i) => { lin(k, s, tmp); L[i * 3] = tmp[0]; L[i * 3 + 1] = tmp[1]; L[i * 3 + 2] = tmp[2]; }); linK.set(s, L); }
		return L;
	};
	const ratio = new Float64Array(nK), err = new Float64Array(nK);
	const fit = (s, r) => {
		const Ls = linOf(s);
		let nr = 0;
		for (let i = 0; i < nK; i++) { const D = Am[i] + r * Su[i]; if (D > 1e-4) ratio[nr++] = Ls[i] / D; }
		const a = median(ratio.subarray(0, nr)) || 1;
		for (let i = 0; i < nK; i++) err[i] = Math.abs(Math.log((Ls[i] + off) / (a * (Am[i] + r * Su[i]) + off)));
		return { s, r, a, err: median(err) };
	};
	let best = { err: Infinity, s: 1, r: 1, a: 1 };
	if (decl) {
		// réglages connus : couleurs et part du soleil fixées ; la luminosité est mesurée (elle doit rester proche de celle envoyée)
		const sv = Math.max(decl.sat, 0.02), rv = decl.sun / decl.amb;
		best = K.length >= 20 ? fit(sv, rv) : { s: sv, r: rv, a: L.exp * decl.exp * decl.amb, err: NaN };
		best.aDecl = L.exp * decl.exp * decl.amb;
	} else if (K.length >= 20) {
		const S1 = [0.06, 0.12, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2], R1 = [0, 0.05, 0.15, 0.3, 0.5, 0.75, 1, 1.4, 2, 3.5, 6, 12];
		const tryIt = (s, r) => { const f = fit(s, r); if (f.err < best.err) best = f; };
		for (const s of S1) tryIt(s, 1);
		for (const r of R1) tryIt(best.s, r);
		for (const s of [best.s * 0.85, best.s * 0.93, best.s * 1.07, best.s * 1.15]) if (s <= 2.1) tryIt(s, best.r);
		for (const r of best.r ? [best.r * 0.8, best.r * 0.9, best.r * 1.1, best.r * 1.25] : [0.02]) tryIt(best.s, r);
	}
	const { s, r, a } = best;
	const Pl = new Float32Array(n * 3), El = new Float32Array(n * 3);
	for (let k = 0; k < n; k++) {
		lin(k, s, tmp); Pl[k * 3] = tmp[0]; Pl[k * 3 + 1] = tmp[1]; Pl[k * 3 + 2] = tmp[2];
		if (kind[k] === 1) for (let c = 0; c < 3; c++) El[k * 3 + c] = a * (ambOf(k, c) + r * sunC[c] * sun[q][k * 3 + c]);
	}
	const display = (k, v, out) => {
		let x0 = dispOf(v[0]), x1 = dispOf(v[1]), x2 = dispOf(v[2]);
		if (bl) { x0 += bl[k * 3]; x1 += bl[k * 3 + 1]; x2 += bl[k * 3 + 2]; }
		const lu = luma(x0, x1, x2), sat = 1.06 * s, vk = vig[k] * 255;
		out[0] = Math.max(0, Math.min(255, (lu + (x0 - lu) * sat) * vk)); out[1] = Math.max(0, Math.min(255, (lu + (x1 - lu) * sat) * vk)); out[2] = Math.max(0, Math.min(255, (lu + (x2 - lu) * sat) * vk));
	};
	// couleurs presque éteintes (réglage « Couleurs » au plus bas) : la teinte ne prouve plus rien, seule la clarté compte
	// ciel de la Montre, réglages connus : chaque pixel de ciel doit être le ciel du jeu dans cette direction (dégradé, halo de
	// l'astre), plus ou moins couvert de nuages (couleur connue, part du bruit inconnue), plus les rayons de l'astre (renderer.js :
	// skyDir, FX_FS). skyBad(k) : vrai si le pixel ne peut pas en venir
	let skyBad = null;
	const Sg = 1.06 * (decl ? decl.sat : 1);
	if (decl && Sg >= 0.2) {
		const cam = t.cam, sunCol = L.sunCol.map(v => v * L.sun * decl.sun), ex = L.exp * decl.exp, nt = L.night, D = L.dir;
		const fxc = Math.cos(cam.angle), fyc = Math.sin(cam.angle), pa = Math.atan(cam.angleZ || 0), cp = Math.cos(pa), sp = Math.sin(pa);
		const sl = Math.hypot(...sunCol) || 1, G = sunCol.map(v => v / sl);
		const G0 = G[0], G1 = G[1], G2 = G[2], CM = [0.7, 0.85, 1, 1.15];
		const S0 = [0, 0, 0], C0 = [0, 0, 0], fpx = [0, 0, 0], fex = [0, 0, 0];
		const featS = (r, g, b, o) => { const Lm = (r + g + b) / 3, d = Math.max(Lm, 24); o[0] = Lm; o[1] = (r - g) / d; o[2] = ((r + g) / 2 - b) / d; };
		skyBad = (k, tc, td) => {
			const x = k % W, y = (k / W) | 0, nx = (x + 0.5) / W * 2 - 1, ny = 1 - (y + 0.5) / H * 2;
			let dx = cp * fxc - fyc * nx / cam.sx - sp * fxc * ny / cam.sy, dy = cp * fyc + fxc * nx / cam.sx - sp * fyc * ny / cam.sy, dz = sp + cp * ny / cam.sy;
			const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
			const h = Math.min(1, Math.max(-0.2, dz)), sm = (q => q * q * (3 - 2 * q))(Math.min(1, Math.max(0, (h + 0.02) / 0.42)));
			const sd = Math.max(dx * D[0] + dy * D[1] + dz * D[2], 0), halo = Math.pow(sd, 12) * (0.25 - nt * 0.2) + Math.pow(sd, 400 + nt * 1200) * (3 + nt * 6);
			const lit = 0.55 + 0.45 * sd;
			for (let c = 0; c < 3; c++) {
				S0[c] = L.hor[c] + (L.top[c] - L.hor[c]) * sm + sunCol[c] * halo;
				C0[c] = ((L.hor[c] * 0.9 + 0.25 * (1 - nt)) * 0.55 + sunCol[c] * 0.5 * 0.45) * lit;
			}
			// photo : vignette et saturation défaites (couleurs d'écran, avant la passe finale)
			const v0 = vig[k], r0 = P[k * 3] / 255 / v0, g0 = P[k * 3 + 1] / 255 / v0, b0 = P[k * 3 + 2] / 255 / v0, lu = luma(r0, g0, b0);
			const D0 = lu + (r0 - lu) / Sg - (bl ? bl[k * 3] : 0), D1 = lu + (g0 - lu) / Sg - (bl ? bl[k * 3 + 1] : 0), D2 = lu + (b0 - lu) / Sg - (bl ? bl[k * 3 + 2] : 0);
			// nuages : couverture 0 à 0,9, clarté 0,7 à 1,15 (seulement au-dessus de l'horizon) ; rayons : ajout de la teinte de l'astre
			let best = Infinity, b0r = 0, b0g = 0, b0b = 0;
			const covMax = dz > 0.01 ? 0.9 * Math.min(1, Math.max(0, (dz - 0.01) / 0.17)) : 0;
			const s0 = S0[0] * ex, s1 = S0[1] * ex, s2 = S0[2] * ex, c0 = C0[0] * ex, c1 = C0[1] * ex, c2 = C0[2] * ex;
			for (let vi = 0; vi <= 9; vi++) {
				const v = covMax * vi / 9;
				for (let mi = v ? 0 : 2; mi < 4; mi++) {
					const vm = v * CM[mi];
					const p0 = dispOf(s0 * (1 - v) + vm * c0), p1 = dispOf(s1 * (1 - v) + vm * c1), p2 = dispOf(s2 * (1 - v) + vm * c2);
					const w = Math.min(0.3, Math.max(0, (D0 - p0) * G0 + (D1 - p1) * G1 + (D2 - p2) * G2));
					const e0 = D0 - p0 - w * G0, e1 = D1 - p1 - w * G1, e2 = D2 - p2 - w * G2, e = e0 * e0 + e1 * e1 + e2 * e2;
					if (e < best) { best = e; b0r = p0 + w * G0; b0g = p1 + w * G1; b0b = p2 + w * G2; }
					if (!v) break;
				}
			}
			// comparé comme les autres pixels : teinte et clarté (le sombre, mal mesuré, a plus de tolérance)
			featS(D0 * 255, D1 * 255, D2 * 255, fpx); featS(b0r * 255, b0g * 255, b0b * 255, fex);
			const kd = Math.max(1, 60 / (Math.min(fpx[0], fex[0]) + 10));
			return Math.hypot(fpx[1] - fex[1], fpx[2] - fex[2]) > tc * kd || Math.abs(Math.log((fpx[0] + 10) / (fex[0] + 10))) > td;
		};
	}
	// photo sans la vignette (ciel, eau : comparés d'un bout à l'autre de la ligne)
	const Pv = new Float32Array(n * 3);
	for (let k = 0; k < n * 3; k++) Pv[k] = Math.min(255, P[k] / vig[(k / 3) | 0]);
	return { name: 'lux' + q, Pl, El, off, perClass: false, display, Pv, vig, skyBad, knownLight: !!decl, aRatio: best.aDecl ? best.a / best.aDecl : null, noHue: s < 0.35, fit: { s: +s.toFixed(2), r: +r.toFixed(2), a: +a.toFixed(3), err: +best.err.toFixed(3), ...(best.aDecl ? { ad: +best.aDecl.toFixed(3) } : {}) } };
}

// réglages de la comparaison. Écarts en logarithmes (0,3 : ~35 %)
export const TUNE = {
	near: 0.85,                       // pixels assez proches (peu de brouillard) pour mesurer la lumière
	minCount: 0.12,                   // part minimale de pixels de kubes pour juger les textures (sinon « incomplet »)
	tileMin: 20,                      // pixels pour mesurer la lumière sur une texture
	tileFake: 60,                     // pixels pour accuser une texture
	tileChroma: 0.3, tileLum: 1,      // écart de teinte, de clarté (ombres : large), d'une texture à la lumière des autres
	fakeShare: 0.02,                  // part des pixels de kubes couverte par des textures qui ne suivent pas la lumière
	light: [[-0.1, 0.1], [-0.1, 0.1]],    // teinte possible de la lumière restante (log r/g, log g/b) : blanche (brouillard retiré : ±0,05 au plus sur les vraies photos)
	chroma: 0.3, lum: 1.6, dark: 60,  // tolérances d'un pixel de kube (en regardant ses 8 voisins) : teinte, clarté, sombre
	alphaPix: 1,                      // teinte d'un pixel de feuillage : tolérance multipliée (Montre : voir plus bas)
	// ciel et eau, par rapport à leur ligne : nettement plus sombre (un encadré collé), ou d'une autre teinte (aller vers le gris
	// ou le blanc est permis : nuages, soleil, lune et leurs reflets)
	skyChroma: 0.3, skyDark: 0.35,
	waterChroma: 0.4, waterDark: 0.5,
	frac: 0.15, pixMin: 0.15,         // part de pixels de kubes qui ne collent pas (jugée s'il y en a assez)
	lcMin: -0.15,                     // sans Montre : lumière d'une orientation de face, au plus 14 % sous celle du témoin
	blob: 0.02,                       // plus grande tache qui ne colle pas, en part de toute l'image (collage, retouche)
	// lectures essayées : la Montre (lux1 à lux4) seulement si le joueur l'a (le serveur le sait) ; lux4 (temps réel) : seulement
	// avec l'instant de la photo (renderTemoin, rt)
	models: ['base', 'lux1', 'lux2', 'lux3', 'lux4'],
	// avec la Montre, les feuillages laissent passer le soleil : le témoin les rend moins bien
	// (et la lumière restante, les textures : la lumière calculée n'est pas parfaite, occlusion des coins non comprise)
	lux1: null, lux2: null, lux3: null, lux4: null,
};
TUNE.lux1 = TUNE.lux2 = TUNE.lux3 = TUNE.lux4 = { alphaPix: 2, light: [[-0.45, 0.3], [-0.55, 0.3]], tileChroma: 0.5, tileRef0: 1, tileLum: 1.3, skyGrey: 0.6, skyModelChroma: 0.25, skyModelLum: 0.35,
	aMin: 0.45, aMax: 2.5, leafChroma: 1.3 };   // luminosité mesurée : de 0,45 à 2,5 fois celle des réglages du joueur
// dessin des textures (detailCheck) : écart toléré entre les rapports de clarté (log) ; contraste minimal d'une paire jugée
TUNE.detailErr = 0.35; TUNE.detailContrast = 0.12;
// kubes jugés : un texel d'au moins detailPx pixels de la photo lue ; point à au moins detailMargin texel des bords (en plus du
// demi-pixel) ; au plus detailRays rayons. Sans Montre : detailPx0, detailMargin0 (plus petits, essayés : rien de plus attrapé)
TUNE.detailPx = 2.5; TUNE.detailMargin = 0.12; TUNE.detailPx0 = 2.5; TUNE.detailMargin0 = 0.12; TUNE.detailRays = 12000;
// une texture est accusée avec au moins 15 paires jugées, dont au moins 5 et 15 % qui ne collent pas (vraies photos : 0,7 % au pire)
TUNE.detailPairs = 15; TUNE.detailBadMin = 5; TUNE.detailFrac = 0.15;
// « dans le doute » : une photo qui passe, mais plus avec toutes les tolérances resserrées de 15 %, est retenue elle aussi pour
// la modération (sans être accusée). Banc : ~1 % des vraies photos ; collages et textures truquées nettement mieux attrapés
TUNE.doubt = 0.85;
// toutes les tolérances resserrées (k < 1)
export function strictTune(tune, k) {
	const tight = src => {
		const o = { ...src };
		for (const n of ['frac', 'blob', 'fakeShare', 'tileChroma', 'tileLum', 'chroma', 'lum', 'skyChroma', 'skyDark', 'waterChroma', 'waterDark', 'skyModelChroma', 'skyModelLum', 'detailFrac']) if (typeof o[n] === 'number') o[n] *= k;
		if (o.light) o.light = o.light.map(r => r.map(v => v * k));
		if (o.aMin) o.aMin = Math.pow(o.aMin, k);
		if (o.aMax) o.aMax = Math.pow(o.aMax, k);
		if (o.lcMin) o.lcMin *= k;
		return o;
	};
	const out = tight(tune);
	for (const q of ['lux1', 'lux2', 'lux3', 'lux4']) if (tune[q]) out[q] = tight(tune[q]);
	return out;
}

// ------------------------------------------------------------------ dessin des textures
// La comparaison (comparePhoto) ne voit que la couleur des textures : l'image témoin est petite. Une texture remplacée par une
// autre de même couleur, mais d'un autre dessin, y passe. Ici, sur les kubes proches (un texel y fait plusieurs pixels de la
// photo), le dessin est vérifié : le jeu lit ses textures texel par texel (renderer.js, texelFetch), sans flou, et deux texels
// voisins d'une même face reçoivent presque la même lumière. Le rapport de leurs clartés sur la photo est donc celui de la
// texture, quelle que soit la lumière. Rayons lancés seulement là, sur la photo lue en plus grand (img : { w, h, data RGBA }).
// fx : éclairage de la Montre (0 sans) ; decl : réglages « Lumière » du joueur (couleurs) ; P : la photo réduite (halo)
// Renvoie { pairs, bad, frac, tiles: [{ tile, pairs, bad }] } : paires de texels jugées (assez contrastées), celles qui ne collent pas
export function detailCheck(t, img, P, fx, decl, tune = TUNE) {
	const { W, H, kind, tiles, alpha, fog, cam, probe, atlas } = t, sw = img.w, sh = img.h, D = img.data;
	const L = fx ? (t.LX || LUX)[fx] : null, sat = fx ? Math.max(1.06 * (decl ? decl.sat : 1), 0.05) : 1;
	if (fx && sat < 0.35) return null;   // couleurs presque coupées : clarté de la photo trop instable
	// halo de la Montre (bloomOf) : là où il y en a, pas de mesure
	let vig = null, bl = null;
	if (fx) {
		vig = new Float32Array(W * H);
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) vig[y * W + x] = vignette((x + 0.5) / W, 1 - (y + 0.5) / H);
		bl = bloomOf(t, P, vig, decl ? Math.max(decl.sat, 0.02) : 1, L.night);
	}
	// clarté d'un pixel de la photo, comme le jeu la calcule avant l'écran : sans Montre, en couleurs d'écran (texture x ombrage) ;
	// avec, en lumière brute (vignette, couleurs, courbe défaites)
	const photoLum = (x, y) => {
		const o = (y * sw + x) * 4;
		if (!fx) return luma(D[o], D[o + 1], D[o + 2]) / 255;
		const v = vignette((x + 0.5) / sw, 1 - (y + 0.5) / sh), r = D[o] / 255 / v, g = D[o + 1] / 255 / v, b = D[o + 2] / 255 / v, lu = luma(r, g, b);
		return luma(undispOf(lu + (r - lu) / sat), undispOf(lu + (g - lu) / sat), undispOf(lu + (b - lu) / sat));
	};
	const AD = atlas.data, AW = atlas.w;
	const texLum = (tile, ix, iy) => {
		const o = (((tile >> 4) * 16 + iy) * AW + (tile & 15) * 16 + ix) * 4;
		return fx ? luma(LIN[AD[o]], LIN[AD[o + 1]], LIN[AD[o + 2]]) : luma(AD[o], AD[o + 1], AD[o + 2]) / 255;
	};
	// kubes assez proches : un texel fait au moins ~2,5 pixels de la photo lue (de face ; de biais, la marge aux bords le règle)
	const pxPerKube = cam.sx * sw / 2, dMax = pxPerKube / 16 / (fx ? tune.detailPx : tune.detailPx0);
	const fogMin = 1 - dMax * dMax / FOG_D2;
	// pixels de la photo à sonder : un sur deux en x et en y, sous les pixels témoin proches d'une seule texture, ni à trous ni
	// dans le halo ; au plus ~12 000 rayons (sinon un sur trois, quatre...)
	const cand = [];
	for (let k = 0; k < W * H; k++) if (kind[k] === 1 && fog[k] >= fogMin && tiles[k] >= 0 && !alpha.has(tiles[k]) && !(bl && bl[k * 3] + bl[k * 3 + 1] > 0.01)) cand.push(k);
	if (!cand.length) return { pairs: 0, bad: 0, frac: 0, tiles: [] };
	const fx2 = sw / W, fy2 = sh / H;
	let step = fx ? 2 : 1;
	while (cand.length * (fx2 / step) * (fy2 / step) > tune.detailRays) step++;
	// texels vus : clé (case, face, texel) -> somme des clartés de la photo, nombre ; seulement les points bien dans le texel
	const seen = new Map();
	for (const k of cand) {
		const x0 = Math.floor((k % W) * fx2), x1 = Math.floor(((k % W) + 1) * fx2), y0 = Math.floor(((k / W) | 0) * fy2), y1 = Math.floor((((k / W) | 0) + 1) * fy2);
		for (let y = y0 + (y0 % step ? step - y0 % step : 0); y < y1; y += step) for (let x = x0 + (x0 % step ? step - x0 % step : 0); x < x1; x += step) {
			const h = probe(((x + 0.5) / sw) * 2 - 1, 1 - ((y + 0.5) / sh) * 2);
			if (!h || h.t !== tiles[k]) continue;
			// taille d'un pixel de la photo en texels, à cette distance (de biais : plus) ; le point doit être à plus d'un demi-pixel
			// (et d'un peu de marge, pour le placement de la caméra) des bords du texel
			const cosi = Math.abs(FACES[h.f].n[0] * (h.x - cam.x) + FACES[h.f].n[1] * (h.y - cam.y) + FACES[h.f].n[2] * (h.z - cam.z)) / Math.max(h.d, 1e-6);
			const pix = 16 * h.d / pxPerKube / Math.max(cosi, 0.2), m = 0.5 * pix + (fx ? tune.detailMargin : tune.detailMargin0);
			const U = h.u * 16, V = h.v * 16, iu = Math.min(15, Math.floor(U)), iv = Math.min(15, Math.floor(V));
			if (U - iu < m || iu + 1 - U < m || V - iv < m || iv + 1 - V < m) continue;
			// (Montre : les feuillages ondulent, pas jugés)
			if (fx && h.leaf) continue;
			const key = (h.cell * 16 + iv) * 16 + iu;
			let e = seen.get(key);
			if (!e) seen.set(key, e = { s: 0, sd: 0, n: 0, tile: h.t, cell: h.cell, iu, iv, x: h.x, y: h.y, z: h.z, f: h.f, vis: NaN });
			const o = (y * sw + x) * 4;
			e.s += photoLum(x, y); e.sd += luma(D[o], D[o + 1], D[o + 2]); e.n++;
		}
	}
	// paires de texels d'une même face, à 3 texels l'un de l'autre au plus : rapport de clarté de la photo contre celui de la texture
	const byFace = new Map();
	for (const e of seen.values()) { let a = byFace.get(e.cell); if (!a) byFace.set(e.cell, a = []); a.push(e); }
	// soleil sur un texel (Montre) : -1 face qui ne lui fait pas face, 1 plein soleil, 0 ombre, 2 entre les deux. Les ombres du
	// jeu sont adoucies (carte d'ombre filtrée) : le texel et 4 points à 0,25 kube autour de lui doivent tous être au soleil, ou
	// tous à l'ombre. Au plus ~2 000 texels examinés (au-delà : 2, pas jugés)
	let visBudget = 2000;
	const visOf = e => (e.vis = visOf0(e));
	const visOf0 = e => {
		const F = FACES[e.f], ta = F.t[0], tb = F.t[1], p = [e.x, e.y, e.z];
		const v0 = t.sunVis(fx, p[0], p[1], p[2], e.f);
		if (v0 === -1) return -1;
		if (v0 > 0.001 && v0 < 0.999) return 2;
		if (visBudget-- <= 0) return 2;
		for (const [da, db] of [[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]]) {
			const q = p.slice(); q[ta] += da; q[tb] += db;
			const v = t.sunVis(fx, q[0], q[1], q[2], e.f);
			if (v0 >= 0.999 ? v < 0.999 : v > 0.001) return 2;
		}
		return v0 >= 0.999 ? 1 : 0;
	};
	const tl = new Map(), off = fx ? 0.004 : 0.02, lim = tune.detailErr, minC = tune.detailContrast;
	let pairs = 0, bad = 0;
	for (const face of byFace.values()) {
		// Montre : le soleil passe par les trous des feuillages (ombre mouchetée, que le jeu adoucit) : une face est jugée par
		// morceaux, ses texels hors du soleil, en plein soleil, ou à l'ombre complète ; ceux qui sont entre les deux sont laissés.
		// Et les texels trop sombres sur la photo (sa compression y pèse trop)
		const groups = new Map();
		for (const e of face) {
			if (e.sd / e.n < (fx ? 40 : 20)) continue;
			const g = fx ? visOf(e) : 0;
			if (g === 2) continue;
			let a = groups.get(g); if (!a) groups.set(g, a = []); a.push(e);
		}
		for (const a of groups.values()) {
			// lumière lente sur le morceau (Montre : assombrie vers les coins, occlusion que le témoin ne calcule pas) : écart photo /
			// texture ajusté par a + b u + c v + d u v (moindres carrés, puis sans les texels qui s'en écartent nettement), retiré
			for (const e of a) { e.le = Math.log(texLum(e.tile, e.iu, e.iv) + off); e.lp = Math.log(e.s / e.n + off); e.fit = 0; }
			if (a.length >= 6) {
				let c = fitBilin(a);
				if (c) { const keep = a.filter(e => Math.abs(e.lp - e.le - evalBilin(c, e)) < 0.3); if (keep.length >= 6 && keep.length < a.length) c = fitBilin(keep) || c; }
				if (c) for (const e of a) e.fit = evalBilin(c, e);
			}
			for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
				const A = a[i], B2 = a[j];
				if (Math.abs(A.iu - B2.iu) + Math.abs(A.iv - B2.iv) > 3) continue;
				const le = A.le - B2.le, lp = A.lp - B2.lp - (A.fit - B2.fit);
				// paire sans contraste ni sur la texture ni sur la photo : n'apprend rien
				if (Math.abs(le) < minC && Math.abs(lp) < minC) continue;
				const isBad = Math.abs(lp - le) > lim;
				pairs++; bad += isBad;
				let e = tl.get(A.tile); if (!e) tl.set(A.tile, e = { tile: A.tile, pairs: 0, bad: 0 }); e.pairs++; e.bad += isBad;
			}
		}
	}
	return { pairs, bad, frac: pairs ? bad / pairs : 0, tiles: [...tl.values()].sort((x, y) => y.bad - x.bad) };
}

// Vérification complète d'une photo (temoin-worker.mjs) : t, le témoin (maskBoxes déjà passé) ; img, la photo telle que
// decodeJpeg(..., { minW: DETAIL_W }) la rend ({ w, h, sw, sh, data RGBA }). Une seule lecture, celle de l'éclairage de la photo
// (sans Montre : la lumière d'origine), puis le dessin des textures des kubes proches
export const DETAIL_W = 384;
// la photo comme decodeJpeg la rendrait avec minW = TW (moyenne de carrés de pixels : même chose, aux arrondis près) : la
// comparaison reste celle qui a été réglée
function asSmall(img) {
	let k = 8;
	while (k > 1 && Math.ceil(img.w / k) < TW) k >>= 1;
	const f = Math.max(1, Math.round(k * img.sw / img.w));
	if (f === 1) return { w: img.sw, h: img.sh, data: img.data };
	const w = Math.ceil(img.sw / f), h = Math.ceil(img.sh / f), out = new Uint8ClampedArray(w * h * 4), D = img.data;
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		let r = 0, g = 0, b = 0, n = 0;
		for (let v = y * f; v < Math.min(img.sh, y * f + f); v++) for (let u = x * f; u < Math.min(img.sw, x * f + f); u++) { const o = (v * img.sw + u) * 4; r += D[o]; g += D[o + 1]; b += D[o + 2]; n++; }
		const o = (y * w + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
	}
	return { w, h, data: out };
}
// Verdict : 'ok', 'suspect', 'doute' (passe, mais plus avec les tolérances resserrées : retenue aussi), 'incomplet'
export function judgePhoto(t, img, fx, decl, tune = TUNE) {
	const P = shrink(asSmall(img), t.W, t.H);
	img = { w: img.sw, h: img.sh, data: img.data };
	const dc = fx ? decl || { exp: 1, sun: 1, amb: 1, sat: 1 } : null, models = [fx ? 'lux' + fx : 'base'];
	const d = detailCheck(t, img, P, fx, dc, tune);
	// une texture dont le dessin ne colle pas : assez de paires de texels jugées, et assez qui ne collent pas
	const drawn = tn => d ? d.tiles.some(e => e.pairs >= tn.detailPairs && e.bad >= tn.detailBadMin && e.bad >= e.pairs * tn.detailFrac) : false;
	const cache = new Map();
	const judge = tn => {
		const r = comparePhoto(t, P, { ...tn, models }, dc, cache), why = [...r.why];
		if (drawn(tn)) why.push('dessin');
		return { ...r, why, verdict: why.length ? 'suspect' : r.verdict };
	};
	const detail = d ? { pairs: d.pairs, bad: d.bad, tiles: d.tiles.slice(0, 4) } : null;
	const r = judge(tune);
	if (r.verdict === 'suspect' || !tune.doubt) return { ...r, detail };
	const s = judge(strictTune(tune, tune.doubt));
	if (s.verdict === 'suspect') return { ...s, verdict: 'doute', why: ['doute', ...s.why], detail };
	return { ...r, detail };
}

// ajustement de lp - le par a + b u + c v + d u v sur les texels d'une face (u, v : texel, centrés) ; null si dégénéré
const evalBilin = (c, e) => { const u = e.iu - 7.5, v = e.iv - 7.5; return c[0] + c[1] * u + c[2] * v + c[3] * u * v; };
function fitBilin(a) {
	const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], R = [0, 0, 0, 0];
	for (const e of a) {
		const u = e.iu - 7.5, v = e.iv - 7.5, x = [1, u, v, u * v], y = e.lp - e.le;
		for (let i = 0; i < 4; i++) { R[i] += x[i] * y; for (let j = 0; j < 4; j++) M[i][j] += x[i] * x[j]; }
	}
	// (texels sur une seule ligne, en u ou en v : le terme u v et l'une des pentes sont indéterminés ; un peu de rappel vers 0)
	for (let i = 1; i < 4; i++) M[i][i] += 1e-3 * a.length * (i === 3 ? 10 : 1);
	for (let i = 0; i < 4; i++) {
		let p = i; for (let r = i + 1; r < 4; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
		if (Math.abs(M[p][i]) < 1e-12) return null;
		[M[i], M[p]] = [M[p], M[i]]; [R[i], R[p]] = [R[p], R[i]];
		for (let r = 0; r < 4; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let k = i; k < 4; k++) M[r][k] -= f * M[i][k]; R[r] -= f * R[i]; }
	}
	return R.map((v, i) => v / M[i][i]);
}

// t : renderTemoin ; P : shrink(photo). Renvoie la lecture qui explique le mieux la photo : un truquage doit échouer à toutes.
// decl : réglages « Lumière » du joueur envoyés avec la photo (Montre), ou rien (estimés)
// cache : Map (facultatif) où garder la préparation de chaque lecture, qui ne dépend pas des tolérances (judgePhoto : deux passes)
export function comparePhoto(t, P, tune = TUNE, decl = null, cache = null) {
	let best = null;
	for (const name of tune.models) {
		if (name !== 'base' && !t.sun[+name.slice(3)]) continue;   // éclairage pas calculé par le témoin
		let M = cache && cache.get(name);
		if (!M) { M = name === 'base' ? prepBase(t, P) : prepLux(t, P, +name.slice(3), tune, decl); if (cache) cache.set(name, M); }
		const r = compareModel(t, P, { ...tune, ...tune[name] }, M);
		const score = r.why.length * 10 + r.share + r.frac + r.blob * 5;
		if (!best || score < best.score) best = { ...r, score };
		if (r.verdict === 'ok') break;   // une lecture qui explique la photo suffit (les suivantes ne changeraient rien)
	}
	return best;
}

// Une lecture : la lumière est inconnue (heure, Montre, ombres) et estimée sur la photo, texture par texture. Une lumière vraie
// éclaire toutes les textures pareil (même teinte, même clarté pour une même orientation de face) ; une texture truquée ne suit
// pas. La lumière commune (médiane des textures) doit en plus ressembler à une lumière du jeu. Puis, pixel par pixel (kubes, ciel,
// eau), ce qui ne colle pas même en regardant les 8 voisins : une retouche, un collage.
// système 3 x 3 (Cramer) ; null si dégénéré
function solve3(A, B) {
	const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
	const d = det(A);
	if (Math.abs(d) < 1e-9) return null;
	return [0, 1, 2].map(c => det(A.map((row, r) => row.map((v, j) => j === c ? B[r] : v))) / d);
}

function compareModel(t, P, tune, M) {
	const { W, H, fog, cls, kind, tiles, alpha } = t, n = W * H, { Pl, El, off } = M, Q = M.Pv || P;
	// réglage « Couleurs » de la Montre au-dessus de 100 % : les écarts de teinte entre le témoin et le jeu sont amplifiés d'autant
	const satK = M.fit && M.fit.s > 1 ? Math.pow(M.fit.s, tune.satPow ?? 0.5) : 1;
	// pixels nets (proches, une seule face, couleur non saturée) pour mesurer la lumière ; si trop peu, un peu plus loin
	let near = tune.near;
	const usable = k => kind[k] === 1 && fog[k] >= near && cls[k] >= 0 && P[k * 3] < 250 && P[k * 3 + 1] < 250 && P[k * 3 + 2] < 250;
	let nNear = 0;
	for (let k = 0; k < n; k++) if (usable(k)) nNear++;
	if (nNear < 200) { near = 0.6; nNear = 0; for (let k = 0; k < n; k++) if (usable(k)) nNear++; }
	const byTile = new Map(), all = { c1: [], c2: [], l: [[], [], [], []] };
	for (let k = 0; k < n; k++) {
		if (!usable(k)) continue;
		const lr0 = Math.log((Pl[k * 3] + off) / (El[k * 3] + off)), lr1 = Math.log((Pl[k * 3 + 1] + off) / (El[k * 3 + 1] + off)), lr2 = Math.log((Pl[k * 3 + 2] + off) / (El[k * 3 + 2] + off));
		const c1 = lr0 - lr1, c2 = lr1 - lr2, l = (lr0 + lr1 + lr2) / 3;
		all.l[cls[k]].push(l);
		// kubes à trous (feuillages, herbes) : on y voit à travers, la compression mêle leurs couleurs vives à ce qu'il y a derrière ;
		// ni leur teinte ni leur clarté ne sont fiables : ils ne comptent que pour le contrôle pixel par pixel
		if (tiles[k] < 0 || alpha.has(tiles[k])) continue;
		all.c1.push(c1); all.c2.push(c2);
		let e = byTile.get(tiles[k]);
		if (!e) byTile.set(tiles[k], e = { n: 0, c1: [], c2: [], l: [[], [], [], []] });
		e.n++; e.c1.push(c1); e.c2.push(c2); e.l[cls[k]].push(l);
	}
	const T = [...byTile].filter(([, e]) => e.n >= tune.tileMin).map(([tile, e]) => ({
		tile, n: e.n, c1: median(e.c1), c2: median(e.c2), l: e.l.map(a => a.length >= tune.tileMin / 2 ? median(a) : NaN),
	}));
	// lumière commune : médiane des textures (au moins 3), sinon de tous les pixels
	const C1 = (T.length >= 3 ? median(T.map(e => e.c1)) : median(all.c1)) || 0, C2 = (T.length >= 3 ? median(T.map(e => e.c2)) : median(all.c2)) || 0;
	const lAll = median(all.l.flat());
	const Lc = [0, 1, 2, 3].map(s => {
		const v = T.map(e => e.l[s]).filter(Number.isFinite);
		const m = v.length >= 3 ? median(v) : median(all.l[s]);
		return Number.isFinite(m) ? m : Number.isFinite(lAll) ? lAll : 0;
	});
	const env = tune.light, judged = all.c1.length >= 100 && !M.noHue;
	const lightOk = !judged || (C1 >= env[0][0] && C1 <= env[0][1] && C2 >= env[1][0] && C2 <= env[1][1]);
	const fakes = [];
	let fakePix = 0;
	for (const e of T) {
		// (réglages connus : la lumière attendue est aussi une référence ; le modèle se trompe surtout entre faces au soleil et à
		// l'ombre, que la médiane des textures peut ne pas représenter)
		const dc = Math.min(Math.hypot(e.c1 - C1, e.c2 - C2), M.knownLight && tune.tileRef0 ? Math.hypot(e.c1, e.c2) : Infinity), dl = Math.max(0, ...e.l.map((v, s) => Number.isFinite(v) ? Math.abs(v - Lc[s]) : 0));
		// (Montre : la teinte des feuillages, qui ondulent et laissent passer le soleil, est un peu moins sûre)
		// (réglage « Couleurs » au-dessus de 100 % : les écarts de teinte sont amplifiés d'autant, comme pour les pixels, satK)
		const tc = tune.tileChroma * satK * (M.name !== 'base' && t.leafTiles && t.leafTiles.has(e.tile) ? tune.leafChroma || 1 : 1);
		if (e.n >= tune.tileFake && ((!M.noHue && dc > tc) || dl > tune.tileLum)) { fakes.push({ tile: e.tile, n: e.n, dc: +dc.toFixed(2), dl: +dl.toFixed(2) }); fakePix += e.n; }
	}
	// gain de la lumière restante (par orientation de face sans Montre ; avec, la lumière est déjà calculée : un seul), et couleur
	// attendue d'un kube (avant brouillard), en couleurs d'écran
	const one = M.perClass ? null : median(all.l.flat());
	// (Montre avec les réglages du joueur : la couleur de la lumière est connue, seule son intensité est reprise ; la teinte mesurée
	// sur des pixels sombres est trop instable pour corriger)
	const g1 = M.knownLight ? 0 : C1, g2 = M.knownLight ? 0 : C2;
	const gains = Lc.map(l => { const L0 = one ?? l; return [Math.exp(L0 + (2 * g1 + g2) / 3), Math.exp(L0 + (g2 - g1) / 3), Math.exp(L0 - (g1 + 2 * g2) / 3)].map(v => Number.isFinite(v) ? v : 1); });
	const X = new Float32Array(n * 3), lin3 = [0, 0, 0], out3 = [0, 0, 0];
	for (let k = 0; k < n; k++) if (kind[k] === 1) {
		const g = gains[cls[k] >= 0 ? cls[k] : 0];
		for (let c = 0; c < 3; c++) lin3[c] = (El[k * 3 + c] + off) * g[c] - off;
		M.display(k, lin3, out3);
		X[k * 3] = out3[0]; X[k * 3 + 1] = out3[1]; X[k * 3 + 2] = out3[2];
	}
	// ciel ; brouillard : la couleur vers laquelle tirent les kubes lointains de la photo
	const { rows: skyRow, med: skyMed } = skyRows(W, H, kind, Q);
	const fogS = [[], [], []];
	for (let k = 0; k < n; k++) if (kind[k] === 1 && fog[k] > 0.05 && fog[k] < 0.6) for (let c = 0; c < 3; c++) fogS[c].push((P[k * 3 + c] - fog[k] * X[k * 3 + c]) / (1 - fog[k]));
	const fogC = fogS[0].length >= 30 ? fogS.map(v => Math.max(0, Math.min(255, median(v)))) : skyMed;
	// clarté, et teinte (rouge contre vert, jaune contre bleu) rapportée à la clarté
	const feat = (r, g, b, o) => { const L = (r + g + b) / 3, d = Math.max(L, 24); o[0] = L; o[1] = (r - g) / d; o[2] = ((r + g) / 2 - b) / d; };
	const fp = [0, 0, 0], fe = [0, 0, 0], e = [0, 0, 0];
	const expect = (q, out) => {
		if (kind[q] === 1) { const f = fog[q]; for (let c = 0; c < 3; c++) out[c] = fogC[c] + (X[q * 3 + c] - fogC[c]) * f; return true; }
		if (kind[q] === 0) { const s = skyRow[(q / W) | 0], v = M.vig ? M.vig[q] : 1; out[0] = s[0] * v; out[1] = s[1] * v; out[2] = s[2] * v; return true; }
		return false;
	};
	// eau, ligne par ligne aussi (au loin, elle prend la couleur du ciel). Montre : le reflet de l'astre (renderTemoin, wmark 2) ne
	// fait pas la référence de sa ligne : il la tirait vers le clair, et l'eau autour paraissait alors retouchée (trop sombre)
	const wm = t.wmark && M.name !== 'base' ? t.wmark[+M.name.slice(3)] : null;
	const isK = (k, kd) => kind[k] === kd && (kd !== 3 || !wm || wm[k] !== 2);
	// teinte de référence d'une ligne : la moitié la plus colorée (les nuages, le soleil, les reflets ne font que griser ou blanchir)
	const hueRow = (rows, kd) => rows.map((ref, y) => {
		if (!ref) return null;
		const px = [];
		for (let x = 0; x < W; x++) { const k = y * W + x; if (isK(k, kd)) { const r = Q[k * 3], g = Q[k * 3 + 1], b = Q[k * 3 + 2]; px.push([Math.hypot(Math.log((r + 16) / (g + 16)), Math.log((g + 16) / (b + 16))), r, g, b]); } }
		if (px.length < 4) return ref;
		px.sort((a, b) => b[0] - a[0]);
		const top = px.slice(0, Math.ceil(px.length / 2));
		return [1, 2, 3].map(c => median(top.map(v => v[c])));
	});
	const watAll = [[], [], []], watRow = [];
	for (let y = 0; y < H; y++) {
		const row = [[], [], []];
		for (let x = 0; x < W; x++) { const k = y * W + x; if (isK(k, 3)) for (let c = 0; c < 3; c++) { row[c].push(Q[k * 3 + c]); watAll[c].push(Q[k * 3 + c]); } }
		watRow.push(row[0].length >= 4 ? row.map(median) : null);
	}
	const watMed = watAll[0].length >= 20 ? watAll.map(median) : null;
	for (let y = 0; y < H; y++) if (!watRow[y]) watRow[y] = watMed;
	// (Montre, réglages connus : le ciel a son propre contrôle, M.skyBad)
	const skyHue = M.skyBad ? [] : hueRow(skyRow, 0), watHue = hueRow(watRow, 3);
	// clarté de référence : une courbe lisse de haut en bas (le ciel est en dégradé), ajustée sur la clarté médiane des lignes en
	// écartant les lignes qui s'en éloignent (un encadré collé peut couvrir presque toute sa ligne)
	const smoothL = kd => {
		const ys = [], ls = [];
		for (let y = 0; y < H; y++) {
			const v = [];
			for (let x = 0; x < W; x++) { const k = y * W + x; if (isK(k, kd)) v.push((Q[k * 3] + Q[k * 3 + 1] + Q[k * 3 + 2]) / 3); }
			if (v.length >= 4) { ys.push(y / H); ls.push(Math.log(median(v) + 10)); }
		}
		if (ys.length < 8) return null;
		let w = ys.map(() => 1), cf = null;
		for (let it = 0; it < 4; it++) {
			// moindres carrés pondérés, degré 2
			const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [0, 0, 0];
			ys.forEach((y, i) => { const f = [1, y, y * y]; for (let r = 0; r < 3; r++) { B[r] += w[i] * f[r] * ls[i]; for (let c = 0; c < 3; c++) A[r][c] += w[i] * f[r] * f[c]; } });
			const sol = solve3(A, B);
			if (!sol) break;
			cf = sol;
			const res = ys.map((y, i) => Math.abs(ls[i] - (cf[0] + cf[1] * y + cf[2] * y * y)));
			const lim = Math.max(0.08, median(res) * 2.5);
			w = res.map(r => r <= lim ? 1 : 0);
		}
		if (!cf) return null;
		return Array.from({ length: H }, (_, y) => { const t = y / H; return Math.exp(cf[0] + cf[1] * t + cf[2] * t * t) - 10; });
	};
	const skyL = M.skyBad ? null : smoothL(0), watL = smoothL(3);
	const bad = new Uint8Array(n), lumHi = Math.exp(tune.lum), lumLo = Math.exp(-tune.lum);
	let counted = 0, nbad = 0;
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		const k = y * W + x, kd = kind[k];
		feat(P[k * 3], P[k * 3 + 1], P[k * 3 + 2], fp);
		if (kd === 1) {
			if (fog[k] < 0.2) continue;
			counted++;
			let ok = false;
			for (let j = -1; j <= 1 && !ok; j++) for (let i = -1; i <= 1 && !ok; i++) {
				const xx = x + i, yy = y + j;
				if (xx < 0 || yy < 0 || xx >= W || yy >= H || !expect(yy * W + xx, e)) continue;
				feat(e[0], e[1], e[2], fe);
				// au loin (brouillard) et dans le sombre (teinte mal mesurée), plus de tolérance. La clarté ne compte que pour des écarts
				// énormes : les ombres du soleil (Montre), que le témoin ne calcule pas, assombrissent des zones entières sans changer la teinte
				// feuillages : la photo y mêle ce qu'on voit à travers leurs trous, le témoin non
				const near = kind[yy * W + xx] === 1 ? fog[yy * W + xx] : 0, k2 = (1 + (1 - near) * 0.5) * Math.max(1, tune.dark / (Math.min(fp[0], fe[0]) + 10)) * (alpha.has(tiles[k]) ? tune.alphaPix : 1);
				const d1 = fp[1] - fe[1], d2 = fp[2] - fe[2], ck = tune.chroma * k2 * satK, rl = (fp[0] + 10) / (fe[0] + 10);
				ok = d1 * d1 + d2 * d2 <= ck * ck && rl <= lumHi && rl >= lumLo;
			}
			if (!ok) { bad[k] = 1; nbad++; }
		} else if (kd === 0 || kd === 3) {
			// ciel et eau : seulement loin des bords (pas de kube à côté), comparés au ciel de la ligne ou à l'eau de la photo
			let inner = true;
			for (let j = -1; j <= 1 && inner; j++) for (let i = -1; i <= 1 && inner; i++) {
				const xx = x + i, yy = y + j;
				if (xx >= 0 && yy >= 0 && xx < W && yy < H && kind[yy * W + xx] !== kd) inner = false;
			}
			if (!inner) continue;
			// reflet de l'astre sur l'eau (Montre) : pas jugé (sa teinte au soleil couchant, ses étincelles, son halo ne se prévoient pas)
			const wk = kd === 3 && wm ? wm[k] : 0;
			if (wk === 2) continue;
			// Montre, réglages connus : le ciel du jeu, calculé (prepLux)
			if (kd === 0 && M.skyBad) { if (M.skyBad(k, tune.skyModelChroma, tune.skyModelLum)) bad[k] = 1; continue; }
			const ref = kd === 0 ? skyRow[y] : watRow[y];
			if (!ref) continue;
			feat(Q[k * 3], Q[k * 3 + 1], Q[k * 3 + 2], fp);
			feat(ref[0], ref[1], ref[2], fe);
			const sL = kd === 0 ? skyL : watL, hr = (kd === 0 ? skyHue : watHue)[y] || ref, refL = sL ? sL[y] : fe[0];
			feat(hr[0], hr[1], hr[2], fe); fe[0] = refL;
			const tc = kd === 0 ? tune.skyChroma : tune.waterChroma, td = kd === 0 ? tune.skyDark : tune.waterDark;
			const dl = Math.log((fp[0] + 10) / (fe[0] + 10));
			// vers le gris ou le blanc (nuages de la Montre, soleil, lune, reflets) : la teinte du ciel peut s'effacer, pas changer
			const f2 = fe[1] * fe[1] + fe[2] * fe[2], w = f2 > 1e-6 ? Math.min(1, Math.max(0, (fp[1] * fe[1] + fp[2] * fe[2]) / f2)) : 0;
			const dc = Math.hypot(fp[1] - fe[1] * w, fp[2] - fe[2] * w);
			// Montre sans réglages connus : nuages sombres (dessous, la nuit) ; plus sombres que le ciel, mais nettement plus gris (un
			// encadré collé garde la teinte du ciel)
			// eau à l'ombre d'un kube (Montre) : plus sombre que sa ligne, c'est normal (selon les réglages « Lumière », jusqu'à 3 fois) ;
			// sa teinte reste jugée
			if (dc > tc || (dl < -td && wk !== 1 && !(kd === 0 && tune.skyGrey && w < tune.skyGrey))) bad[k] = 1;
		}
	}
	// plus grande tache de pixels qui ne collent pas (8 voisins), kubes, ciel et eau confondus
	let blob = 0, blobAt = -1;
	const seen = new Uint8Array(n), stack = [];
	for (let k = 0; k < n; k++) {
		if (!bad[k] || seen[k]) continue;
		let size = 0;
		stack.push(k); seen[k] = 1;
		while (stack.length) {
			const q = stack.pop(), qx = q % W, qy = (q / W) | 0;
			size++;
			for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
				const xx = qx + i, yy = qy + j;
				if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
				const r = yy * W + xx;
				if (bad[r] && !seen[r]) { seen[r] = 1; stack.push(r); }
			}
		}
		if (size > blob) { blob = size; blobAt = k; }
	}
	// de quoi est faite la plus grande tache (pour comprendre) : kubes, ciel, eau
	const blobOn = blobAt < 0 ? '' : ['ciel', 'kubes', '?', 'eau'][kind[blobAt]];
	const exp = new Float32Array(n * 3);   // image attendue (pour regarder)
	for (let k = 0; k < n; k++) if (expect(k, e)) for (let c = 0; c < 3; c++) exp[k * 3 + c] = e[c];
	const frac = counted ? nbad / counted : 0, blobF = blob / n, share = nNear ? fakePix / nNear : 0, enough = nNear >= tune.minCount * n;
	const why = [];
	if (enough && !lightOk) why.push('lumière');
	// Montre, réglages « Lumière » connus : la photo ne peut pas être nettement plus sombre que ce qu'ils donnent. Un kube qui
	// couvre une grande part de l'image, retexturé plus sombre, entraîne la luminosité mesurée avec lui : comparé aux autres, il
	// paraît normal (c'est lui qui fixe la référence), mais pas comparé aux réglages. (Vraies photos : jamais sous 0,83 fois ;
	// couleurs presque coupées : mesure trop instable, pas jugée)
	// (et nettement plus claire, quand au moins 2 textures mesurent la lumière : sinon le ciel, le halo la tirent vers le haut ;
	// vraies photos : 1,67 fois au plus)
	if (enough && tune.aMin && M.aRatio && !M.noHue && (M.aRatio < tune.aMin || (tune.aMax && T.length >= 2 && M.aRatio > tune.aMax))) why.push('luminosité');
	// sans Montre, le rendu d'origine est connu : la lumière mesurée sur une orientation de face (assez de pixels) n'est jamais
	// nettement plus sombre que celle du témoin (vraies photos : -0,03 au pire ; plus claire, si : ombrages des surplombs)
	else if (enough && M.name === 'base' && tune.lcMin != null && Lc.some((v, c) => all.l[c].length >= 100 && v < tune.lcMin)) why.push('luminosité');
	if (enough && share > tune.fakeShare) why.push('textures');
	if (blobF > tune.blob || (counted >= tune.pixMin * n && frac > tune.frac)) why.push('pixels');
	const verdict = why.length ? 'suspect' : enough ? 'ok' : 'incomplet';
	const r3 = v => +v.toFixed(3);
	return {
		model: M.name, fit: M.fit, lc: Lc.map(v => +v.toFixed(3)), lcN: [0, 1, 2, 3].map(c => all.l[c].length), verdict, why, blobOn, counted: r3(counted / n), near: r3(nNear / n), frac: r3(frac), blob: r3(blobF), share: r3(share),
		light: [r3(C1), r3(C2)], tiles: T.length, fakes, bad, exp, gains: gains[0].map(v => +v.toFixed(2)), sky: skyMed.map(Math.round), fog: fogC.map(Math.round),
	};
}
