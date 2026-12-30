// Essai : avancer sur un pont en diagonale (kubes coin à coin, ou en escalier) sans dériver ni tomber, comme sur un pont droit.
// 1) La physique du jeu (Game.doMove) est rejouée ici, avec et sans l'aide (diagAssist), pour des directions plus ou moins décalées.
// 2) Avec une adresse : un joueur court à fond le long d'un pont en diagonale, le regard décalé ; l'anti-triche (temps réel et
//    polling) ne doit ni le corriger ni le noter. Base de TEST.
// usage (Docker) : docker compose exec app node tools/test/pont_diagonal_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
// le jeu s'importe hors d'un navigateur : une page vide suffit, rien n'est affiché
const vide = new Proxy(function () { }, { get: (t, k) => k === 'baseURI' ? 'http://localhost/' : k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : vide, apply: () => vide, construct: () => vide, set: () => true });
for (const k of ['document', 'localStorage', 'location', 'window', 'addEventListener', 'matchMedia', 'MutationObserver', 'HTMLScriptElement', 'Image', 'Worker']) try { globalThis[k] ??= vide; } catch { }
const { Game } = await import('../../src/js/game.js');

let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };

// ------------------------------------------------------------------ 1) physique
const Z = 10, N = 40;
const joueur = (cells, x, y, aide) => {
	const g = Object.create(Game.prototype), set = new Set(cells.map(c => c.join(',')));
	Object.assign(g, {
		px: x, py: y, pz: Z + 1, angle: 0, gravity: 0, swimming: false, swimDistance: 0, pushPower: 0, walking: false, flying: false, standingBlock: null,
		jumpReq: false, lastBlock: null, fadeFX: null, state: { items: {}, stats: { distance: 0, farthest: 0 }, power: 1 },
		get: (a, b, c) => c === Z && set.has(a + ',' + b) ? 1 : 0, has: (a, b, c) => c === Z && set.has(a + ',' + b),
	});
	if (!aide) g.diagAssist = () => null;
	return g;
};
// avance vers l'angle a jusqu'au bout du pont : vrai si l'on y arrive sans tomber (60 images par seconde, sous-pas du jeu : frame)
const traverse = (g, a, speed, len) => {
	const tmod = 40 / 60, k = Math.ceil(tmod * 10 * Math.max(1, speed / 0.3)), x0 = g.px, y0 = g.py;
	g.angle = a;
	for (let i = 0; i < 3000; i++) {
		for (let j = 0; j < k; j++) g.doMove(tmod / k, speed, 0);
		if (g.pz < Z + 0.9) return false;
		if (Math.hypot(g.px - x0, g.py - y0) >= len) return true;
	}
	return false;
};
const ponts = {
	'droit': { cells: (sx) => Array.from({ length: N }, (_, i) => [i * sx, 0]), dir: sx => sx > 0 ? 0 : Math.PI, len: N - 4 },
	'coin à coin': { cells: (sx, sy) => Array.from({ length: N }, (_, i) => [i * sx, i * sy]), dir: (sx, sy) => Math.atan2(sy, sx), len: (N - 4) * Math.SQRT2 },
	'en escalier': { cells: (sx, sy) => Array.from({ length: 2 * N }, (_, i) => [Math.ceil(i / 2) * sx, Math.floor(i / 2) * sy]), dir: (sx, sy) => Math.atan2(sy, sx), len: (N - 4) * Math.SQRT2 },
};
const VIT = { marche: 0.15, 'course x4': 0.6 }, bilan = {};
for (const [nom, p] of Object.entries(ponts)) for (const aide of [false, true]) {
	for (const [v, speed] of Object.entries(VIT)) {
		const reussi = [];
		for (let off = -45; off <= 45; off++) {
			let tous = true;
			for (const sx of [1, -1]) for (const sy of [1, -1]) for (const e of [-0.2, 0, 0.2]) {
				// départ sur la ligne du milieu du pont, ou 0,2 kube à côté
				const m = nom === 'en escalier' ? 0.25 : 0;
				const g = joueur(p.cells(sx, sy), 0.5 + (m - e * 0.7 * sy * sx) * sx, 0.5 + (-m + e * 0.7 * sx * sy) * sy, aide);
				if (!traverse(g, p.dir(sx, sy) + off * Math.PI / 180, speed, p.len)) tous = false;
			}
			if (tous) reussi.push(off);
		}
		const t = reussi.length ? `de ${reussi[0]}° à ${reussi.at(-1)}° (${reussi.length} directions sur 91)` : 'aucune direction';
		console.log(`     pont ${nom}, ${v}, ${aide ? 'APRÈS' : 'AVANT'} : traversé ${t}`);
		bilan[`${nom} ${v} ${aide}`] = reussi;
	}
}
const plage = (l, d) => Array.from({ length: 2 * d + 1 }, (_, i) => i - d).every(o => l.includes(o));
for (const v of Object.keys(VIT)) {
	ok(plage(bilan[`coin à coin ${v} true`], 33), `coin à coin, ${v} : traversé jusqu'à 33° d'écart`, bilan[`coin à coin ${v} true`]);
	ok(plage(bilan[`en escalier ${v} true`], 33), `en escalier, ${v} : traversé jusqu'à 33° d'écart`, bilan[`en escalier ${v} true`]);
	ok(String(bilan[`droit ${v} true`]) === String(bilan[`droit ${v} false`]), `pont droit, ${v} : rien ne change`);
	ok(![-45, 45].some(o => bilan[`coin à coin ${v} true`].includes(o)), `coin à coin, ${v} : on peut toujours quitter le pont par le côté`);
}
{	// grande surface, bord en diagonale large : la direction du joueur n'est pas touchée
	const plein = [], bord = [];
	for (let x = -20; x < 20; x++) for (let y = -20; y < 20; y++) { plein.push([x, y]); if (x - y >= 0 && x - y <= 2) bord.push([x, y]); }
	let touche = 0;
	for (const cells of [plein, bord]) for (let k = 0; k < 360; k += 3) for (const [x, y] of [[2.5, 1.5], [3.2, 2.8], [2.1, 1.9]]) {
		const g = joueur(cells, x, y, true);
		if (g.has(Math.floor(x), Math.floor(y), Z) && g.diagAssist(k * Math.PI / 180) !== null) touche++;
	}
	ok(touche === 0, 'sur une surface de 3 kubes de large ou plus : aucune aide', touche);
}

