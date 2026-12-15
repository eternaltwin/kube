// Carte du Monde d'origine (page cartemusee.html) : fabrique, une fois pour toutes, les images de la vue de loin à partir de
// l'archive (archive/w/<cx div 16>/<cx>_<cy>.bin, grandes zones de 256 x 256 kubes).
//   node tools/musee/carte.mjs [dossier archive] [--only x0,y0,x1,y1] [--levels] [--workers n]   (dossier : archive/ du site par défaut)
// Écrit <dossier archive>/carte/<niveau>/<tx>_<ty>.png et <dossier archive>/carte/index.json.
// Niveau 0 : 1 pixel pour 8 x 8 kubes (couleur moyenne des kubes vus du dessus, comme la mini-carte du jeu), une image de
// 256 x 256 pixels couvre 8 x 8 grandes zones. Niveau n : 2^n fois moins détaillé. Une image n'est écrite que s'il y a quelque
// chose dessus ; ailleurs c'est la mer (fond de la page). De près, la page lit directement les grandes zones de l'archive.
// --only : seulement les grandes zones de ce rectangle (essai). --levels : refaire seulement les niveaux 1 et plus (niveau 0 déjà fait).
// --workers : nombre de threads (par défaut, tous les processeurs moins un ; le panneau admin en prend 2 pour laisser le jeu tourner).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TILE = 256, PX = 8, BIG = 256, PER = TILE * PX / BIG;   // 8 grandes zones par côté d'image au niveau 0
const XY = 256, Z = 32, COL = XY * XY;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// ------------------------------------------------------------------ PNG (RGBA, sans dépendance)
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = b => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}
function png(rgba, w, h) {
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) {   // filtre « Sub » : bien plus petit sur des aplats
		const o = y * (w * 4 + 1), s = y * w * 4;
		raw[o] = 1;
		for (let i = 0; i < w * 4; i++) raw[o + 1 + i] = (rgba[s + i] - (i >= 4 ? rgba[s + i - 4] : 0)) & 255;
	}
	const hdr = Buffer.alloc(13);
	hdr.writeUInt32BE(w, 0); hdr.writeUInt32BE(h, 4); hdr[8] = 8; hdr[9] = 6;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function unpng(buf) {   // seulement les PNG écrits ici
	const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
	let p = 8, idat = [];
	while (p < buf.length) { const n = buf.readUInt32BE(p), t = buf.toString('ascii', p + 4, p + 8); if (t === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + n)); p += 12 + n; }
	const raw = zlib.inflateSync(Buffer.concat(idat)), out = new Uint8Array(w * h * 4);
	for (let y = 0; y < h; y++) {
		const o = y * (w * 4 + 1), s = y * w * 4;
		for (let i = 0; i < w * 4; i++) out[s + i] = (raw[o + 1 + i] + (i >= 4 ? out[s + i - 4] : 0)) & 255;
	}
	return out;
}

// ------------------------------------------------------------------ une grande zone de l'archive
// RLE de l'outil Eternaltwin (comme zones.js rleDecode)
function rleDecode(src, out) {
	let i = 0, o = 0;
	while (i < src.length && o < out.length) {
		const f = src[i];
		let len;
		if ((f & 0x60) === 0x60) { len = ((f << 16) | (src[i + 1] << 8) | src[i + 2]) & 0x1FFFFF; i += 3; }
		else if ((f & 0x40) === 0x40) { len = ((f << 8) | src[i + 1]) & 0x1FFF; i += 2; }
		else { len = f & 0x3F; i += 1; }
		if (len === 0) len = 0x200000;
		if (f & 0x80) { out.fill(src[i], o, o + len); i++; }
		else { out.set(src.subarray(i, i + len), o); i += len; }
		o += len;
	}
}
const binPath = (dir, bx, by) => path.join(dir, 'w', String(Math.floor(bx / 16)), `${bx}_${by}.bin`);

