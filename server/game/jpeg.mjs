// Lecture d'une image JPEG « de base » (baseline : celle que font les navigateurs avec canvas.toDataURL('image/jpeg')), sans
// dépendance : pour la vérification des photos (game/photoverif.mjs). Les JPEG progressifs, 12 bits, arithmétiques ou sans perte
// sont refusés (le jeu n'en fait jamais). Renvoie { w, h, data } (RGBA, 4 octets par pixel), ou lance une erreur.
// minW : l'image peut être rendue réduite de 2, 4 ou 8 fois (au plus, tant qu'elle garde minW de large) : chaque pixel est alors
// la moyenne des pixels qu'il couvre, calculée directement depuis les coefficients (la vérification n'a besoin que d'une petite
// image : bien moins de calcul). { w, h } restent ceux de l'image entière ; { sw, sh } : taille rendue

const ZIGZAG = new Uint8Array([
	0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
	35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);
// transformée inverse : cosinus précalculés (cs[x * 8 + u] = C(u) / 2 * cos((2x + 1) u π / 16))
const COS = new Float64Array(64);
for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) COS[x * 8 + u] = (u === 0 ? Math.SQRT1_2 : 1) / 2 * Math.cos((2 * x + 1) * u * Math.PI / 16);
// rendu réduit à N x N par bloc : moyenne des lignes de COS sur chaque groupe de 8 / N pixels (ACOS[N] ; ACOS[8] = COS)
const ACOS = [];
for (const N of [1, 2, 4, 8]) {
	const m = 8 / N, A = new Float64Array(N * 8);
	for (let i = 0; i < N; i++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = i * m; x < i * m + m; x++) s += COS[x * 8 + u]; A[i * 8 + u] = s / m; }
	ACOS[N] = A;
}

// table de Huffman : pour chaque longueur de code, le plus grand code et le décalage vers les symboles
function huffman(counts, symbols) {
	const maxcode = new Int32Array(18).fill(-1), valptr = new Int32Array(17), mincode = new Int32Array(17);
	let code = 0, k = 0;
	for (let l = 1; l <= 16; l++) {
		valptr[l] = k; mincode[l] = code;
		code += counts[l - 1]; k += counts[l - 1];
		maxcode[l] = counts[l - 1] ? code - 1 : -1;
		code <<= 1;
	}
	maxcode[17] = 0x7FFFFFFF;
	// codes de 9 bits au plus : lus d'un coup (look[9 bits suivants] = longueur * 256 + symbole ; 0 : code plus long)
	const look = new Uint16Array(512);
	for (let l = 1, k = 0, c = 0; l <= 9; l++, c <<= 1) for (let i = 0; i < counts[l - 1]; i++, k++, c++) {
		const sh = 9 - l;
		for (let f = c << sh; f < (c + 1) << sh; f++) look[f] = (l << 8) | symbols[k];
	}
	return { maxcode, valptr, mincode, symbols, look };
}

