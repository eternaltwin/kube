// Mode diagnostic (jouer.html?diag) : pour trouver ce qui ralentit le jeu sur un téléphone. Affiche les images par seconde,
// la taille de l'image calculée et la puce graphique, avec des boutons qui coupent un effet à la fois (Renderer.diag,
// Renderer.diagFx). Les boutons changent l'image : ils ne servent qu'à mesurer, rien n'est enregistré.
export function diag(game) {
	const R = game.renderer, gl = R.gl;
	R.diag = { noPre: !!R.tiled, noShadow: false, scale: 1, noWorld: false, extraDraws: 0, extraCalls: 0, noFinal: false };   // (pré-passe : coupée d'office sur une puce de téléphone)
	const fx = { noHalo: false, noRays: false, noClouds: false };
	const ext = gl.getExtension('WEBGL_debug_renderer_info');
	const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

	const box = document.createElement('div');
	box.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99999;background:rgba(0,0,0,.75);color:#fff;font:12px/1.35 monospace;'
		+ 'padding:6px;border-radius:6px;max-width:250px;pointer-events:auto;user-select:none;-webkit-user-select:none';
	const info = document.createElement('div');
	box.appendChild(info);
	const btns = document.createElement('div');
	btns.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:4px';
	box.appendChild(btns);
	document.body.appendChild(box);

	const shows = [];
	const btn = (label, get, toggle) => {
		const b = document.createElement('button');
		b.style.cssText = 'font:12px monospace;padding:4px 6px;border:0;border-radius:4px;color:#000';
		const show = () => { const v = get(); b.textContent = label + ' : ' + v; b.style.background = v === 'oui' || v === '100 %' ? '#9e9' : '#f99'; };
		const act = e => { e.preventDefault(); e.stopPropagation(); toggle(); show(); reset(); };
		b.addEventListener('touchend', act); b.addEventListener('click', act);
		b.addEventListener('touchstart', e => e.stopPropagation());
		show(); btns.appendChild(b); shows.push(show);
		return b;
	};
	const yn = v => v ? 'non' : 'oui';
	btn('Pré-passe', () => yn(R.diag.noPre), () => { R.diag.noPre = !R.diag.noPre; });
	btn('Ombres', () => yn(R.diag.noShadow), () => { R.diag.noShadow = !R.diag.noShadow; });
	btn('Halo', () => yn(fx.noHalo), () => { fx.noHalo = !fx.noHalo; R.diagFx(fx); });
	btn('Rayons', () => yn(fx.noRays), () => { fx.noRays = !fx.noRays; R.diagFx(fx); });
	btn('Nuages', () => yn(fx.noClouds), () => { fx.noClouds = !fx.noClouds; R.diagFx(fx); });
	// envoi anticipé : 1 en jeu (voir Renderer.render) ; 0 : jamais, 2 : fréquent (essai)
	const EF = ['non', 'oui', 'fréquent'];
	btn('Envoi anticipé', () => EF[R.earlyFlush | 0], () => { R.earlyFlush = ((R.earlyFlush | 0) + 1) % 3; });
	const scales = [1, 0.75, 0.5];
	btn('Image', () => Math.round(R.diag.scale * 100) + ' %', () => { R.diag.scale = scales[(scales.indexOf(R.diag.scale) + 1) % scales.length]; R.invalidateSize && R.invalidateSize(); });

	// appels à WebGL pendant render : chaque fonction de la carte comptée (dessins à part). Sur iPhone, chaque appel passe par un
	// autre processus du navigateur avant d'arriver à la carte : leur nombre peut coûter plus que les pixels
	let nCall = 0, nDraw = 0, perCall = 0, perDraw = 0;
	const proto = Object.getPrototypeOf(gl);
	for (const k of Object.getOwnPropertyNames(proto)) {
		const d = Object.getOwnPropertyDescriptor(proto, k);
		if (!d || typeof d.value !== 'function' || k === 'constructor') continue;
		const f = d.value, draw = k.startsWith('draw');
		gl[k] = function () { nCall++; if (draw) nDraw++; return f.apply(gl, arguments); };
	}
	// temps passé dans render (JavaScript : préparer et envoyer le dessin, sans l'attendre)
	let jsT = 0, jsN = 0;
	const render0 = R.render.bind(R);
	// mesure précise : après l'image normale, la même encore 4 fois, en attendant que la carte graphique ait tout fini avant
	// et après (lecture d'un point de l'image : il faut que tout soit dessiné). Le temps ne dépend plus des rendez-vous de
	// l'écran (une image toutes les 16,7 ms) : c'est le vrai temps de la carte pour une image. 4 : la carte d'ombre est refaite
	// une fois sur deux, comme en jeu
	// (precise.one : une seule image, celle du jeu, entre deux attentes : son temps dans le cours normal du jeu, carte graphique
	// au repos entre deux images, alors que les 4 à la suite la gardent occupée)
	const px = new Uint8Array(4), precise = { on: false, one: false, list: [] };
	const sync = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
	R.render = (cam, opts) => {
		const one = precise.on && precise.one;
		if (one) sync();
		const t = performance.now(); nCall = nDraw = 0; render0(cam, opts);
		if (one) { sync(); precise.list.push(performance.now() - t); }
		jsT += performance.now() - t; jsN++; perCall = nCall; perDraw = nDraw;
		if (precise.on && !one) {
			sync();
			const t0 = performance.now();
			for (let i = 0; i < 4; i++) render0(cam, opts);
			sync();
			precise.list.push((performance.now() - t0) / 4);
		}
	};

	// « Mesurer » : sans bouger, chaque réglage tour à tour (1,5 s pour s'installer, 3 s de mesure), même vue pour tous
	const res = document.createElement('div');
	res.style.cssText = 'white-space:pre;margin-top:4px;font-size:11px';
	box.appendChild(res);
	const wait = ms => new Promise(r => setTimeout(r, ms));
	let running = false;
	const mb = document.createElement('button');
	mb.style.cssText = 'font:12px monospace;padding:4px 6px;border:0;border-radius:4px;color:#000;background:#fd6';
	mb.textContent = 'Mesurer (sans bouger, 55 s)';
	const measure = async e => {
		e.preventDefault(); e.stopPropagation();
		if (running) return;
		running = true;
		box.style.maxWidth = 'calc(100vw - 8px)';
		const keep = { ...R.diag }, keepFx = { ...fx }, keepRes = R.res, keepWatch = R.fx, keepEarly = R.earlyFlush | 0;
		R.res = 1;   // (résolution adaptative arrêtée pendant la mesure : chaque réglage à la même taille)
		const set = (d, f) => {
			R.diag.noPre = d.noPre; R.diag.noShadow = d.noShadow;
			R.diag.noWorld = !!d.noWorld; R.diag.extraDraws = d.extraDraws || 0; R.diag.extraCalls = d.extraCalls || 0;
			R.fx = d.noWatch ? 0 : keepWatch; R.earlyFlush = d.early ?? keepEarly;
			if (R.diag.scale !== d.scale) { R.diag.scale = d.scale; R.invalidateSize && R.invalidateSize(); }
			if (fx.noHalo !== f.noHalo || fx.noRays !== f.noRays || fx.noClouds !== f.noClouds) { Object.assign(fx, f); R.diagFx(fx); }
		};
		const base = { noPre: !!R.tiled, noShadow: false, scale: 1, early: 1 }, none = { noHalo: false, noRays: false, noClouds: false };
		// (les effets de la Montre un par un : boutons ci-dessus. Ici : ce qui ne dépend pas des pixels — image réduite, terrain
		// retiré, dessins et appels en plus)
		const cases = [
			['tout', base, none],
			['image 50 %', { ...base, scale: 0.5 }, none],
			['image 25 %', { ...base, scale: 0.25 }, none],
			['sans ombres', { ...base, noShadow: true }, none],
			['sans Montre', { ...base, noWatch: true }, none],
			['sans terrain', { ...base, noWorld: true }, none],
			['+300 dessins', { ...base, extraDraws: 300 }, none],
			['+3000 appels', { ...base, extraCalls: 3000 }, none],
			['sans envoi ant.', { ...base, early: 0 }, none],
			['envoi fréquent', { ...base, early: 2 }, none],
			['tout (encore)', base, none],
		];
		const out = [];
		for (const [name, d, f] of cases) {
			res.textContent = out.join('\n') + '\n… ' + name;
			set(d, f);
			await wait(1500);
			const t0 = performance.now(); let n = 0, worst = 0, last = t0; jsT = 0; jsN = 0;
			const dc = perDraw, cc = perCall;
			await new Promise(done => {
				const step = t => { n++; worst = Math.max(worst, t - last); last = t; if (t - t0 < 3000) requestAnimationFrame(step); else done(); };
				requestAnimationFrame(step);
			});
			const ms = (last - t0) / Math.max(1, n);
			out.push(`${name.padEnd(14)}${ms.toFixed(1).padStart(5)} ms ${(1000 / ms).toFixed(0).padStart(2)} i/s pire ${worst.toFixed(0).padStart(3)} JS ${(jsT / Math.max(1, jsN)).toFixed(1)} ${String(dc).padStart(4)}d ${String(cc).padStart(5)}a`);
		}
		set(keep, keepFx);
		R.res = keepRes;
		shows.forEach(f => f());
		res.textContent = out.join('\n');
		running = false;
	};
	mb.addEventListener('touchend', measure); mb.addEventListener('click', measure);
	mb.addEventListener('touchstart', e => e.stopPropagation());
	btns.appendChild(mb);

	// « Mesure précise » : le vrai temps de la carte graphique pour une image (voir precise), réglage par réglage. Chaque
	// ligne : temps médian, et ce que le réglage fait gagner par rapport à « tout »
	const pb = document.createElement('button');
	pb.style.cssText = mb.style.cssText;
	pb.textContent = 'Mesure précise (sans bouger, 50 s)';
	const measurePrecise = async e => {
		e.preventDefault(); e.stopPropagation();
		if (running) return;
		running = true;
		box.style.maxWidth = 'calc(100vw - 8px)';
		const keep = { ...R.diag }, keepFx = { ...fx }, keepRes = R.res, keepWatch = R.fx, keepEarly = R.earlyFlush | 0;
		R.res = 1;
		const none = { noHalo: false, noRays: false, noClouds: false };
		const set = (d, f) => {
			R.diag.noPre = d.noPre ?? !!R.tiled; R.diag.noShadow = !!d.noShadow; R.diag.noWorld = !!d.noWorld; R.diag.noFinal = !!d.noFinal;
			R.diag.extraDraws = 0; R.diag.extraCalls = 0;
			R.fx = d.noWatch ? 0 : keepWatch; R.earlyFlush = d.early ?? 1; precise.one = !!d.one;
			const s = d.scale || 1;
			if (R.diag.scale !== s) { R.diag.scale = s; R.invalidateSize && R.invalidateSize(); }
			if (fx.noHalo !== f.noHalo || fx.noRays !== f.noRays || fx.noClouds !== f.noClouds) { Object.assign(fx, f); R.diagFx(fx); }
		};
		const cases = [
			['tout', {}, none],
			['une image (jeu)', { one: true }, none],
			['une, sans envoi', { one: true, early: 0 }, none],
			['une, fréquent', { one: true, early: 2 }, none],
			['sans halo', {}, { ...none, noHalo: true }],
			['sans rayons', {}, { ...none, noRays: true }],
			['sans nuages', {}, { ...none, noClouds: true }],
			['sans passe fin.', { noFinal: true }, none],
			['sans carte omb.', { noShadow: true }, none],
			['sans terrain', { noWorld: true }, none],
			['sans Montre', { noWatch: true }, none],
			['image 50 %', { scale: 0.5 }, none],
			['tout (encore)', {}, none],
		];
		const out = [];
		let ref = 0;
		for (const [name, d, f] of cases) {
			res.textContent = out.join('\n') + '\n… ' + name;
			set(d, f);
			await wait(800);
			precise.list = []; precise.on = true;
			await wait(2800);
			precise.on = false;
			const a = precise.list.slice(1).sort((x, y) => x - y), med = a.length ? a[a.length >> 1] : NaN;
			if (name === 'tout') ref = med;
			out.push(`${name.padEnd(16)}${med.toFixed(1).padStart(5)} ms` + (name === 'tout' ? `  (${a.length} mesures)` : `  ${(med - ref >= 0 ? '+' : '') + (med - ref).toFixed(1)}`));
		}
		set(keep, keepFx);
		R.earlyFlush = keepEarly;
		R.res = keepRes;
		shows.forEach(f => f());
		res.textContent = out.join('\n');
		running = false;
	};
	pb.addEventListener('touchend', measurePrecise); pb.addEventListener('click', measurePrecise);
	pb.addEventListener('touchstart', e => e.stopPropagation());
	btns.appendChild(pb);

	// temps du processeur pour toute une image du jeu (logique, interface et envoi du dessin), moyenne sur 2 s
	let cpuT = 0, cpuN = 0, cpuMs = 0;
	const frame0 = game.frame;
	game.frame = function (t) {   // (seulement les images dessinées : en mode 2010, une sur deux ou trois ne fait qu'attendre)
		const t0 = performance.now(), d0 = this.framesDrawn;
		frame0.call(this, t);
		if (this.framesDrawn !== d0) { cpuT += performance.now() - t0; cpuN++; }
	};
	// images par seconde : comptées sur les 2 dernières secondes, remises à zéro à chaque bouton
	let frames = [], minFps = Infinity;
	function reset() { frames = []; minFps = Infinity; }
	const tick = t => {
		frames.push(t);
		while (frames.length && t - frames[0] > 2000) frames.shift();
		requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
	setInterval(() => {
		const n = frames.length, fps = n > 1 ? (n - 1) * 1000 / (frames[n - 1] - frames[0]) : 0;
		let worst = 0; for (let i = 1; i < n; i++) worst = Math.max(worst, frames[i] - frames[i - 1]);
		if (n > 30) minFps = Math.min(minFps, fps);
		const c = R.canvas;
		if (cpuN >= 10) { cpuMs = cpuT / cpuN; cpuT = cpuN = 0; }
		// carte graphique : temps de dessin mesuré par elle-même (mode HD) ; « non mesurable » : le navigateur ne le donne pas
		const gpuTxt = R.gpuMs != null ? `${R.gpuMs.toFixed(1)} ms` : R._gpuTimer() ? '…' : 'non mesurable ici';
		info.textContent = `${fps.toFixed(1)} i/s (pire image ${worst.toFixed(0)} ms)\n`
			+ `processeur ${cpuMs.toFixed(1)} ms par image${R.hd ? `, carte graphique ${gpuTxt}` : ''}\n`
			+ `écran ${c.width}×${c.height}, calcul ${R.bufW}×${R.bufH}\n`
			+ (R.hd ? `résolution ${R.res === 'auto' ? 'auto' : Math.round(R.res * 100) + ' %'} : ${Math.round(R._hdScale() * 100)} %\n` : '')
			+ `HD ${R.hd ? 'oui' : 'non'}, montre ${['aucune', 'Jour', 'Crépuscule', 'Nuit', 'Temps réel'][R.fx] || R.fx}, dpr ${window.devicePixelRatio}\n`
			+ `${Math.round((R.triCount || 0) / 1000)}k triangles, ${perDraw} dessins, ${perCall} appels WebGL par image\n${gpu}`;
		info.style.whiteSpace = 'pre-wrap';
	}, 500);
}