// pixels (32 x 32, RGBA) d'une grande zone, ou null si elle n'est pas dans l'archive
function bigPixels(dir, bx, by, colors, invisible, blocks) {
	let raw;
	try { raw = fs.readFileSync(binPath(dir, bx, by)); } catch { return null; }
	if (raw[0] !== 0x11) return null;
	blocks.fill(0);
	rleDecode(zlib.inflateRawSync(raw.subarray(1)), blocks);
	const N = BIG / PX, out = new Uint8Array(N * N * 4), acc = new Float64Array(N * N * 3);
	for (let a = 0; a < COL; a++) {
		// kube vu du dessus : le plus haut, sans les kubes mirages (invisibles) ni les « Inconnus » (> 77)
		let id = 0, h = 0;
		for (let z = Z - 1; z >= 0; z--) { const b = blocks[a | (z << 16)]; if (b && b <= 77 && b !== invisible) { id = b; h = z; break; } }
		const mc = colors[id];
		const f = mc && mc.soil ? 0.9 + 0.6 * (h >> 1) / 16 : 1;   // Interface.initMapColors : le relief en plus clair
		const c = mc ? mc.c : [30, 60, 110];
		const j = (((a >> 8) >> 3) * N + ((a & 255) >> 3)) * 3;
		acc[j] += c[0] * f; acc[j + 1] += c[1] * f; acc[j + 2] += c[2] * f;
	}
	for (let k = 0; k < N * N; k++) {
		out[k * 4] = Math.min(255, Math.round(acc[k * 3] / 64)); out[k * 4 + 1] = Math.min(255, Math.round(acc[k * 3 + 1] / 64));
		out[k * 4 + 2] = Math.min(255, Math.round(acc[k * 3 + 2] / 64)); out[k * 4 + 3] = 255;
	}
	return out;
}

// ------------------------------------------------------------------ travailleur : images du niveau 0
if (!isMainThread) {
	const { dir, colors, invisible } = workerData;
	const blocks = new Uint8Array(COL * Z);
	parentPort.on('message', ({ tx, ty, bigs }) => {
		const img = new Uint8Array(TILE * TILE * 4), N = BIG / PX;
		let any = false;
		for (const [bx, by] of bigs) {
			const p = bigPixels(dir, bx, by, colors, invisible, blocks);
			if (!p) continue;
			any = true;
			const ox = (bx - tx * PER) * N, oy = (by - ty * PER) * N;
			for (let y = 0; y < N; y++) img.set(p.subarray(y * N * 4, (y + 1) * N * 4), ((oy + y) * TILE + ox) * 4);
		}
		let bytes = 0;
		if (any) {
			const f = path.join(dir, 'carte', '0', `${tx}_${ty}.png`), b = png(img, TILE, TILE);
			fs.writeFileSync(f, b); bytes = b.length;
		}
		parentPort.postMessage({ tx, ty, bytes });
	});
}

