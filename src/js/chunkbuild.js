// construction des tronçons du monde (sommets des faces), sans la carte graphique ni le monde entier : elle lit une copie de la
// zone (G, voir region), le tronçon et une marge de MARG kubes autour. Le même code sert dans le jeu (renderer.js, tronçons
// proches et modifiés) et dans un fil à part (chunkworker.js, tronçons qui arrivent au loin en marchant : plus de saccade
// sur un processeur lent). Ce sont les lignes de Renderer._build d'avant le 2026-12-14, avec les lectures du monde remplacées
// par celles de la copie : mêmes sommets, octet pour octet.
import { K_SOLID, K_ALPHA, K_SPECIAL, K_INVISIBLE, B } from './blocks.js';
import { ZSIZE } from './worldgen.js';

export const CH = 32;            // taille d'un tronçon (colonnes)
export const CHBITS = 5;
export const GLOW_R = 9, LAVA_LEVEL = 8, LIGHT_LEVEL = 10;   // lumière des kubes : portée (en kubes) de la lave et des kubes Lumière
// marge de la copie : la côte (8 kubes + 4 au musée, voir coastMap) est ce qui regarde le plus loin (lumière : GLOW_R)
export const MARG = 12, RW = CH + 2 * MARG, RA = RW * RW;
const ri = (x, y, z) => (x + MARG) + (y + MARG) * RW + z * RA;   // case (x, y, z) du tronçon dans la copie

// ------------------------------------------------------------------ faces
// [dx,dy,dz, coins (x,y,z,u,v) x4, type d'ombrage (0 haut,1 bas,2 X,3 Y)]
// coordonnées de texture du Flash (Render3D.addQuad, textures tournées de 180° au chargement par Level.load) : sur nos images
// non tournées, u = 1 - (y sur les faces X, x sur les faces Y, le dessus et le dessous), v = 1 - (z sur les côtés, y dessus et
// dessous). Les faces opposées ont la même correspondance, comme dans le Flash : sur deux côtés, l'image se voit en miroir.
// Avant le 2026-12-11, le côté -X, le côté +Y, le dessus et le dessous étaient retournés par rapport au Flash (le « ? » des coffres
// en miroir).
export const FACES = [
	{ n: [1, 0, 0], s: 2, c: [[1, 0, 0, 1, 1], [1, 1, 0, 0, 1], [1, 1, 1, 0, 0], [1, 0, 1, 1, 0]] },
	{ n: [-1, 0, 0], s: 2, c: [[0, 0, 0, 1, 1], [0, 0, 1, 1, 0], [0, 1, 1, 0, 0], [0, 1, 0, 0, 1]] },
	{ n: [0, 1, 0], s: 3, c: [[0, 1, 0, 1, 1], [0, 1, 1, 1, 0], [1, 1, 1, 0, 0], [1, 1, 0, 0, 1]] },
	{ n: [0, -1, 0], s: 3, c: [[0, 0, 0, 1, 1], [1, 0, 0, 0, 1], [1, 0, 1, 0, 0], [0, 0, 1, 1, 0]] },
	{ n: [0, 0, 1], s: 0, c: [[0, 0, 1, 1, 1], [1, 0, 1, 0, 1], [1, 1, 1, 0, 0], [0, 1, 1, 1, 0]] },
	{ n: [0, 0, -1], s: 1, c: [[0, 0, 0, 1, 1], [0, 1, 0, 1, 0], [1, 1, 0, 0, 0], [1, 0, 0, 0, 1]] },
];
for (const F of FACES) F.t = [0, 1, 2].filter(a => F.n[a] === 0);   // les deux axes dans le plan de la face
// ordre des faces dans un tronçon, par direction (+X, +Y, dessus, -Y, -X, dessous) : les directions vues ensemble se suivent
// (voir _drawDirs), un ou deux dessins par tronçon
export const DIR_ORDER = [0, 2, 4, 3, 1, 5];
export const DIR_ORDER_W = [...DIR_ORDER, 6];   // 6 : dessus des kubes d'eau, à part (comme 4 pour l'élimination ; voir variant)

