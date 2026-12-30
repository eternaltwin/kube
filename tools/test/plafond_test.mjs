// Essai : pas de plafond invisible en haut du monde (32 kubes). On saute et on marche au-dessus, sans rien pouvoir y poser.
// 1) La physique du jeu (Game.doMove) est rejouée ici : saut sous l'ancien plafond, Super Ressort sur la dernière couche.
// 2) Avec une adresse : les mêmes sauts en temps réel et au polling ne sont ni corrigés ni notés ; plus haut qu'aucun saut, ou
//    immobile en l'air au-dessus du monde : toujours pris. Base de TEST (crée des comptes et des kubes loin de tout, puis les efface).
// usage (Docker) : docker compose exec app node tools/test/plafond_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import WebSocket from 'ws';
// le jeu s'importe hors d'un navigateur : une page vide suffit, rien n'est affiché
const vide = new Proxy(function () { }, { get: (t, k) => k === 'baseURI' ? 'http://localhost/' : k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : vide, apply: () => vide, construct: () => vide, set: () => true });
for (const k of ['document', 'localStorage', 'location', 'window', 'addEventListener', 'matchMedia', 'MutationObserver', 'HTMLScriptElement', 'Image', 'Worker']) try { globalThis[k] ??= vide; } catch { }
const { Game } = await import('../../src/js/game.js');
const { SKY_MAX } = await import('../../server/game/anticheat.mjs');

let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const SUPER = 78, KUBE = 3, X = 310 * 32 + 10, Y = 300 * 32 + 10;   // loin de tout, en pleine mer
// tour carrée de 3 x 3, pleine jusqu'à la couche 31 ; un Super Ressort dans un coin ; la mer (z = 0) autour
const tour = [];
for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let z = 1; z <= 31; z++) tour.push([X + dx, Y + dy, z, dx === 1 && dy === 1 && z === 31 ? SUPER : KUBE]);
const mur = new Map(tour.map(([x, y, z, b]) => [`${x},${y},${z}`, b]));

// ------------------------------------------------------------------ 1) physique
const joueur = (x, y, z) => {
	const g = Object.create(Game.prototype), get = (a, b, c) => c < 0 || c > 31 ? 0 : c === 0 ? 2 : mur.get(`${a},${b},${c}`) ?? 0;
	return Object.assign(g, {
		px: x, py: y, pz: z, angle: 0, gravity: 0, swimming: false, swimDistance: 0, pushPower: 0, walking: false, flying: false, standingBlock: null,
		jumpReq: false, lastBlock: null, fadeFX: null, state: { items: {}, stats: { distance: 0, farthest: 0 }, power: 1 }, get, has: (a, b, c) => get(a, b, c) > 0,
	});
};
// joue n images (40 par seconde, sous-pas du jeu) ; positions toutes les 0,1 s, jusqu'à toucher l'eau ou le sol si stop
const joue = (g, n, speed, stop) => {
	const out = [];
	for (let i = 1; i <= n; i++) {
		for (let j = 0; j < 20; j++) g.doMove(1 / 20, speed, 0);
		if (i % 4 === 0) out.push([g.px, g.py, g.pz, g.swimming ? 2 : 0]);
		if (stop && i > 10 && g.pz < 1.01) { out.push([g.px, g.py, g.pz, 2]); break; }
	}
	return out;
};
const top = l => Math.max(...l.map(p => p[2]));
const P0 = [X + 0.5, Y + 0.5, 32], R0 = [X + 1.5, Y + 1.5, 32];
let g = joueur(...P0);
g.jumpReq = true;
const saut = joue(g, 40, 0);
ok(top(saut) > 33 && top(saut) < 33.5 && g.pz === 32, 'saut depuis le haut du monde (pieds à 32) : ~1,25 kube, retour à 32', [top(saut), g.pz]);
g = joueur(...R0);
const rebonds = joue(g, 200, 0);
ok(top(rebonds) > 47.5 && top(rebonds) < SKY_MAX, `Super Ressort sur la dernière couche : ${top(rebonds).toFixed(1)} (le serveur accepte ${SKY_MAX})`, top(rebonds));
// le plus long saut possible : Super Ressort en haut du monde, en courant en diagonale, puis chute jusqu'à la mer
g = joueur(...R0);
joue(g, 1, 0);
g.angle = Math.PI / 4;
const grand = joue(g, 400, 0.15 * 4 * Math.SQRT2, true);
ok(grand.length > 22 && grand.length < 30, `grand saut jusqu'à la mer : ${(grand.length / 10).toFixed(1)} s, ${Math.hypot(g.px - R0[0], g.py - R0[1]).toFixed(0)} kubes`, grand.length);
{	// une vraie voûte arrête toujours la tête
	const h = joueur(X + 0.5, Y + 0.5, 32), get = h.get;
	h.pz = 28; h.get = (a, b, c) => c >= 28 && c < 31 ? 0 : get(a, b, c); h.has = (a, b, c) => h.get(a, b, c) > 0; h.jumpReq = true;
	ok(top(joue(h, 40, 0)) <= 29.5, 'sous un kube, la tête est toujours arrêtée');
}

