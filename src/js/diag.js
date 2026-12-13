// Mode diagnostic (jouer.html?diag) : pour trouver ce qui ralentit le jeu sur un téléphone. Affiche les images par seconde,
// la taille de l'image calculée et la puce graphique, avec des boutons qui coupent un effet à la fois (Renderer.diag,
// Renderer.diagFx). Les boutons changent l'image : ils ne servent qu'à mesurer, rien n'est enregistré.
export function diag(game) {
	const R = game.renderer, gl = R.gl;
	R.diag = { noPre: !!R.tiled, noShadow: false, scale: 1 };   // (pré-passe : coupée d'office sur une puce de téléphone)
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
	const scales = [1, 0.75, 0.5];
	btn('Image', () => Math.round(R.diag.scale * 100) + ' %', () => { R.diag.scale = scales[(scales.indexOf(R.diag.scale) + 1) % scales.length]; R.invalidateSize && R.invalidateSize(); });

	// temps passé dans render (JavaScript : préparer et envoyer le dessin, sans l'attendre)
	let jsT = 0, jsN = 0;
	const render0 = R.render.bind(R);
	R.render = (cam, opts) => { const t = performance.now(); render0(cam, opts); jsT += performance.now() - t; jsN++; };

	// « Mesurer » : sans bouger, chaque réglage tour à tour (1,5 s pour s'installer, 3 s de mesure), même vue pour tous
	const res = document.createElement('div');
	res.style.cssText = 'white-space:pre;margin-top:4px;font-size:11px';
	box.appendChild(res);
	const wait = ms => new Promise(r => setTimeout(r, ms));
	let running = false;
	const mb = document.createElement('button');
	mb.style.cssText = 'font:12px monospace;padding:4px 6px;border:0;border-radius:4px;color:#000;background:#fd6';
	mb.textContent = 'Mesurer (sans bouger, 40 s)';
	const measure = async e => {
		e.preventDefault(); e.stopPropagation();
		if (running) return;
		running = true;
		box.style.maxWidth = 'calc(100vw - 8px)';
		const keep = { ...R.diag }, keepFx = { ...fx };
		const set = (d, f) => {
			R.diag.noPre = d.noPre; R.diag.noShadow = d.noShadow;
			if (R.diag.scale !== d.scale) { R.diag.scale = d.scale; R.invalidateSize && R.invalidateSize(); }
			if (fx.noHalo !== f.noHalo || fx.noRays !== f.noRays || fx.noClouds !== f.noClouds) { Object.assign(fx, f); R.diagFx(fx); }
		};
		const base = { noPre: !!R.tiled, noShadow: false, scale: 1 }, none = { noHalo: false, noRays: false, noClouds: false };
		const cases = [
			['tout', base, none],
			['sans halo', base, { ...none, noHalo: true }],
			['sans ombres', { ...base, noShadow: true }, none],
			['sans nuages', base, { ...none, noClouds: true }],
			['sans rayons', base, { ...none, noRays: true }],
			[R.tiled ? 'avec pré-passe' : 'sans pré-passe', { ...base, noPre: !base.noPre }, none],
			['image 50 %', { ...base, scale: 0.5 }, none],
			['tout (encore)', base, none],
		];
		const out = [];
		for (const [name, d, f] of cases) {
			res.textContent = out.join('\n') + '\n… ' + name;
			set(d, f);
			await wait(1500);
			const t0 = performance.now(); let n = 0, worst = 0, last = t0; jsT = 0; jsN = 0;
			await new Promise(done => {
				const step = t => { n++; worst = Math.max(worst, t - last); last = t; if (t - t0 < 3000) requestAnimationFrame(step); else done(); };
				requestAnimationFrame(step);
			});
			const ms = (last - t0) / Math.max(1, n);
			out.push(`${name.padEnd(15)}${ms.toFixed(1).padStart(5)} ms ${(1000 / ms).toFixed(0).padStart(2)} i/s  pire ${worst.toFixed(0).padStart(3)}  JS ${(jsT / Math.max(1, jsN)).toFixed(1)}`);
		}
		set(keep, keepFx);
		shows.forEach(f => f());
		res.textContent = out.join('\n');
		running = false;
	};
	mb.addEventListener('touchend', measure); mb.addEventListener('click', measure);
	mb.addEventListener('touchstart', e => e.stopPropagation());
	btns.appendChild(mb);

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
		info.textContent = `${fps.toFixed(1)} i/s (pire image ${worst.toFixed(0)} ms)\n`
			+ `écran ${c.width}×${c.height}, calcul ${R.bufW}×${R.bufH}\n`
			+ `HD ${R.hd ? 'oui' : 'non'}, montre ${['aucune', 'Jour', 'Crépuscule', 'Nuit'][R.fx] || R.fx}, dpr ${window.devicePixelRatio}\n`
			+ `${Math.round((R.triCount || 0) / 1000)}k triangles\n${gpu}`;
		info.style.whiteSpace = 'pre-wrap';
	}, 500);
}