export class Buf {
	constructor(n = 4096) { this.a = new Uint8Array(n); this.n = 0; }
	// sommet de 12 octets : x, y, z, tuile | drapeaux, ombrage, matériau, occlusion | lumière de la lave, des kubes Lumière, -, -
	push(a, b, c, d, e, f, g = 0, h = 255, i = 0, j = 0) {
		if (this.n + 12 > this.a.length) { const t = new Uint8Array(this.a.length * 2); t.set(this.a); this.a = t; }
		const o = this.n, A = this.a;
		A[o] = a; A[o + 1] = b; A[o + 2] = c; A[o + 3] = d; A[o + 4] = e; A[o + 5] = f; A[o + 6] = g; A[o + 7] = h; A[o + 8] = i; A[o + 9] = j;
		this.n += 12;
	}
}

// copie de la zone autour du tronçon (cx, cy) prise dans le monde (store) : data (RW x RW x ZSIZE, 0 là où rien n'est chargé),
// known (colonne d'une tuile chargée : sinon le monde répond « inconnu », -1), edited (couches 0 et 1 : kube posé par un
// joueur, pour la côte), archive (musée). null si la grande zone du tronçon n'est pas là
export function region(s, cx, cy) {
	const x0 = cx * CH, y0 = cy * CH;
	if (!s.getZone(x0 >> 8, y0 >> 8)) return null;
	const data = new Uint8Array(RA * ZSIZE), known = new Uint8Array(RA);
	let edited = null;
	const ox = x0 - MARG, oy = y0 - MARG;
	for (let ry = 0; ry < RW; ry++) {
		const wy = oy + ry;
		for (let rx = 0; rx < RW;) {
			const wx = ox + rx, run = Math.min(RW - rx, 256 - (wx & 255));   // cases de la même grande zone sur cette ligne
			const zone = s.getZone(wx >> 8, wy >> 8);
			if (zone) {
				const d = zone.blocks, b0 = (wx & 255) | ((wy & 255) << 8), o = rx + ry * RW;
				for (let z = 0; z < ZSIZE; z++) data.set(d.subarray(b0 | (z << 16), (b0 | (z << 16)) + run), o + z * RA);
				for (let i = 0; i < run; i++) {
					const x = wx + i;
					if (zone.tiles[((x >> 4) & 15) | (wy & 240)] !== 1) continue;   // (tileIdx de zones.js)
					known[o + i] = 1;
					if (zone.edits && zone.edits.size)
						for (let z = 0; z < 2; z++)
							if (zone.edits.has((x & 255) | ((wy & 255) << 8) | (z << 16))) (edited ||= new Uint8Array(RA * 2))[o + i + z * RA] = 1;
				}
			}
			rx += run;
		}
	}
	return { x0, y0, data, known, edited, archive: !!s.archive };
}