// ------------------------------------------------------------------ 2) serveur
if (process.argv[2]) {
	const SITE = process.argv[2].replace(/\/?$/, '/');
	const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
	await db.connect();
	const wait = ms => new Promise(r => setTimeout(r, ms)), ids = [];
	const addr = (x, y, z) => [x >> 8, y >> 8, (x & 255) | ((y & 255) << 8) | (z << 16)];
	const compte = async (at) => {
		let cookie = '';
		const call = async (a, b = {}) => {
			const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
			for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
			return r.json();
		};
		await db.query("UPDATE players SET created_at = created_at - INTERVAL '2 hours'");
		const pseudo = 'Plaf' + Math.random().toString(36).slice(2, 8);
		await call('register', { pseudo, pass: 'motdepasse123' });
		const id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
		ids.push(id);
		await db.query('UPDATE players SET items = $1, inv = $2 WHERE id = $3', [JSON.stringify({ baskets: 3 }), JSON.stringify({ [KUBE]: 10 }), id]);
		const r = await call('play', { tz: -60 });
		await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', pos_last = now() AT TIME ZONE 'utc', ac_swim = 0, ac_air = 0,
			safe_x = $1, safe_y = $2, safe_z = $3 WHERE id = $4`, [...at, id]);
		const p = await call('poll', { rev: 1, play: r.play, pos: [...at, 0] });
		const notes = async () => (await db.query('SELECT kind, detail FROM cheat_log WHERE player_id = $1', [id])).rows;
		return { id, play: r.play, rt: r.rt, call, notes, correct: p.correct };
	};
	// envoie une suite de positions (une par 0,1 s) au temps réel, et une sur 20 au polling, comme le jeu
	const suit = async (P, l, ang) => {
		const ws = new WebSocket(SITE.replace('http', 'ws') + 'ws'), fix = [];
		await new Promise(res => ws.on('open', res));
		ws.on('message', m => { try { const d = JSON.parse(m); if (d.t === 'fix') fix.push([d.x, d.y, d.z]); } catch { } });
		ws.send(JSON.stringify({ t: 'hello', token: P.rt }));
		await wait(400);
		const t0 = Date.now(), polls = [];
		for (let i = 0; i < l.length; i++) {
			const [x, y, z, s] = l[i];
			ws.send(JSON.stringify({ t: 'pos', x, y, z, a: ang, s }));
			if (i % 20 === 19) polls.push(P.call('poll', { play: P.play, pos: [x, y, z, ang] }));
			await wait(Math.max(0, t0 + (i + 1) * 100 - Date.now()));
		}
		await wait(1500);
		ws.close();
		return { fix, corr: (await Promise.all(polls)).map(p => p.correct).filter(Boolean), notes: await P.notes() };
	};
	const rien = r => !r.fix.length && !r.corr.length && !r.notes.length;
	try {
		for (const [x, y, z, b] of tour) await db.query('INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, $4) ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block', [...addr(x, y, z), b]);
		const A = await compte(P0);
		ok(!A.correct, 'debout en haut du monde : accepté', A.correct);
		const repos = n => Array.from({ length: n }, () => [...P0, 0]);
		let r = await suit(A, [...repos(5), ...saut, ...repos(5)], 0);
		ok(rien(r), 'saut en haut du monde : ni corrigé ni noté', r);
		// poser : au-dessus de la dernière couche, jamais ; sur la dernière couche, comme ailleurs
		await A.call('set', { play: A.play, edits: [[X, Y - 1, 32, KUBE, 0, 0, ...P0]] });
		ok(!(await db.query('SELECT 1 FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(X, Y - 1, 32))).rowCount, 'kube posé à z = 32 : ignoré par le serveur');
		const s31 = await A.call('set', { play: A.play, edits: [[X - 2, Y, 31, KUBE, 0, 0, P0[0], P0[1], 33.2]] });
		ok(!s31.refused?.length, "kube posé à z = 31 en plein saut (pieds à 33,2) : accepté", s31);
		const B1 = await compte(R0);
		r = await suit(B1, [[...R0, 0], ...rebonds], 0);
		ok(rien(r), 'rebonds de Super Ressort en haut du monde : ni corrigé ni noté', r);
		const C = await compte(R0);
		r = await suit(C, [[...R0, 0], [...R0, 0], ...grand], 0);
		ok(rien(r), "grand saut en courant jusqu'à la mer : ni corrigé ni noté", r);
		// tricheurs
		const D = await compte(P0);
		await wait(1000);
		const q = await D.call('poll', { play: D.play, pos: [P0[0], P0[1], SKY_MAX + 1, 0] });
		ok(q.correct && (await D.notes()).some(n => n.kind === 'plafond'), "plus haut qu'aucun saut : corrigé et noté « plafond »", [q.correct, await D.notes()]);
		await db.query('UPDATE world_edits SET block = $4 WHERE gx = $1 AND gy = $2 AND addr = $3', [...addr(X + 1, Y + 1, 31), KUBE]);   // sans Ressort dessous
		const E = await compte(P0);
		r = await suit(E, [...repos(3), ...Array.from({ length: 60 }, (_, i) => [P0[0] + 4 + i * 0.3, P0[1], 40.3, 0])], 0);
		ok(r.notes.some(n => n.kind === 'vol'), 'vol à z = 40 : noté « vol »', r);
	} finally {
		for (const [x, y, z] of [...tour, [X - 2, Y, 31], [X, Y - 1, 32]]) await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z));
		for (const id of ids) {
			await db.query('DELETE FROM cheat_log WHERE player_id = $1', [id]);
			await db.query('DELETE FROM edit_log WHERE player_id = $1', [id]);
			await db.query('DELETE FROM players WHERE id = $1', [id]).catch(e => console.log('compte non effacé :', e.message));
		}
		await db.end();
	}
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