// ------------------------------------------------------------------ programme principal
async function main() {
	const dir = path.resolve(process.argv[2] || path.join(ROOT, 'archive'));
	const oi = process.argv.indexOf('--only');
	const only = oi > 0 ? process.argv[oi + 1].split(',').map(Number) : null;
	const levelsOnly = process.argv.includes('--levels');
	const wi = process.argv.indexOf('--workers');
	const workers = wi > 0 ? Math.max(1, parseInt(process.argv[wi + 1], 10) || 1) : os.cpus().length - 1;
	const { buildBlockTable, blockMapColors, B } = await import(pathToFileURL(path.join(ROOT, 'src/js/blocks.js')).href);
	const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/public/tex/atlas.json'), 'utf8'));
	const colors = blockMapColors(buildBlockTable(meta)).map(c => c && { c: c.c.slice(0, 3), soil: c.soil });
	// grandes zones de l'archive, regroupées par image du niveau 0
	const tiles = new Map();
	if (!levelsOnly) for (const d of fs.readdirSync(path.join(dir, 'w'))) {
		for (const f of fs.readdirSync(path.join(dir, 'w', d))) {
			const m = /^(-?\d+)_(-?\d+)\.bin$/.exec(f);
			if (!m) continue;
			const bx = +m[1], by = +m[2];
			if (only && (bx < only[0] || by < only[1] || bx > only[2] || by > only[3])) continue;
			const tx = Math.floor(bx / PER), ty = Math.floor(by / PER), k = tx + ',' + ty;
			if (!tiles.has(k)) tiles.set(k, { tx, ty, bigs: [] });
			tiles.get(k).bigs.push([bx, by]);
		}
	}
	const nbig = [...tiles.values()].reduce((s, t) => s + t.bigs.length, 0);
	if (!levelsOnly) console.log(`${nbig} grandes zones, ${tiles.size} images au niveau 0`);
	fs.mkdirSync(path.join(dir, 'carte', '0'), { recursive: true });
	// niveau 0, en parallèle
	const todo = [...tiles.values()], done0 = new Set();
	let bytes = 0, n = 0;
	const t0 = Date.now();
	await Promise.all(Array.from({ length: Math.max(1, Math.min(todo.length, workers)) }, () => new Promise((res, rej) => {
		const w = new Worker(fileURLToPath(import.meta.url), { workerData: { dir, colors, invisible: B.BInvisible } });
		const next = () => { const t = todo.pop(); if (!t) { w.terminate(); res(); return; } w.postMessage(t); };
		w.on('message', r => {
			if (r.bytes) { done0.add(r.tx + ',' + r.ty); bytes += r.bytes; }
			if (++n % 200 === 0) console.log(`niveau 0 : ${n} / ${tiles.size} (${Math.round(bytes / 1048576)} Mo, ${Math.round((Date.now() - t0) / 1000)} s)`);
			next();
		});
		w.on('error', rej);
		next();
	})));
	if (levelsOnly) for (const f of fs.readdirSync(path.join(dir, 'carte', '0'))) { const m = /^(-?\d+)_(-?\d+)\.png$/.exec(f); if (m) done0.add(m[1] + ',' + m[2]); }
	else console.log(`niveau 0 : ${done0.size} images, ${Math.round(bytes / 1048576)} Mo`);
	// niveaux suivants : 4 images réduites en une. La terre l'emporte sur la mer (moyenne des seuls pixels de terre s'il y en a) :
	// avec une simple moyenne, les petites îles se fondaient dans le bleu et la vue de loin n'était plus que de la mer
	const [sr, sg, sb] = colors[B.BWater].c;
	const isSea = (r, g, b) => Math.abs(r - sr) + Math.abs(g - sg) + Math.abs(b - sb) < 40;
	for (const f of fs.readdirSync(path.join(dir, 'carte'))) if (/^\d+$/.test(f) && f !== '0') fs.rmSync(path.join(dir, 'carte', f), { recursive: true });
	const index = { tile: TILE, px: PX, levels: [] };
	let prev = done0, level = 0;
	index.levels.push([...done0]);
	// jusqu'à ce que tout tienne dans 2 x 2 images au plus (autour de 0, les images -1 et 0 ne se rejoignent jamais en une)
	while (prev.size > 1) {
		level++;
		fs.mkdirSync(path.join(dir, 'carte', String(level)), { recursive: true });
		const parents = new Map();
		for (const k of prev) { const [x, y] = k.split(',').map(Number), p = Math.floor(x / 2) + ',' + Math.floor(y / 2); if (!parents.has(p)) parents.set(p, []); parents.get(p).push([x, y]); }
		if (parents.size === prev.size) { fs.rmSync(path.join(dir, 'carte', String(level)), { recursive: true }); break; }   // plus rien ne se regroupe
		const cur = new Set();
		let lb = 0;
		for (const [p, kids] of parents) {
			const [px, py] = p.split(',').map(Number), img = new Uint8Array(TILE * TILE * 4);
			for (const [x, y] of kids) {
				const src = unpng(fs.readFileSync(path.join(dir, 'carte', String(level - 1), `${x}_${y}.png`)));
				const ox = (x - px * 2) * TILE / 2, oy = (y - py * 2) * TILE / 2;
				for (let yy = 0; yy < TILE / 2; yy++) for (let xx = 0; xx < TILE / 2; xx++) {
					let r = 0, g = 0, b = 0, c = 0, lr = 0, lg = 0, lb2 = 0, lc = 0;
					for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
						const i = ((yy * 2 + dy) * TILE + xx * 2 + dx) * 4;
						if (!src[i + 3]) continue;
						r += src[i]; g += src[i + 1]; b += src[i + 2]; c++;
						if (!isSea(src[i], src[i + 1], src[i + 2])) { lr += src[i]; lg += src[i + 1]; lb2 += src[i + 2]; lc++; }
					}
					if (!c) continue;
					if (lc) { r = lr; g = lg; b = lb2; c = lc; }
					const o = ((oy + yy) * TILE + ox + xx) * 4;
					img[o] = Math.round(r / c); img[o + 1] = Math.round(g / c); img[o + 2] = Math.round(b / c); img[o + 3] = 255;
				}
			}
			const b = png(img, TILE, TILE);
			fs.writeFileSync(path.join(dir, 'carte', String(level), `${px}_${py}.png`), b);
			cur.add(p); lb += b.length;
		}
		console.log(`niveau ${level} : ${cur.size} images, ${Math.round(lb / 1048576)} Mo`);
		index.levels.push([...cur]);
		prev = cur;
	}
	// liste des images de chaque niveau : la page ne demande que celles qui existent
	fs.writeFileSync(path.join(dir, 'carte', 'index.json'), JSON.stringify(index));
	console.log(`fini en ${Math.round((Date.now() - t0) / 1000)} s`);
}
if (isMainThread) main().catch(e => { console.error(e); process.exit(1); });
