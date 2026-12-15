// Essai : réveil après une noyade, quand la journée a repris dans une zone louée par le Dématérialisateur Tri-Chromé (2026-12-15).
// Le menu « choisir » efface le réveil et place le joueur au centre de la zone ; le jeu rouvert le même jour, sa première position
// passait pour une reprise (resumeNear) et le serveur ne notait aucun réveil. Noyé, le jeu le réveillait au centre de la zone, le
// serveur prenait ce saut pour de la vitesse : renvoyé où il s'était noyé, souffle plein, puis au dernier sol après un peu de nage.
// Puis une zone louée dont le centre est dans la mer (plateforme posée à 14 kubes du centre) : le jeu y pose le joueur sur la terre la
// plus proche (zoneLand, src/js/game.js) ; le serveur accepte ce départ, même après quelques pas, et note toujours un réveil.
// Serveur SANS Eternaltwin, base de TEST. usage : node tools/test/reveil_dtc_test.mjs [http://localhost:8081/kube/]
import pg from 'pg';
import { Ctx } from '../../server/core/context.mjs';
import { worldBlocks } from '../../server/game/world.mjs';
import { START_ZONES, B_WATER, B_LAVA } from '../../server/game/constants.mjs';
const SITE = (process.argv[2] || 'http://localhost:8081/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
const un = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

class Joueur {
	constructor() { this.cookie = ''; }
	async call(a, b = {}) {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: this.cookie }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) this.cookie = (this.cookie ? this.cookie + '; ' : '') + c.split(';')[0];
		return r.json();
	}
	async jouer() { const r = await this.call('play', { tz: -60 }); this.play = r.play; return r; }
	poll(x, y, z) { return this.call('poll', { rev: 1, play: this.play, pos: [x, y, z, 0] }); }
	save(state, plus = {}) { return this.call('save', { play: this.play, owner: this.id, state: { stats: {}, ...state }, ...plus }); }
	ligne() { return un('SELECT * FROM players WHERE id = $1', [this.id]); }
	async notes() { return (await db.query('SELECT kind, detail FROM cheat_log WHERE player_id = $1 ORDER BY id', [this.id])).rows.map(r => r.kind + ' : ' + r.detail); }
}
async function nouveau(nom) {
	await db.query("UPDATE players SET created_at = created_at - INTERVAL '2 hours'");
	const j = new Joueur();
	j.pseudo = nom + Math.random().toString(36).slice(2, 7);
	const r = await j.call('register', { pseudo: j.pseudo, pass: 'motdepasse123' });
	if (r.error) throw new Error('register : ' + r.error);
	j.id = (await un('SELECT id FROM players WHERE pseudo = $1', [j.pseudo])).id;
	return j;
}
const ctx = new Ctx({}, null);
// colonne du monde : hauteur où poser les pieds, et le kube dessous
async function colonne(x, y) {
	const c = [];
	for (let k = 0; k < 32; k++) c.push([Math.floor(x), Math.floor(y), k]);
	const w = [...(await worldBlocks(ctx, c)).values()];
	let h = 31;
	while (h > 0 && !w[h]) h--;
	return { z: h + 1, kube: w[h] };
}
const terreFerme = c => c.kube && c.kube !== 2 && c.kube !== 54 && c.z < 28;
async function terre(x, y, rmax = 90) {
	for (let r = 0; r <= rmax; r += 3) for (let a = 0; a < 16; a++) {
		const px = Math.floor(x + r * Math.cos(a * Math.PI / 8)) + 0.5, py = Math.floor(y + r * Math.sin(a * Math.PI / 8)) + 0.5, c = await colonne(px, py);
		if (terreFerme(c)) return [px, py, c.z];
	}
	throw new Error('pas de terre près de ' + [x, y]);
}
// zone libre (ni louée ni de départ) avec de la terre en son centre, à quelques zones de (zx0, zy0)
async function zoneLibre(zx0, zy0) {
	for (let r = 8; r <= 40; r++) for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r], [r, r], [-r, -r]]) {
		const zx = zx0 + dx, zy = zy0 + dy;
		if (START_ZONES.some(([sx, sy]) => Math.abs(sx - zx) < 6 && Math.abs(sy - zy) < 6)) continue;
		if (await un('SELECT 1 FROM rentals WHERE zx = $1 AND zy = $2', [zx, zy])) continue;
		const c = await colonne(zx * 32 + 16.5, zy * 32 + 16.5);
		if (terreFerme(c)) return [zx, zy, c.z];
	}
	throw new Error('pas de zone libre');
}