// tables du rendu dont la construction a besoin (Renderer : _buildTables)
// T : kind, blocks (shade, shadeS, up, down, side, anim), specialIndex, leafy, glowy, waterId, lavaId, lightId, chestId,
// fx (Montre : lumière des kubes), xray, xrayHide, xrayGhost
const K = {};   // tampons gardés d'une construction à l'autre
export function buildChunk(G, T) {
	const { x0, y0, known } = G, data = G.data;
	const kind = T.kind, blocks = T.blocks, specialIndex = T.specialIndex;
	// tampons gardés d'un tronçon à l'autre (envoyés à la carte graphique par copie, voir _upload)
	const [opaque, alpha, special] = K.bufs || (K.bufs = [new Buf(1 << 16), new Buf(4096), new Buf(1024)]);
	opaque.n = alpha.n = special.n = 0;
	// faces rangées par direction (voir _drawDirs) : un tampon par direction, puis mis bout à bout ; lo, hi : plans extrêmes
	// des faces de chaque direction, le long de leur axe (coordonnées du tronçon)
	// (7e tampon, n° 6 : le dessus des kubes d'eau, dessiné avec son propre programme sous la Montre, voir variant)
	const dirB = K.dirBufs || (K.dirBufs = [0, 1].map(() => [0, 1, 2, 3, 4, 5, 6].map(() => new Buf(1 << 13))));
	const dLo = new Float64Array(14).fill(Infinity), dHi = new Float64Array(14).fill(-Infinity);
	for (const bs of dirB) for (const b of bs) b.n = 0;
	let mirage = false;   // le tronçon a des kubes mirages (voir « jumelles » dans render)
	// rayons X : les kubes inutiles comptent pour du vide (sauf la mer, l'eau à la hauteur 0)
	const hide = T.xray ? T.xrayHide : null, ghostOf = T.xray ? T.xrayGhost : null;
	const hid = (v, z) => hide[v] && (z > 0 || v !== B.BWater);
	const rd = hide ? i => { const v = data[i]; return hid(v, (i / RA) | 0) ? 0 : v; } : i => data[i];
	const getN = (x, y, z) => {
		// voisin en coordonnées locales au tronçon
		if (z < 0 || z >= ZSIZE) return 0;
		if (x >= 0 && x < CH && y >= 0 && y < CH) return rd(ri(x, y, z));
		const v = known[(x + MARG) + (y + MARG) * RW] ? data[ri(x, y, z)] : -1;
		return v < 0 || (hide && hid(v, z)) ? 0 : v;
	};
	// le tronçon et une bordure d'un kube (voisins, couches -1 et ZSIZE vides), lus une fois : mêmes valeurs que getN, sans
	// appel de fonction par voisin (l'occlusion des coins en lit 12 par face)
	const PW = CH + 2, PA = PW * PW, PZ = ZSIZE + 2, P = K.pad || (K.pad = new Uint8Array(PA * PZ));
	P.fill(0, 0, PA); P.fill(0, PA * (ZSIZE + 1));
	for (let z = 0; z < ZSIZE; z++)
		for (let j = -1; j <= CH; j++) {
			const row = (j + 1) * PW + (z + 1) * PA + 1;
			if (j >= 0 && j < CH) {
				const b = ri(0, j, z);
				if (hide) for (let i = 0; i < CH; i++) P[row + i] = rd(b + i);
				else P.set(data.subarray(b, b + CH), row);
				P[row - 1] = getN(-1, j, z); P[row + CH] = getN(CH, j, z);
			} else for (let i = -1; i <= CH; i++) P[row + i] = getN(i, j, z);
		}
	const pi = (x, y, z) => (x + 1) + (y + 1) * PW + (z + 1) * PA;
	const STEP = [1, PW, PA];   // pas dans P le long de x, y, z
	const SOL = K.solidTab || (K.solidTab = new Uint8Array(256)), HOLD = K.holdTab || (K.holdTab = new Uint8Array(256));
	for (let v = 1; v < 256; v++) { SOL[v] = kind[v] === K_SOLID ? 1 : 0; HOLD[v] = T.leafy[v] ? 0 : 1; }
	// coin (cx, cy, cz) tenu : un des 8 kubes qui le touchent est là et n'ondule pas (tronc, sol...) ; le feuillage y reste fixe
	const held = (cx, cy, cz) => {
		const k = pi(cx, cy, cz);
		return !!(HOLD[P[k]] | HOLD[P[k - 1]] | HOLD[P[k - PW]] | HOLD[P[k - PW - 1]] | HOLD[P[k - PA]] | HOLD[P[k - PA - 1]] | HOLD[P[k - PA - PW]] | HOLD[P[k - PA - PW - 1]]);
	};
	// lumière des kubes : seulement avec les lunettes (le rendu d'origine ne s'en sert pas), voir fx
	const glowAt = T.fx ? glowField(G, T, kind) : null;
	// océan de base (eau de la couche 0, qui ne se prend pas) : distance à la côte de chaque colonne, de 0 à COAST kubes,
	// calculée seulement si le tronçon en a. Les lunettes « shaders » s'en servent pour que la pleine mer paraisse profonde ;
	// elle passe à la place de l'occlusion des coins, que l'eau n'utilise pas
	const waterId = T.waterId, chestId = T.chestId, COAST = 8, CW = CH + 2 * COAST;
	let coast = null;
	const coastMap = () => {
		// côte = terre au ras de l'eau (couches 0 et 1) qui vient du monde généré : les kubes posés par les joueurs (ponts,
		// chemins dans la mer) ne comptent pas, ni les îles mirages (coque de kubes invisibles, Coffres au cœur sur les couches
		// 1 et 2 : les Coffres du monde généré sont posés sur le sol des îles, plus haut) : seules les vraies îles ont un fond
		// qui remonte autour d'elles
		const placed = G.edited ? (x, y, z) => G.edited[(x + MARG) + (y + MARG) * RW + z * RW * RW] === 1 : () => false;   // (couches 0 et 1)
		const land = (x, y, z) => { const v = getN(x, y, z); return v !== 0 && v !== waterId && v !== chestId && kind[v] !== K_INVISIBLE && !placed(x, y, z); };
		const m = new Float32Array(CW * CW);
		// musée : l'archive mêle le terrain d'origine et les constructions des joueurs, sans rien pour les distinguer (tout est sur
		// la couche 1, l'eau dessous). La largeur les sépare : n'est côte que la terre qui tient dans un carré plein de 5 x 5 kubes
		// (ouverture : érosion puis dilatation). Les ponts et chemins dans la mer, larges d'un ou deux kubes, n'en ont plus.
		const R = G.archive ? 2 : 0, M = 2 * R, LW = CW + 2 * M;   // marge M : l'ouverture regarde jusqu'à 2R cases autour
		const L = new Uint8Array(LW * LW);
		for (let j = 0; j < LW; j++)
			for (let i = 0; i < LW; i++) {
				const x = i - COAST - M, y = j - COAST - M;
				L[i + j * LW] = land(x, y, 0) || land(x, y, 1) ? 1 : 0;
			}
		if (R) {
			// filtre carré séparable : min (érosion) ou max (dilatation) sur 2R + 1 cases, en lignes puis en colonnes
			const pass = (src, take) => {
				const t = new Uint8Array(LW * LW), o = new Uint8Array(LW * LW);
				for (let j = 0; j < LW; j++)
					for (let i = 0; i < LW; i++) {
						let v = take ? 0 : 1;
						for (let d = -R; d <= R; d++) { const q = i + d < 0 || i + d >= LW ? 0 : src[i + d + j * LW]; v = take ? v | q : v & q; }
						t[i + j * LW] = v;
					}
				for (let j = 0; j < LW; j++)
					for (let i = 0; i < LW; i++) {
						let v = take ? 0 : 1;
						for (let d = -R; d <= R; d++) { const q = j + d < 0 || j + d >= LW ? 0 : t[i + (j + d) * LW]; v = take ? v | q : v & q; }
						o[i + j * LW] = v;
					}
				return o;
			};
			const open = pass(pass(L, false), true);
			for (let k = 0; k < L.length; k++) L[k] &= open[k];
		}
		for (let j = 0; j < CW; j++)
			for (let i = 0; i < CW; i++) m[i + j * CW] = L[i + M + (j + M) * LW] ? 0 : COAST;
		// distance de chanfrein en deux passes (1 de côté, 1,41 en diagonale)
		const D = Math.SQRT2;
		for (let j = 0; j < CW; j++)
			for (let i = 0; i < CW; i++) {
				const k = i + j * CW;
				let v = m[k];
				if (i > 0) v = Math.min(v, m[k - 1] + 1);
				if (j > 0) {
					v = Math.min(v, m[k - CW] + 1);
					if (i > 0) v = Math.min(v, m[k - CW - 1] + D);
					if (i < CW - 1) v = Math.min(v, m[k - CW + 1] + D);
				}
				m[k] = v;
			}
		for (let j = CW - 1; j >= 0; j--)
			for (let i = CW - 1; i >= 0; i--) {
				const k = i + j * CW;
				let v = m[k];
				if (i < CW - 1) v = Math.min(v, m[k + 1] + 1);
				if (j < CW - 1) {
					v = Math.min(v, m[k + CW] + 1);
					if (i < CW - 1) v = Math.min(v, m[k + CW + 1] + D);
					if (i > 0) v = Math.min(v, m[k + CW - 1] + D);
				}
				m[k] = v;
			}
		return m;
	};
	// profondeur d'un coin (moyenne des 4 colonnes qui le touchent : elle varie en douceur), 0 sur la côte, 255 au large
	const coastAt = (cx, cy) => {
		coast ||= coastMap();
		const k = cx + COAST + (cy + COAST) * CW;
		return Math.round(Math.min(1, (coast[k] + coast[k - 1] + coast[k - CW] + coast[k - CW - 1]) / (4 * COAST)) * 255);
	};
	const leafy = T.leafy, glowy = T.glowy, lavaId = T.lavaId;
	for (let y = 0; y < CH; y++)
		for (let x = 0; x < CH; x++) {
			const col = pi(x, y, 0);   // P[col + z * PA] = kube (x, y, z)
			// ombre portée : tout ce qui est sous le premier "trou" est à l'ombre
			let z = ZSIZE - 1;
			while (z >= 0 && P[col + z * PA] === 0) z--;
			if (z < 0) continue;
			let zb = z;
			while (zb > 0 && P[col + (zb - 1) * PA] !== 0) zb--;
			for (; z >= 0; z--) {
				const ci = col + z * PA;
				const id = P[ci];
				if (id === 0) continue;
				const b = blocks[id];
				if (!b) continue;
				const k = kind[id];
				const sh = z < zb ? b.shadeS : b.shade;
				for (let f = 0; f < 6; f++) {
					const F = FACES[f], N = F.n;
					const oi = ci + N[0] + N[1] * PW + N[2] * PA;   // case devant la face
					const nid = P[oi];
					if (nid !== 0) {
						const nk = kind[nid];
						if (nk === K_SOLID) continue;
						if (k === K_ALPHA) {
							// Render3D.hx (isTransparent2) : un kube à trous (herbes, feuillages) garde ses faces contre
							// un autre kube à trous, même identique ; sinon un champ d'herbes se vide selon l'angle de vue
							if (nk === K_SPECIAL) continue;
						} else if (nid === id) continue;
					}
					if (f === 5 && z === 0) continue;
					const shade = Math.min(255, Math.round(sh[F.s] * 200));
					if (k === K_SPECIAL) {
						const si = specialIndex[id];
						for (const cr of F.c) special.push(x + cr[0], y + cr[1], z + cr[2], si, cr[3] | (cr[4] << 1), shade);
						continue;
					}
					const tile = f === 4 ? b.up : f === 5 ? b.down : b.side;
					let flags = 0;
					if (b.anim) flags |= (b.anim === 48 ? 1 : 2) << 2;
					if (k === K_INVISIBLE) { flags |= 16; mirage = true; }
					const dp = k === K_ALPHA ? 1 : 0, fb = f === 4 && id === waterId ? 6 : f, out = dirB[dp][fb];
					const pl = (f === 0 ? x + 1 : f === 1 ? x : f === 2 ? y + 1 : f === 3 ? y : f === 4 ? z + 1 : z), di = dp * 7 + fb;
					if (pl < dLo[di]) dLo[di] = pl;
					if (pl > dHi[di]) dHi[di] = pl;
					// matériau (lunettes « shaders ») : face, eau, feuillage / herbe, lave
					const leaf = leafy[id];
					const ocean = f === 4 && z === 0 && id === waterId;   // surface de l'océan de base
					const mat = f | (id === waterId ? 8 : 0) | (leaf ? 16 : 0) | (id === lavaId ? 32 : 0) | (glowy[id] ? 64 : 0) | (ocean ? 128 : 0);
					// occlusion par sommet (« smooth lighting ») : les 3 kubes voisins du coin, dans la couche devant la face
					const ox = x + N[0], oy = y + N[1], oz = z + N[2], ta = F.t[0], tb = F.t[1], sa = STEP[ta], sb = STEP[tb];
					for (let q = 0; q < 4; q++) {
						const cr = F.c[q];
						const da = cr[ta] ? 1 : -1, db = cr[tb] ? 1 : -1;
						const s1 = SOL[P[oi + da * sa]], s2 = SOL[P[oi + db * sb]];
						const ao = s1 && s2 ? 0 : 3 - s1 - s2 - SOL[P[oi + da * sa + db * sb]];
						// herbes : seuls les sommets du haut ondulent ; océan : profondeur au lieu de l'occlusion
						out.push(x + cr[0], y + cr[1], z + cr[2], tile, flags | cr[3] | (cr[4] << 1) | (leaf && held(x + cr[0], y + cr[1], z + cr[2]) ? 32 : 0), shade, leaf === 2 && !cr[2] ? mat & ~16 : mat,
							ocean ? coastAt(x + cr[0], y + cr[1]) : ao * 85, glowAt ? glowAt(ox, oy, oz, ta, da, tb, db, 0) : 0, glowAt ? glowAt(ox, oy, oz, ta, da, tb, db, 1) : 0);
					}
				}
			}
		}
	// rayons X : le terrain caché se devine quand même, en transparence (passe « fantôme » de render) : seulement ses surfaces, là
	// où il touche le vide, une grotte ou l'eau (pas entre deux kubes cachés, ni contre une tuile pas chargée)
	let ghost = null;
	if (hide) {
		ghost = new Buf(1 << 14);
		const raw = (x, y, z) => {
			if (z < 0 || z >= ZSIZE) return 0;
			if (x >= 0 && x < CH && y >= 0 && y < CH) return data[ri(x, y, z)];
			return known[(x + MARG) + (y + MARG) * RW] ? data[ri(x, y, z)] : -1;
		};
		for (let y = 0; y < CH; y++)
			for (let x = 0; x < CH; x++) {
				const base = ri(x, y, 0);
				for (let z = 0; z < ZSIZE; z++) {
					const id = data[base + z * RA];
					if (!ghostOf[id]) continue;
					const b = blocks[id];
					if (!b) continue;
					for (let f = 0; f < 6; f++) {
						const F = FACES[f];
						const n = raw(x + F.n[0], y + F.n[1], z + F.n[2]);
						if (n < 0 || ghostOf[n] || (n !== 0 && !hid(n, z + F.n[2]) && kind[n] === K_SOLID)) continue;
						if (f === 5 && z === 0) continue;
						const shade = Math.min(255, Math.round(b.shade[F.s] * 200));
						const tile = f === 4 ? b.up : f === 5 ? b.down : b.side;
						const flags = b.anim ? (b.anim === 48 ? 1 : 2) << 2 : 0;
						for (const cr of F.c) ghost.push(x + cr[0], y + cr[1], z + cr[2], tile, flags | cr[3] | (cr[4] << 1), shade, f, 255, 0, 0);
					}
				}
			}
	}
	const join = (dp, into) => {
		const r = [];
		for (const f of DIR_ORDER_W) {
			const b = dirB[dp][f];
			if (!b.n) continue;
			if (into.a.length < into.n + b.n) { const t = new Uint8Array(Math.max(into.a.length * 2, into.n + b.n)); t.set(into.a.subarray(0, into.n)); into.a = t; }
			r.push(into.n / 48, b.n / 48, f, dLo[dp * 7 + f], dHi[dp * 7 + f]);
			into.a.set(b.a.subarray(0, b.n), into.n);
			into.n += b.n;
		}
		return r;
	};
	const rO = join(0, opaque), rA = join(1, alpha);
	return { opaque, alpha, rO, rA, special, ghost, mirage };
}