// ------------------------------------------------------------------ 2) anti-triche
if (process.argv[2]) {
	const SITE = process.argv[2].replace(/\/?$/, '/'), wait = ms => new Promise(r => setTimeout(r, ms));
	const { hashPassword } = await import('../../server/core/passwords.mjs');
	const { moveSpeed } = await import('../../server/game/anticheat.mjs');
	const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
	await db.connect();
	const pseudo = 'Pont' + Math.random().toString(36).slice(2, 7), X = 9728, Y = 9728, L = 600, H = 20;
	const id = (await db.query(`INSERT INTO players (pseudo, pass_hash, items) VALUES ($1, $2, '{"baskets":3}') RETURNING id`, [pseudo, await hashPassword('motdepasse123')])).rows[0].id;
	let cookie = '';
	const call = async (a, b = {}) => {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
		return r.json();
	};
	const kube = i => [(X + i) >> 8, (Y + i) >> 8, ((X + i) & 255) | (((Y + i) & 255) << 8) | (H << 16)];
	try {
		for (let i = 0; i < L; i++) await db.query('INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, 1) ON CONFLICT (gx, gy, addr) DO UPDATE SET block = 1', kube(i));
		await call('login', { pseudo, pass: 'motdepasse123' });
		const r = await call('play', { tz: -60 });
		const P = [X + 2.5, Y + 2.5, H + 1];
		await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc' WHERE id = $4`, [...P, id]);
		await call('poll', { rev: 0, play: r.play, pos: [...P, 0] });
		const ws = new WebSocket(SITE.replace(/^http/, 'ws') + 'ws');
		await new Promise(f => ws.onopen = f);
		let fix = 0;
		ws.onmessage = e => { if (JSON.parse(e.data).t === 'fix') fix++; };
		ws.send(JSON.stringify({ t: 'hello', token: r.rt }));
		await wait(300);
		// avancer + se décaler (la plus grande vitesse du jeu : 6 x 4 x √2), pas ramené sur la diagonale du pont, regard à 10° de cette diagonale
		const v = moveSpeed({ items: '{"baskets":3}' }) / 1.03, ang = 35 * Math.PI / 180;
		let d = 0, corr = 0, lastPoll = Date.now(), t = Date.now();
		const t0 = t;
		while (d < (L - 10) * Math.SQRT2 && Date.now() - t0 < 30000) {
			await wait(100);
			const n = Date.now(); d += v * (n - t) / 1000; t = n;
			const p = [P[0] + d / Math.SQRT2, P[1] + d / Math.SQRT2];
			ws.send(JSON.stringify({ t: 'pos', x: p[0], y: p[1], z: P[2], a: ang }));
			if (n - lastPoll >= 2000) { lastPoll = n; if ((await call('poll', { rev: 1, play: r.play, pos: [...p, P[2], ang] })).correct) corr++; }
		}
		await wait(800);
		const notes = (await db.query('SELECT kind, detail FROM cheat_log WHERE player_id = $1', [id])).rows;
		ok(!fix && !corr && !notes.length, `course à fond sur ${Math.round(d)} kubes de pont en diagonale : ni corrigé, ni noté`, { fix, corr, notes });
		ws.close();
	} finally {
		for (let i = 0; i < L; i++) await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', kube(i));
		await db.query('DELETE FROM players WHERE id = $1', [id]);
		await db.end();
	}
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
