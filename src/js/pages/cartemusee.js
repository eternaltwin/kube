// Page « Carte du Monde d'origine » (cartemusee.html) : tout le monde archivé, vu du dessus.
// De loin : images préparées une fois pour toutes (tools/musee/carte.mjs, archive/carte/<niveau>/<tx>_<ty>.png ; niveau 0 =
// 1 pixel pour 8 x 8 kubes, niveau n : 2^n fois moins détaillé). De près (à partir de NEAR pixel par kube) : chaque grande zone
// est lue dans l'archive, comme dans le jeu, et on voit chaque kube. Lieux célèbres : archive/zones.json, comme le musée.
// La vue (centre et zoom) est dans l'adresse (#x,y,zoom) : un lien la partage.
import { siteChrome, requireRegistered, loadAtlas, fileProtocolWarning, siteReady } from '../site.js';
import { esc } from '../text.js';
import { buildBlockTable, blockMapColors, B } from '../blocks.js';
import { ZoneStore, mapTop, museeVersion } from '../zones.js';
await siteReady;
const ZONE = 32, BIG = 256;
const NEAR = 0.5;                 // pixels par kube à partir desquels les grandes zones sont lues dans l'archive
const MAX_SCALE = 8, MIN_SCALE = 1 / 1024;
const SEA = 'rgb(58,169,199)';    // la mer (couleur de l'eau de la mini-carte), partout où rien n'a été conservé
const ZMAX = 20000;               // zones archivées au plus loin (musee.js)
if (requireRegistered()) {
	siteChrome({ active: 'carte' });
	document.title = "Kube - Carte du Monde d'origine";
	const canvas = document.getElementById('worldmap');
	if (!fileProtocolWarning(document.getElementById('swf_map'))) {
		const ctx = canvas.getContext('2d');
		const info = document.getElementById('mapinfo');
		const [{ meta }, index, zones, mv] = await Promise.all([
			loadAtlas(),
			fetch('archive/carte/index.json').then(r => r.json()).catch(() => null),
			fetch('archive/zones.json').then(r => r.json()).catch(() => []),
			museeVersion(),   // ajoutée aux adresses des images : une nouvelle fabrication n'attend pas la fin de leur cache
		]);
		const colors = blockMapColors(buildBlockTable(meta));
		// images de la vue de loin qui existent, par niveau ("tx,ty")
		const levels = index ? index.levels.map(l => new Set(l)) : [];
		const TILE = index ? index.tile : 256, PX = index ? index.px : 8;
		// lieux célèbres : noms illisibles (codes) remplacés, une entrée par nom et par propriétaire (plusieurs zones voisines
		// portent souvent le même nom), comme dans le musée
		const junk = /\\x[0-9a-f]{2}|\\\\|[\u0000-\u001f]/i;
		const byZone = new Map();
		for (const z of zones) { if (junk.test(z[2])) z[2] = `Zone de ${z[3] || 'un joueur'}`, z.junk = true; byZone.set(z[0] + ',' + z[1], z); }
		const seen = new Set(), places = [];
		for (const z of zones) { const k = z[2] + '|' + z[3]; if (!z.junk && !seen.has(k)) { seen.add(k); places.push(z); } }
		const norm = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
		for (const z of places) z.key = norm(z[2] + ' ' + z[3]);
		// là où l'on s'était arrêté dans le musée (game.js, MUSEUM_KEY)
		let me = null;
		try { const p = JSON.parse(localStorage.getItem('kube.museum2')); if (p && p.px != null) me = { x: p.px, y: p.py }; } catch (e) { }
		const start = me || { x: 44.5, y: 16.5 };

		// ---------------------------------------------------------------- vue
		let cx = start.x, cy = start.y, scale = 1 / 8;   // centre (kubes), pixels par kube
		const fromHash = () => {
			const m = /^#(-?[\d.]+),(-?[\d.]+)(?:,([\d.]+))?$/.exec(location.hash);
			if (!m) return false;
			cx = +m[1]; cy = +m[2]; if (m[3]) scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, +m[3]));
			return true;
		};
		fromHash();
		let hashTimer = 0;
		const saveHash = () => { clearTimeout(hashTimer); hashTimer = setTimeout(() => history.replaceState(null, '', `#${Math.round(cx)},${Math.round(cy)},${+scale.toPrecision(3)}`), 300); };
		const W = canvas.width, H = canvas.height;
		const toScreen = (x, y) => [(x - cx) * scale + W / 2, (y - cy) * scale + H / 2];
		const toWorld = (sx, sy) => [(sx - W / 2) / scale + cx, (sy - H / 2) / scale + cy];
		let queued = false;
		const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } };

		// ---------------------------------------------------------------- vue de loin : images préparées
		const imgs = new Map();   // "niveau/tx,ty" -> { img, ok, used }
		let frame = 0;
		const tileImg = (L, tx, ty) => {
			const k = L + '/' + tx + ',' + ty;
			let e = imgs.get(k);
			if (!e) {
				if (!levels[L] || !levels[L].has(tx + ',' + ty)) return null;
				e = { img: new Image(), ok: false, used: frame };
				e.img.onload = () => { e.ok = true; schedule(); };
				e.img.src = `archive/carte/${L}/${tx}_${ty}.png?m=${mv}`;
				imgs.set(k, e);
			}
			e.used = frame;
			return e;
		};
		const trimImgs = () => {   // au plus 400 images gardées
			if (imgs.size <= 400) return;
			const l = [...imgs.entries()].sort((a, b) => a[1].used - b[1].used);
			for (const [k, e] of l.slice(0, imgs.size - 400)) { if (e.used === frame) break; e.img.src = ''; imgs.delete(k); }
		};
		// image (ou morceau d'une image moins détaillée, en attendant) d'un carré du niveau L
		const drawTile = (L, tx, ty) => {
			const span = TILE * PX * 2 ** L;   // kubes couverts par une image
			const [sx, sy] = toScreen(tx * span, ty * span), sz = span * scale;
			for (let up = 0; L + up < levels.length; up++) {
				const f = 2 ** up, px = Math.floor(tx / f), py = Math.floor(ty / f);
				const e = tileImg(L + up, px, py);
				if (!e) { if (up === 0) return; continue; }   // rien ici : la mer
				if (!e.ok) continue;
				const part = TILE / f, ox = (tx - px * f) * part, oy = (ty - py * f) * part;
				ctx.drawImage(e.img, ox, oy, part, part, sx, sy, sz + 0.5, sz + 0.5);
				return;
			}
		};

		// ---------------------------------------------------------------- vue de près : grandes zones lues dans l'archive
		const store = new ZoneStore(0, { archive: true, maxZones: 12 });
		const bigs = new Map();   // "bx,by" -> { canvas, used } ; canvas null : demandée
		const bigCanvas = (bx, by) => {
			const k = bx + ',' + by;
			let e = bigs.get(k);
			if (!e) {
				e = { canvas: null, used: frame };
				bigs.set(k, e);
				store.request(bx, by).then(z => {
					if (!z || !bigs.has(k)) return;
					const c = document.createElement('canvas'); c.width = c.height = BIG;
					const cc = c.getContext('2d'), img = cc.createImageData(BIG, BIG), d = img.data;
					for (let a = 0; a < BIG * BIG; a++) {
						const [id, h] = mapTop(z, a, B.BInvisible);   // les kubes mirages restent invisibles
						const mc = colors[id];
						const f = mc && mc.soil ? 0.9 + 0.6 * (h >> 1) / 16 : 1;
						const col = mc ? mc.c : [30, 60, 110];
						d[a * 4] = col[0] * f; d[a * 4 + 1] = col[1] * f; d[a * 4 + 2] = col[2] * f; d[a * 4 + 3] = 255;
					}
					cc.putImageData(img, 0, 0);
					store.zones.delete(k);   // l'image suffit : les 2 Mo de kubes sont libérés (ZoneStore ne le fait qu'en jeu)
					e.canvas = c;
					schedule();
				});
			}
			e.used = frame;
			return e.canvas;
		};
		const trimBigs = () => {   // au plus 48 images de grandes zones (256 Ko chacune)
			if (bigs.size <= 48) return;
			const l = [...bigs.entries()].sort((a, b) => a[1].used - b[1].used);
			for (const [k, e] of l.slice(0, bigs.size - 48)) { if (e.used === frame) break; bigs.delete(k); }
		};

		// ---------------------------------------------------------------- dessin
		let selected = null;   // zone cliquée [zx, zy]
		let hover = null;
		const optNames = document.getElementById('mapnames'), optGrid = document.getElementById('mapgrid');
		function draw() {
			frame++;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.imageSmoothingEnabled = false;
			ctx.fillStyle = SEA;
			ctx.fillRect(0, 0, W, H);
			const [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
			if (scale >= NEAR) {
				// de près : les images préparées d'abord (le temps que les grandes zones arrivent), puis les grandes zones
				const L = 0, span = TILE * PX;
				for (let ty = Math.floor(y0 / span); ty <= Math.floor(y1 / span); ty++) for (let tx = Math.floor(x0 / span); tx <= Math.floor(x1 / span); tx++) drawTile(L, tx, ty);
				for (let by = Math.floor(y0 / BIG); by <= Math.floor(y1 / BIG); by++) for (let bx = Math.floor(x0 / BIG); bx <= Math.floor(x1 / BIG); bx++) {
					const zx = bx * 8, zy = by * 8;
					if (Math.abs(zx) > ZMAX || Math.abs(zy) > ZMAX) continue;
					// seulement les grandes zones conservées (un carré non transparent de la vue de loin)
					if (levels[0] && !levels[0].has(Math.floor(bx / 8) + ',' + Math.floor(by / 8))) continue;
					const c = bigCanvas(bx, by);
					if (!c) continue;
					const [sx, sy] = toScreen(bx * BIG, by * BIG);
					ctx.drawImage(c, sx, sy, BIG * scale + 0.5, BIG * scale + 0.5);
				}
			} else {
				// de loin : le niveau dont un pixel fait au moins un pixel de l'écran
				const L = Math.max(0, Math.min(levels.length - 1, Math.floor(Math.log2(1 / (scale * PX)))));
				const span = TILE * PX * 2 ** L;
				for (let ty = Math.floor(y0 / span); ty <= Math.floor(y1 / span); ty++) for (let tx = Math.floor(x0 / span); tx <= Math.floor(x1 / span); tx++) drawTile(L, tx, ty);
			}
			// quadrillage des zones (32 x 32), quand une zone fait au moins 12 pixels
			if (optGrid.checked && ZONE * scale >= 12) {
				ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1;
				ctx.beginPath();
				for (let zx = Math.floor(x0 / ZONE); zx <= Math.ceil(x1 / ZONE); zx++) { const sx = Math.round(toScreen(zx * ZONE, 0)[0]) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, H); }
				for (let zy = Math.floor(y0 / ZONE); zy <= Math.ceil(y1 / ZONE); zy++) { const sy = Math.round(toScreen(0, zy * ZONE)[1]) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(W, sy); }
				ctx.stroke();
			}
			// zone cliquée et zone survolée
			for (const [z, col] of [[hover, 'rgba(255,255,255,0.8)'], [selected, '#ffd23f']]) {
				if (!z) continue;
				const [sx, sy] = toScreen(z[0] * ZONE, z[1] * ZONE), sz = Math.max(3, ZONE * scale);
				ctx.strokeStyle = col; ctx.lineWidth = 2;
				ctx.strokeRect(Math.round(sx) + 0.5, Math.round(sy) + 0.5, sz, sz);
			}
			// lieux célèbres : un point, et leur nom s'il ne chevauche pas un nom déjà écrit
			ctx.font = 'bold 11px Verdana, sans-serif';
			ctx.textBaseline = 'middle';
			const boxes = [];
			const shown = places.filter(z => { const [sx, sy] = toScreen(z[0] * ZONE + 16, z[1] * ZONE + 16); return sx > -60 && sy > -20 && sx < W + 60 && sy < H + 20; });
			for (const z of shown) {
				const [sx, sy] = toScreen(z[0] * ZONE + 16, z[1] * ZONE + 16);
				ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#3b2a00'; ctx.lineWidth = 1.5;
				ctx.beginPath(); ctx.arc(sx, sy, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			}
			if (optNames.checked && shown.length < 400) for (const z of shown) {
				const [sx, sy] = toScreen(z[0] * ZONE + 16, z[1] * ZONE + 16);
				const t = z[2].length > 28 ? z[2].slice(0, 27) + '…' : z[2], w = ctx.measureText(t).width;
				const b = [sx + 6, sy - 8, sx + 10 + w, sy + 8];
				if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
				boxes.push(b);
				ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(20,30,60,0.85)'; ctx.strokeText(t, sx + 8, sy);
				ctx.fillStyle = '#fff'; ctx.fillText(t, sx + 8, sy);
			}
			// là où l'on était dans le musée
			if (me) {
				const [sx, sy] = toScreen(me.x, me.y);
				ctx.fillStyle = '#e8352b'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
				ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			}
			trimImgs(); trimBigs();
			saveHash();
		}

		// ---------------------------------------------------------------- souris, doigts
		const zoomAt = (f, sx = W / 2, sy = H / 2) => {
			const [wx, wy] = toWorld(sx, sy);
			scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * f));
			cx = wx - (sx - W / 2) / scale; cy = wy - (sy - H / 2) / scale;
			schedule();
		};
		const pos = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
		const ptrs = new Map();
		let moved = 0, pinch = 0;
		canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, pos(e)); moved = 0; canvas.classList.add('drag'); });
		canvas.addEventListener('pointermove', e => {
			const p = pos(e);
			if (!ptrs.has(e.pointerId)) {   // survol
				const [wx, wy] = toWorld(...p), z = [Math.floor(wx / ZONE), Math.floor(wy / ZONE)];
				if (!hover || hover[0] !== z[0] || hover[1] !== z[1]) { hover = z; showInfo(z); schedule(); }
				return;
			}
			const old = ptrs.get(e.pointerId);
			ptrs.set(e.pointerId, p);
			if (ptrs.size === 2) {   // deux doigts : zoom
				const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
				if (pinch) zoomAt(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
				pinch = d; moved += 10;
				return;
			}
			cx -= (p[0] - old[0]) / scale; cy -= (p[1] - old[1]) / scale;
			moved += Math.abs(p[0] - old[0]) + Math.abs(p[1] - old[1]);
			schedule();
		});
		const up = e => {
			if (!ptrs.has(e.pointerId)) return;
			ptrs.delete(e.pointerId);
			if (ptrs.size < 2) pinch = 0;
			if (!ptrs.size) canvas.classList.remove('drag');
			if (moved < 5 && e.type === 'pointerup') {   // clic sans glisser : la zone est choisie
				const [wx, wy] = toWorld(...pos(e));
				select([Math.floor(wx / ZONE), Math.floor(wy / ZONE)]);
			}
		};
		canvas.addEventListener('pointerup', up);
		canvas.addEventListener('pointercancel', up);
		canvas.addEventListener('pointerleave', () => { if (hover) { hover = null; showInfo(selected); schedule(); } });
		canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, ...pos(e)); }, { passive: false });
		document.getElementById('zplus').onclick = () => zoomAt(2);
		document.getElementById('zminus').onclick = () => zoomAt(0.5);
		optNames.onchange = optGrid.onchange = schedule;
		addEventListener('hashchange', () => { if (fromHash()) schedule(); });

		// ---------------------------------------------------------------- zone choisie, recherche
		const placeOf = z => byZone.get(z[0] + ',' + z[1]);
		function showInfo(z) {
			if (!z) { info.textContent = ''; return; }
			const p = placeOf(z);
			info.textContent = `Zone [${z[0]}][${z[1]}]` + (p ? ` — ${p[2]}${p[3] ? ' (' + p[3] + ')' : ''}` : '');
		}
		const selBox = document.getElementById('origin-sel');
		function select(z, center = false) {
			selected = z;
			showInfo(z);
			const p = placeOf(z);
			selBox.innerHTML = `<b>Zone [${z[0]}][${z[1]}]</b>${p ? ' ' + esc(p[2]) + (p[3] ? ` <i>(${esc(p[3])})</i>` : '') : ''}
				<a class="go" href="play?origine&amp;zone=${z[0]},${z[1]}" title="Ouvrir le musée dans cette zone">Y aller</a>`;
			if (center) { cx = z[0] * ZONE + 16; cy = z[1] * ZONE + 16; if (scale < 1) scale = 1; }   // assez près pour voir les kubes
			schedule();
		}
		document.getElementById('gome').onclick = () => { cx = start.x; cy = start.y; if (scale < 0.5) scale = 0.5; schedule(); };
		const goXY = () => {
			const sx = document.getElementById('origin-x').value, sy = document.getElementById('origin-y').value;
			const x = Math.trunc(+sx), y = Math.trunc(+sy);
			if (sx !== '' && sy !== '' && Number.isFinite(x) && Number.isFinite(y)) select([x, y], true);
		};
		document.getElementById('origin-xy').onclick = goXY;
		for (const id of ['origin-x', 'origin-y']) document.getElementById(id).addEventListener('keydown', e => { if (e.key === 'Enter') goXY(); });
		// recherche : chaque mot doit être dans le nom du lieu ou le pseudo (sans casse ni accents) ; les lieux trouvés sont des
		// boutons sous la carte (40 au plus)
		const list = document.getElementById('mapzones'), find = document.getElementById('origin-find');
		const fill = () => {
			const words = norm(find.value).split(/\s+/).filter(Boolean);
			if (!words.length) { list.innerHTML = ''; return []; }
			const found = places.filter(z => words.every(w => z.key.includes(w)));
			list.innerHTML = found.slice(0, 40).map((z, i) => `<button type="button" data-i="${i}" title="Zone [${z[0]}][${z[1]}]${z[3] ? ' — ' + esc(z[3]) : ''}">${esc(z[2])}</button>`).join('')
				+ (found.length > 40 ? ` <i>+${found.length - 40} autres</i>` : '') + (found.length ? '' : '<i>Aucun lieu trouvé.</i>');
			list.found = found;
			return found;
		};
		find.oninput = fill;
		find.onkeydown = e => { if (e.key === 'Enter') { const f = fill(); if (f.length) select([f[0][0], f[0][1]], true); } };
		list.onclick = e => { const b = e.target.closest('button[data-i]'); if (b) { const z = list.found[+b.dataset.i]; select([z[0], z[1]], true); } };
		if (!index) info.textContent = 'La vue de loin n’est pas encore prête sur ce serveur : zoomez pour voir les zones.';
		draw();
	}
}