export function decodeJpeg(buf, { minW = Infinity } = {}) {
	const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	if (b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('pas un JPEG');
	const qt = [], hts = [[], []];
	let frame = null, restart = 0, pos = 2;
	const u16 = i => (b[i] << 8) | b[i + 1];
	const planes = [];
	while (pos < b.length) {
		if (b[pos] !== 0xFF) { pos++; continue; }
		const m = b[pos + 1];
		if (m === 0xFF) { pos++; continue; }
		if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { pos += 2; continue; }
		if (m === 0xD9) break;
		const len = u16(pos + 2), seg = pos + 4, end = pos + 2 + len;
		if (end > b.length) throw new Error('JPEG tronqué');
		if (m === 0xDB) {   // tables de quantification
			for (let i = seg; i < end;) {
				const pq = b[i] >> 4, tq = b[i] & 15, t = new Uint16Array(64);
				i++;
				for (let k = 0; k < 64; k++) { t[ZIGZAG[k]] = pq ? u16(i) : b[i]; i += pq ? 2 : 1; }
				qt[tq] = t;
			}
		} else if (m === 0xC4) {   // tables de Huffman
			for (let i = seg; i < end;) {
				const tc = b[i] >> 4, th = b[i] & 15, counts = b.subarray(i + 1, i + 17);
				let n = 0;
				for (let k = 0; k < 16; k++) n += counts[k];
				hts[tc][th] = huffman(counts, b.slice(i + 17, i + 17 + n));
				i += 17 + n;
			}
		} else if (m === 0xC0 || m === 0xC1) {   // image de base (8 bits)
			if (b[seg] !== 8) throw new Error('JPEG non pris en charge (précision)');
			const h = u16(seg + 1), w = u16(seg + 3), nc = b[seg + 5];
			if (!w || !h || (nc !== 1 && nc !== 3)) throw new Error('JPEG non pris en charge (composantes)');
			const comps = [];
			for (let c = 0; c < nc; c++) {
				const o = seg + 6 + c * 3;
				comps.push({ id: b[o], H: b[o + 1] >> 4, V: b[o + 1] & 15, tq: b[o + 2], pred: 0 });
			}
			const Hm = Math.max(...comps.map(c => c.H)), Vm = Math.max(...comps.map(c => c.V));
			const mcuX = Math.ceil(w / (8 * Hm)), mcuY = Math.ceil(h / (8 * Vm));
			// réduction k (1, 2, 4, 8) : N pixels rendus par bloc de la composante la plus fine
			let k = 8;
			while (k > 1 && Math.ceil(w / k) < minW) k >>= 1;
			const N = 8 / k;
			for (const c of comps) {
				if (c.H < 1 || c.V < 1 || c.H > 4 || c.V > 4) throw new Error('JPEG non pris en charge (échantillonnage)');
				c.bw = mcuX * c.H; c.bh = mcuY * c.V;   // blocs par ligne et par colonne (MCU entières)
				c.cw = Math.ceil(Math.ceil(w * c.H / Hm) / 8); c.ch = Math.ceil(Math.ceil(h * c.V / Vm) / 8);   // blocs utiles (scan seul)
				// côté rendu d'un bloc : N, plus pour une composante sous-échantillonnée (8 au plus : elle est agrandie ensuite)
				c.nx = Math.min(8, N * Hm / c.H); c.ny = Math.min(8, N * Vm / c.V);
				if (c.nx !== c.ny || c.nx % 1) throw new Error('JPEG non pris en charge (échantillonnage)');
				c.data = new Uint8ClampedArray(c.bw * c.nx * c.bh * c.ny);
			}
			frame = { w, h, comps, Hm, Vm, mcuX, mcuY, k, N };
		} else if (m >= 0xC2 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
			throw new Error('JPEG non pris en charge (progressif ou autre)');
		} else if (m === 0xDD) {
			restart = u16(seg);
		} else if (m === 0xDA) {   // données de l'image
			if (!frame) throw new Error('JPEG sans en-tête');
			const ns = b[seg], sc = [];
			for (let i = 0; i < ns; i++) {
				const c = frame.comps.find(c => c.id === b[seg + 1 + i * 2]);
				if (!c) throw new Error('JPEG : composante inconnue');
				c.dc = hts[0][b[seg + 2 + i * 2] >> 4]; c.ac = hts[1][b[seg + 2 + i * 2] & 15];
				if (!c.dc || !c.ac || !qt[c.tq]) throw new Error('JPEG : table manquante');
				sc.push(c);
			}
			pos = scan(b, end, frame, sc, restart, qt);
			planes.push(...sc);
			continue;
		}
		pos = end;
	}
	if (!frame || !planes.length) throw new Error('JPEG sans image');
	return toRgba(frame);
}

// données entropiques d'un scan : renvoie la position juste après
function scan(b, start, F, sc, restart, qt) {
	// bits lus d'avance dans « bits » (les nbits de poids faible) ; un marqueur atteint (fin des données) se lit comme des zéros
	let pos = start, bits = 0, nbits = 0;
	const fill = () => {
		while (nbits <= 24) {
			let v = 0;
			if (pos < b.length) {
				v = b[pos];
				if (v === 0xFF) { if (b[pos + 1] === 0) pos += 2; else v = 0; }
				else pos++;
			} else if (nbits === 0) throw new Error('JPEG tronqué');
			bits = ((bits << 8) | v) >>> 0; nbits += 8;
		}
	};
	const take = n => { if (nbits < n) fill(); nbits -= n; return (bits >>> nbits) & ((1 << n) - 1); };
	const decode = t => {
		if (nbits < 16) fill();
		const nx = (bits >>> (nbits - 9)) & 511, lk = t.look[nx];
		if (lk) { nbits -= lk >> 8; return lk & 255; }
		let code = nx;
		nbits -= 9;
		for (let l = 10; l <= 16; l++) {
			code = (code << 1) | take(1);
			if (code <= t.maxcode[l]) return t.symbols[t.valptr[l] + code - t.mincode[l]];
		}
		throw new Error('JPEG : code de Huffman invalide');
	};
	const receive = s => { const v = take(s); return v < 1 << (s - 1) ? v - (1 << s) + 1 : v; };
	const blk = new Float64Array(64), tmp = new Float64Array(64);
	const block = (c, bx, by) => {
		blk.fill(0);
		const q = qt[c.tq], t = decode(c.dc);
		c.pred += t ? receive(t) : 0;
		blk[0] = c.pred * q[0];
		let rows = 1;   // lignes de coefficients jusqu'à la dernière non nulle
		for (let k = 1; k < 64;) {
			const rs = decode(c.ac), r = rs >> 4, s = rs & 15;
			if (!s) { if (r !== 15) break; k += 16; continue; }
			k += r;
			if (k > 63) break;
			const z = ZIGZAG[k];
			blk[z] = receive(s) * q[z];
			if ((z >> 3) >= rows) rows = (z >> 3) + 1;
			k++;
		}
		// transformée inverse séparable (lignes, puis colonnes), rendue en n x n (n = 8 : entière ; moins : moyennes)
		const n = c.nx, A = ACOS[n], stride = c.bw * n, o = by * n * stride + bx * n, d = c.data;
		for (let y = 0; y < rows; y++) for (let x = 0; x < n; x++) {
			let s = 0;
			for (let u = 0; u < 8; u++) s += A[x * 8 + u] * blk[y * 8 + u];
			tmp[y * 8 + x] = s;
		}
		for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) {
			let s = 0;
			for (let v = 0; v < rows; v++) s += A[y * 8 + v] * tmp[v * 8 + x];
			d[o + y * stride + x] = s + 128;
		}
	};
	const resync = () => {
		nbits = 0; bits = 0;
		while (pos + 1 < b.length && !(b[pos] === 0xFF && b[pos + 1] >= 0xD0 && b[pos + 1] <= 0xD7)) pos++;
		pos += 2;
		for (const c of sc) c.pred = 0;
	};
	let n = 0;
	if (sc.length === 1) {
		const c = sc[0];
		for (let by = 0; by < c.ch; by++) for (let bx = 0; bx < c.cw; bx++) {
			if (restart && n && n % restart === 0) resync();
			block(c, bx, by); n++;
		}
	} else {
		for (let my = 0; my < F.mcuY; my++) for (let mx = 0; mx < F.mcuX; mx++) {
			if (restart && n && n % restart === 0) resync();
			for (const c of sc) for (let v = 0; v < c.V; v++) for (let h = 0; h < c.H; h++) block(c, mx * c.H + h, my * c.V + v);
			n++;
		}
	}
	// fin du scan : jusqu'au marqueur suivant (hors reprises)
	while (pos + 1 < b.length && !(b[pos] === 0xFF && b[pos + 1] !== 0 && !(b[pos + 1] >= 0xD0 && b[pos + 1] <= 0xD7))) pos++;
	return pos;
}

