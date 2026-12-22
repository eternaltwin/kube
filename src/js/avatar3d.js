// Aperçu 3D d'un personnage (Garde-robe), qu'on fait tourner à la souris ou au doigt : le même dessin que dans le jeu
// (renderer.js : compileAvatar, avatarCube, drawAvatar). Aussi les vignettes des chapeaux et motifs (snapshot).
import { compileAvatar, avatarCube, drawAvatar } from './renderer.js';
import { avatarLook } from './look.js';

// matrices 4x4 (colonnes, comme WebGL)
function perspective(fovy, aspect, near, far) {
	const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
	return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
function lookAt(e, t, up) {
	const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
	const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const z = norm(sub(e, t)), x = norm(cross(up, z)), y = cross(z, x);
	return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
}
function mul(a, b) {
	const o = new Array(16).fill(0);
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
	return o;
}

export class AvatarView {
	// canvas : où dessiner ; opts.drag : le faire tourner à la souris / au doigt ; opts.spin : tourne tout seul tant qu'on n'y touche pas
	constructor(canvas, opts = {}) {
		this.canvas = canvas;
		const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true, preserveDrawingBuffer: !!opts.keep });
		if (!gl) throw new Error('WebGL 2 indisponible');
		this.prog = compileAvatar(gl);
		this.vao = avatarCube(gl);
		this.yaw = opts.yaw ?? 0.5; this.pitch = opts.pitch ?? 0.15; this.dist = opts.dist ?? 4.5; this.lift = 0;   // lift : hauteur visée en plus (flèches haut/bas, Maj + glisser)
		this.p = null; this.spin = !!opts.spin;
		if (opts.drag) this.bindDrag();
		this.animate = !!(this.spin || opts.drag);   // aperçu vivant : les bras bougent ; vignettes : pose fixe
		if (this.spin || opts.drag) {
			let last = performance.now(), seen = true;
			new IntersectionObserver(l => { seen = l[l.length - 1].isIntersecting; }).observe(canvas);   // hors de l'écran : pas redessiné
			const loop = now => {
				if (!this.canvas.isConnected) return;
				if (this.spin && !this.dragging) this.yaw += (now - last) / 1000 * 0.6;
				last = now;
				if (seen) this.draw();
				requestAnimationFrame(loop);
			};
			requestAnimationFrame(loop);
		}
	}
	// id : numéro du joueur (couleurs d'origine) ; a : tableau de look_out ; swim : dans l'eau (maillot, palmes)
	set(id, a, swim = false) {
		this.p = { ...avatarLook(id, a), a: 0, swim: swim ? 1 : 0 };
		this.idle(performance.now() / 1000);
		this.draw();
	}
	bindDrag() {
		const c = this.canvas;
		c.style.cursor = 'grab'; c.style.touchAction = 'none';
		let sx = 0, sy = 0, y0 = 0, p0 = 0, l0 = 0, pan = false;
		c.addEventListener('pointerdown', e => {
			this.dragging = true; this.spin = false; c.setPointerCapture(e.pointerId); c.style.cursor = 'grabbing';
			sx = e.clientX; sy = e.clientY; y0 = this.yaw; p0 = this.pitch; l0 = this.lift;
			pan = e.shiftKey || e.button === 2;
		});
		c.addEventListener('contextmenu', e => e.preventDefault());
		c.addEventListener('pointermove', e => {
			if (!this.dragging) return;
			this.yaw = y0 - (e.clientX - sx) * 0.012;
			// Maj + glisser (ou clic droit) : monter ou descendre la vue ; sinon on tourne autour
			if (pan) this.setLift(l0 + (e.clientY - sy) * 0.006);
			else this.pitch = Math.max(-0.8, Math.min(1.2, p0 + (e.clientY - sy) * 0.008));
		});
		const up = () => { this.dragging = false; c.style.cursor = 'grab'; };
		c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
		c.addEventListener('wheel', e => { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: false });
		// clavier : flèches haut/bas pour viser la tête ou les pieds, gauche/droite pour tourner, + et - pour le zoom, 0 pour revenir
		window.addEventListener('keydown', e => {
			if (!c.isConnected || e.ctrlKey || e.altKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
			const r = c.getBoundingClientRect();
			if (r.bottom < 0 || r.top > innerHeight) return;   // aperçu hors de l'écran : les flèches font défiler la page
			const k = e.key;
			if (k === 'ArrowUp') this.setLift(this.lift + 0.08);
			else if (k === 'ArrowDown') this.setLift(this.lift - 0.08);
			else if (k === 'ArrowLeft') this.yaw += 0.12;
			else if (k === 'ArrowRight') this.yaw -= 0.12;
			else if (k === '+' || k === '=') this.zoom(0.9);
			else if (k === '-') this.zoom(1.1);
			else if (k === '0') { this.lift = 0; this.dist = 4.5; this.pitch = 0.15; }
			else return;
			e.preventDefault(); this.spin = false; this.draw();
		});
	}
	// bras au repos, comme dans le jeu (game.js, animOther : bobArms de Minecraft, en ticks de 1/20 s)
	idle(sec) {
		const p = this.p, age = sec * 20;
		p.rollR = -(Math.cos(age * 0.09) * 0.05 + 0.05); p.rollL = Math.cos(age * 0.09) * 0.05 + 0.05;
		p.armR = -Math.sin(age * 0.067) * 0.05; p.armL = Math.sin(age * 0.067) * 0.05;
	}
	setLift(v) { this.lift = Math.max(-0.8, Math.min(1.0, v)); }
	zoom(f) { this.dist = Math.max(1.6, Math.min(7, this.dist * f)); }
	draw() {
		const gl = this.gl, c = this.canvas, p = this.p;
		const dpr = window.devicePixelRatio || 1, w = Math.round(c.clientWidth * dpr) || c.width, h = Math.round(c.clientHeight * dpr) || c.height;
		if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
		gl.viewport(0, 0, c.width, c.height);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		if (!p) return;
		if (this.animate) this.idle(performance.now() / 1000);
		gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
		// grands chapeaux (haut-de-forme, sorcier) : on vise plus haut et on recule un peu, pour les voir en entier
		const tall = p.hat === 9 ? 0.5 : p.hat === 8 ? 0.25 : 0;
		const target = [0, 0, (p.swim ? 0.7 : 0.9) + tall / 2 + (this.lift || 0)], cp = Math.cos(this.pitch);   // dans l'eau : un peu plus bas, pour voir les palmes
		const dist = this.dist * (1 + tall / 1.9);
		const eye = [target[0] + dist * cp * Math.cos(this.yaw), target[1] + dist * cp * Math.sin(this.yaw), target[2] + dist * Math.sin(this.pitch)];
		// le dessin du jeu place le personnage par rapport à l'œil : la vue ne fait que tourner (lookAt depuis l'origine)
		const view = lookAt([0, 0, 0], [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]], [0, 0, 1]);
		const pv = mul(perspective(0.55, c.width / c.height, 0.05, 50), view);
		const { p: prog, u } = this.prog;
		gl.useProgram(prog);
		gl.uniformMatrix4fv(u.uProj, false, pv);
		gl.uniform1f(u.uFogD2, 1e9);
		gl.uniform1i(u.uLux, 0);
		gl.uniform1f(u.uSpread, 0);
		gl.bindVertexArray(this.vao);
		drawAvatar(gl, u, p, [-eye[0], -eye[1], -eye[2]]);
		gl.bindVertexArray(null);
	}
}

// vignette (image) d'un personnage : un seul aperçu caché pour toutes les vignettes de la page
let shot = null;
export function snapshot(id, a, { w = 72, h = 140, yaw = 0.5, swim = false } = {}) {
	if (!shot) {
		const c = document.createElement('canvas');
		c.style.cssText = 'position:absolute;left:-9999px;top:0';
		document.body.appendChild(c);
		shot = new AvatarView(c, { keep: true });
	}
	shot.canvas.style.width = w + 'px'; shot.canvas.style.height = h + 'px';
	shot.yaw = yaw; shot.pitch = 0.12; shot.dist = 4;
	shot.set(id, a, swim);
	return shot.canvas.toDataURL();
}