// lumière des kubes (Montre Kwatch) : voir Renderer._glowField avant le 2026-12-14 (même calcul, lu dans la copie G)
function glowField(G, T, kind) {
	const R = GLOW_R, W = CH + 2 * R, A = W * W, lavaId = T.lavaId, lightId = T.lightId, data = G.data;
	// d'abord chercher une source, sans rien recopier : la plupart des tronçons n'en ont aucune autour d'eux
	let found = false;
	// (zone absente : des 0 dans la copie G, comme avant où elle était sautée)
	scan: for (let z = 0; z < ZSIZE; z++)
		for (let j = 0; j < W; j++)
			for (let b = ri(-R, j - R, z), e = b + W; b < e; b++) { const v = data[b]; if (v === lavaId || v === lightId) { found = true; break scan; } }
	if (!found) return null;
	const vox = new Uint8Array(A * ZSIZE);
	let any = false;
	for (let j = 0; j < W; j++)
		for (let i = 0; i < W; i++) {
			const base = ri(i - R, j - R, 0);
			for (let z = 0; z < ZSIZE; z++) {
				const v = data[base + z * RA];
				if (v === 0) continue;
				vox[i + j * W + z * A] = v;
				if (v === lavaId || v === lightId) any = true;
			}
		}
	if (!any) return null;
	const lv = [new Uint8Array(A * ZSIZE), new Uint8Array(A * ZSIZE)];
	const op = new Uint8Array(256);
	for (let v = 1; v < 256; v++) op[v] = kind[v] === K_SOLID ? 1 : 0;
	const src = [[lavaId, LAVA_LEVEL], [lightId, LIGHT_LEVEL]];
	for (let ch = 0; ch < 2; ch++) {
		const [sid, E] = src[ch], L = lv[ch];
		if (sid <= 0) continue;
		let q = [];
		for (let k = 0; k < vox.length; k++) if (vox[k] === sid) { L[k] = E; q.push(k); }
		// propagation en largeur, niveau par niveau
		while (q.length) {
			const nq = [];
			for (const k of q) {
				const l = L[k] - 1;
				if (l <= 0) continue;
				const i = k % W, j = ((k / W) | 0) % W, z = (k / A) | 0;
				const go = (n) => { if (!op[vox[n]] && L[n] < l) { L[n] = l; nq.push(n); } };
				if (i > 0) go(k - 1); if (i < W - 1) go(k + 1);
				if (j > 0) go(k - W); if (j < W - 1) go(k + W);
				if (z > 0) go(k - A); if (z < ZSIZE - 1) go(k + A);
			}
			q = nq;
		}
	}
	const MAXL = [LAVA_LEVEL, LIGHT_LEVEL];
	// coin : case (ox, oy, oz) devant la face, décalée de da sur l'axe ta et de db sur l'axe tb (comme l'occlusion)
	let sum = 0, cnt = 0, L = null;
	const cell = (x, y, z) => {
		x += R; y += R;
		if (z < 0 || z >= ZSIZE || x < 0 || y < 0 || x >= W || y >= W) return;
		const k = x + y * W + z * A;
		if (op[vox[k]] && !L[k]) return;   // mur : n'entre pas dans la moyenne
		sum += L[k]; cnt++;
	};
	return (ox, oy, oz, ta, da, tb, db, ch) => {
		L = lv[ch]; sum = 0; cnt = 0;
		const ax = ta === 0 ? da : 0, ay = ta === 1 ? da : 0, az = ta === 2 ? da : 0;
		const bx = tb === 0 ? db : 0, by = tb === 1 ? db : 0, bz = tb === 2 ? db : 0;
		cell(ox, oy, oz);
		cell(ox + ax, oy + ay, oz + az);
		cell(ox + bx, oy + by, oz + bz);
		cell(ox + ax + bx, oy + ay + by, oz + az + bz);
		return cnt ? Math.min(255, Math.round(sum / cnt / MAXL[ch] * 255)) : 0;
	};
}