// couleurs : YCbCr -> RGB (chroma agrandie au plus proche), à la taille rendue
function toRgba(F) {
	const { w, h, comps, Hm, Vm, k, N } = F, sw = Math.ceil(w / k), sh = Math.ceil(h / k), out = new Uint8ClampedArray(sw * sh * 4);
	// pour chaque composante, où lire la colonne x et la ligne y (échantillons rendus de la composante par pixel : nx * H / (N * Hm))
	const ix = comps.map(c => Int32Array.from({ length: sw }, (_, x) => Math.floor(x * c.nx * c.H / (N * Hm))));
	const iy = comps.map(c => Int32Array.from({ length: sh }, (_, y) => Math.floor(y * c.ny * c.V / (N * Vm)) * c.bw * c.nx));
	const [Y, Cb, Cr] = comps;
	for (let y = 0; y < sh; y++) {
		const ry = iy[0][y], by = Cb ? iy[1][y] : 0, cy = Cb ? iy[2][y] : 0;
		for (let x = 0; x < sw; x++) {
			const o = (y * sw + x) * 4, yy = Y.data[ry + ix[0][x]];
			if (!Cb) { out[o] = out[o + 1] = out[o + 2] = yy; out[o + 3] = 255; continue; }
			const cb = Cb.data[by + ix[1][x]] - 128, cr = Cr.data[cy + ix[2][x]] - 128;
			out[o] = yy + 1.402 * cr; out[o + 1] = yy - 0.344136 * cb - 0.714136 * cr; out[o + 2] = yy + 1.772 * cb; out[o + 3] = 255;
		}
	}
	return { w, h, sw, sh, data: out };
}