const ILE = [START_ZONES[1][0] * 32 + 16, START_ZONES[1][1] * 32 + 16];
const T = await terre(...ILE);
const j = await nouveau('ReveilDtc');
// journée commencée sur une île de départ
await j.jouer();
const p0 = await j.poll(...T);
ok(!p0.correct, 'départ du jour sur une île de départ', p0.correct);
// zone louée (à lui), Dématérialisateur (utilisation gratuite du jour)
const [zx, zy, zc] = await zoneLibre(START_ZONES[1][0], START_ZONES[1][1]);
await db.query("INSERT INTO rentals (zx, zy, player_id, until, name) VALUES ($1, $2, $3, (now() AT TIME ZONE 'utc') + INTERVAL '10 days', 'essai réveil')", [zx, zy, j.id]);
const info = await j.call('dtc', { info: 1 });
const d = await j.call('dtc', { price: info.price ?? 0 });
ok(!d.error, 'Dématérialisateur utilisé', d.error);
// menu « choisir » : la zone louée, réveil effacé (comme choisir.js, sans jeton de partie : aucune n'est ouverte)
const C = [zx * 32 + 16.5, zy * 32 + 16.5];
j.play = undefined;
const m = await j.save({ px: C[0], py: C[1], pz: 31, dayStart: null }, { menu: 1 });
ok(!m.error, `zone louée [${zx}][${zy}] choisie dans le menu`, m.error);
// jeu rouvert le même jour : première position au centre de la zone, puis la sauvegarde du jeu (son réveil, posé au chargement)
await j.jouer();
ok(+(await j.ligne()).resume_ok === 1, 'le serveur traite l\'ouverture comme une reprise (même jour)');
const p1 = await j.poll(C[0], C[1], zc);
ok(!p1.correct, 'première position au centre de la zone acceptée', p1.correct);
await j.save({ dayStart: { x: C[0], y: C[1], z: zc } });
const ds = JSON.parse((await j.ligne()).state).dayStart;
ok(!!ds && Math.hypot(ds.x - C[0], ds.y - C[1]) < 10, 'réveil du jour noté au centre de la zone louée', ds);
// il part nager loin, se noie : le jeu le réveille au centre de la zone
const loin = [C[0] + 150, C[1], 1];
await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', pos_last = now() AT TIME ZONE 'utc',
	ac_carry = 0, ac_swim = 85, ac_air = 0, safe_x = $4, safe_y = $5, safe_z = $6 WHERE id = $7`, [...loin, loin[0] - 60, loin[1], 3, j.id]);
await wait(1500);
const w = await j.poll(C[0], C[1], zc);
ok(!w.correct, 'noyé : réveil au centre de la zone louée accepté', w.correct);
const l = await j.ligne();
ok(+l.ac_swim === 0, 'au réveil, la nage d\'avant la noyade ne compte plus', +l.ac_swim);
ok(+l.st_drown === 1, 'noyade comptée par le serveur', +l.st_drown);
ok((await j.notes()).length === 0, 'aucune note anti-triche', await j.notes());

await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2 AND player_id = $3', [zx, zy, j.id]);

// Zone louée dont le centre est dans la mer : le jeu (zoneLand) pose le joueur sur la terre la plus proche dans la zone.
// terre la plus proche de (cx, cy) dans la zone [zx][zy], comme zoneLand (src/js/game.js) : { x, y, z, d } ou null
async function terreZone(zx, zy, cx, cy) {
	const cells = [];
	for (let y = zy * 32; y < zy * 32 + 32; y++) for (let x = zx * 32; x < zx * 32 + 32; x++) for (let k = 0; k < 32; k++) cells.push([x, y, k]);
	const w = await worldBlocks(ctx, cells);
	let best = null;
	for (let y = zy * 32; y < zy * 32 + 32; y++) for (let x = zx * 32; x < zx * 32 + 32; x++) {
		let h = 30;
		while (h > 0 && !w.get(`${x},${y},${h - 1}`)) h--;
		const b = h > 0 ? w.get(`${x},${y},${h - 1}`) : 0, d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
		if (b && b !== B_WATER && b !== B_LAVA && (!best || d < best.d)) best = { x: x + 0.5, y: y + 0.5, z: h, d };
	}
	return best;
}
// zone libre en pleine mer près de (zx0, zy0), loin des îles de départ, avec une plateforme de 3 x 3 kubes posée à 14 kubes de son
// centre (seule terre à moins de 10 kubes) : [zx, zy, [x, y, z] (terre la plus proche du centre), cases posées]
async function zoneMer(zx0, zy0) {
	for (let r = 6; r <= 14; r++) for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r], [r, r], [-r, -r], [r, -r], [-r, r]]) {
		const zx = zx0 + dx, zy = zy0 + dy, cx = zx * 32 + 16.5, cy = zy * 32 + 16.5;
		if (START_ZONES.some(([sx, sy]) => Math.abs(sx - zx) < 7 && Math.abs(sy - zy) < 7)) continue;
		const c = await colonne(cx, cy);
		if (c.kube !== B_WATER || await un('SELECT 1 FROM rentals WHERE zx = $1 AND zy = $2', [zx, zy])) continue;
		const t0 = await terreZone(zx, zy, cx, cy);
		if (t0 && t0.d < 12) continue;
		const posees = [];
		for (let ex = -1; ex <= 1; ex++) for (let ey = -1; ey <= 1; ey++) {
			const x = Math.floor(cx) + 14 + ex, y = Math.floor(cy) + ey, top = await colonne(x, y), bx = Math.floor(x / 256), by = Math.floor(y / 256);
			const addr = (x - bx * 256) | ((y - by * 256) << 8) | ((top.z - 1) << 16);
			const r = await db.query('INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, 37) ON CONFLICT (gx, gy, addr) DO NOTHING RETURNING 1', [bx, by, addr]);
			if (r.rowCount) posees.push([bx, by, addr]);
		}
		const t = await terreZone(zx, zy, cx, cy);
		return [zx, zy, [t.x, t.y, t.z], posees];
	}
	throw new Error('pas de zone en mer');
}
const [mx, my, L, posees] = await zoneMer(START_ZONES[1][0], START_ZONES[1][1]);
const M = [mx * 32 + 16.5, my * 32 + 16.5], dL = Math.hypot(L[0] - M[0], L[1] - M[1]);
const plusLoin = k => [L[0] + (L[0] - M[0]) / dL * k, L[1] + (L[1] - M[1]) / dL * k, L[2]];   // k kubes de plus, en s'éloignant du centre
console.log(`zone en mer [${mx}][${my}] : terre la plus proche à ${dL.toFixed(1)} kubes du centre`);

// nouvelle journée (compte neuf) : départ sur cette terre, 14 kubes de marche avant la première position
const a = await nouveau('ZoneMer');
await db.query("INSERT INTO rentals (zx, zy, player_id, until, name, rights) VALUES ($1, $2, $3, (now() AT TIME ZONE 'utc') + INTERVAL '10 days', 'essai mer', '[]')", [mx, my, a.id]);
const ma = await a.save({ px: M[0], py: M[1], pz: 31, dayStart: null }, { menu: 1 });
ok(!ma.error, 'nouvelle journée : zone louée en mer choisie dans le menu', ma.error);
await a.jouer();
const pa = plusLoin(14);
const qa = await a.poll(...pa);
ok(!qa.correct, `nouvelle journée : départ sur la terre de la zone, ${Math.hypot(pa[0] - M[0], pa[1] - M[1]).toFixed(0)} kubes du centre après quelques pas`, qa.correct);
const da = JSON.parse((await a.ligne()).state).dayStart;
ok(!!da && Math.hypot(da.x - pa[0], da.y - pa[1]) < 1, 'nouvelle journée : réveil noté sur la terre', da);
ok((await a.notes()).length === 0, 'nouvelle journée : aucune note anti-triche', await a.notes());

// même jour, Dématérialisateur vers cette zone (droit d'y dormir), zone quittée trop vite : renvoyé au centre, réveil noté quand même ;
// noyé plus tard, le jeu le réveille sur la terre (son réveil à lui) : accepté
const b = await nouveau('ZoneMerDtc');
await db.query('UPDATE rentals SET rights = $1 WHERE zx = $2 AND zy = $3', [JSON.stringify([{ name: b.pseudo, put: false, take: false, sleep: true, manage: false }]), mx, my]);
await b.jouer();
ok(!(await b.poll(...T)).correct, 'Dématérialisateur : départ du jour sur une île de départ');
const ib = await b.call('dtc', { info: 1 });
ok(!(await b.call('dtc', { price: ib.price ?? 0 })).error, 'Dématérialisateur utilisé');
b.play = undefined;
const mb = await b.save({ px: M[0], py: M[1], pz: 31, dayStart: null }, { menu: 1 });
ok(!mb.error, 'Dématérialisateur : zone louée en mer choisie dans le menu', mb.error);
await b.jouer();
const qb = await b.poll(...plusLoin(20));
ok(!!qb.correct && Math.hypot(qb.correct[0] - M[0], qb.correct[1] - M[1]) < 1, 'Dématérialisateur : parti trop loin avant la première position, renvoyé au centre', qb.correct);
const db2 = JSON.parse((await b.ligne()).state).dayStart;
ok(!!db2, 'Dématérialisateur : réveil noté quand même', db2);
await db.query(`UPDATE players SET px = $1, py = $2, pz = 1, pos_at = now() AT TIME ZONE 'utc', pos_last = now() AT TIME ZONE 'utc',
	ac_carry = 0, ac_swim = 85, ac_air = 0 WHERE id = $3`, [M[0] + 150, M[1], b.id]);
await wait(1500);
const wb = await b.poll(...L);
ok(!wb.correct, 'Dématérialisateur : noyé, réveil sur la terre de la zone accepté', wb.correct);
ok((await b.notes()).length === 0, 'Dématérialisateur : aucune note anti-triche', await b.notes());
await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2 AND player_id = $3', [mx, my, a.id]);
for (const [gx, gy, addr] of posees) await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3 AND block = 37', [gx, gy, addr]);
await ctx.close();
await db.end();
console.log(fails ? `${fails} RATÉ` : 'tout est bon');
process.exit(fails ? 1 : 0);
