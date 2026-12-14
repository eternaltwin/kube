// Test de charge de l'API, au plus près du vrai jeu (Node 22 : fetch intégré). Chaque joueur automatique :
//   1. ouvre sa partie (play), puis demande les tuiles du monde autour de lui (tiles, par lots de 192, deux requêtes à la fois) ;
//   2. envoie poll toutes les 2 s avec sa position (et nf une fois sur 10, comme le jeu) ;
//   3. sauvegarde (save) toutes les 4 s s'il marche, toutes les 30 s s'il reste immobile (comme src/js/save.js).
// Mesure, par action : nombre, temps de réponse (médiane, 90 %, 99 %, max) et taille moyenne des réponses.
//
// À lancer sur un serveur de TEST seulement (KUBE_DEV_LOGIN=1, comme tools/docker : comptes créés par <site>dev/login, joueurs
// normaux) :
//   node tools/test/charge_api.mjs --login 100 --cookies cookies.json   (crée et connecte Charge001 à Charge100)
//   node tools/test/charge_api.mjs --cookies cookies.json --secs 60 [--n 100] [--marche 0.5] [--tuiles 1] [--rt 1]
// Les comptes doivent avoir une partie en cours (une position) : sur une base de test remplie, leur copier par exemple la
// sauvegarde de joueurs existants (colonnes state, inv, found, discovered, items, px, py, pz de la table players). Un compte sans
// position est compté en erreur (« pas de position »). Le processeur du serveur et de la base se mesure à côté (top, docker stats).
// Options : --site (http://localhost:8090/kube/ par défaut), --prefix Charge (pseudos Charge001…), --marche : part des joueurs
// qui marchent (les autres restent sur place), --tuiles 0 : pas de chargement des tuiles au début, --rt 1 : chacun se connecte
// aussi au temps réel (<site>ws) et y envoie sa position 10 fois par seconde, comme le jeu (messages et octets reçus comptés).
import fs from 'node:fs';
import { forTilesWithin, visRadius } from '../../src/js/vision.js';

const opt = { site: 'http://localhost:8090/kube/', prefix: 'Charge', secs: 60, n: 0, login: 0, cookies: 'charge-cookies.json', marche: 0.5, tuiles: 1, rt: 0 };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
	const k = argv[i].replace(/^--/, '');
	if (!(k in opt)) { console.error('option inconnue : ' + argv[i]); process.exit(1); }
	opt[k] = typeof opt[k] === 'number' ? Number(argv[i + 1]) : argv[i + 1];
}
const site = opt.site.replace(/\/?$/, '/');

// ------------------------------------------------------------------ comptes
if (opt.login) {
	const out = {};
	for (let i = 1; i <= opt.login; i++) {
		const pseudo = `${opt.prefix}${String(i).padStart(3, '0')}`;
		const r = await fetch(`${site}dev/login?pseudo=${pseudo}`, { redirect: 'manual' });
		const m = /KUBESESS=([^;]+)/.exec(r.headers.get('set-cookie') || '');
		if (r.status !== 302 || !m) { console.error(`${pseudo} : connexion refusée (${r.status})`); process.exit(1); }
		out[pseudo] = m[1];
	}
	fs.writeFileSync(opt.cookies, JSON.stringify(out, null, '\t'));
	console.log(`${opt.login} comptes connectés, cookies dans ${opt.cookies}`);
	process.exit(0);
}

// ------------------------------------------------------------------ mesures
const stats = new Map();   // action -> { ms: [], bytes, err: Map }
const note = (a, ms, bytes, err) => {
	let s = stats.get(a);
	if (!s) stats.set(a, s = { ms: [], bytes: 0, err: new Map() });
	if (err) s.err.set(err, (s.err.get(err) || 0) + 1);
	else { s.ms.push(ms); s.bytes += bytes; }
};
let corrections = 0;
const rtIn = { msgs: 0, bytes: 0, ps: 0, refus: 0 };

async function call(cookie, action, data) {
	const t = performance.now();
	let r, buf;
	try {
		r = await fetch(`${site}api/${action}`, {
			method: 'POST', body: JSON.stringify(data),
			headers: { 'Content-Type': 'application/json', 'X-Kube': '1', Cookie: 'KUBESESS=' + cookie },
		});
		buf = Buffer.from(await r.arrayBuffer());
	} catch (e) { note(action, 0, 0, e.cause?.code || e.message); return null; }
	const ms = performance.now() - t;
	if (!r.ok) {
		let msg = '';
		try { msg = JSON.parse(buf.toString()).error || ''; } catch { }
		note(action, 0, 0, `${r.status} ${msg.slice(0, 70)}`);
		return null;
	}
	note(action, ms, buf.length);
	return action === 'tiles' ? buf : JSON.parse(buf.toString());
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
let stop = false;

async function bot(cookie, walker) {
	await sleep(Math.random() * 2000);   // les joueurs ne sont pas synchronisés
	const p = await call(cookie, 'play', { tz: -60 });
	if (!p) return;
	const s = p.state || {};
	let x = Number(s.px), y = Number(s.py), z = Number(s.pz), a = Math.random() * 6.28, rev = 0;
	if (!Number.isFinite(x)) { note('play', 0, 0, 'pas de position'); return; }
	// tuiles autour de lui, les plus proches d'abord (comme zones.js)
	if (opt.tuiles) {
		const q = [];
		forTilesWithin(x, y, visRadius(96), (tx, ty, d) => q.push([tx, ty, d]));
		q.sort((u, v) => u[2] - v[2]);
		const t0 = performance.now();
		const one = async () => { while (q.length) { const b = q.splice(0, 192); await call(cookie, 'tiles', { t: b.flatMap(([tx, ty]) => [tx, ty]), p: [x, y] }); } };
		await Promise.all([one(), one()]);
		note('(chargement des tuiles)', performance.now() - t0, 0);
	}
	// temps réel : connexion avec le jeton de la partie, puis la position 10 fois par seconde
	let ws = null, rtTimer = null;
	if (opt.rt && p.rt) {
		ws = new WebSocket(site.replace(/^http/, 'ws') + 'ws');
		ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', token: p.rt }));
		ws.onmessage = e => {
			rtIn.msgs++; rtIn.bytes += e.data.length;
			if (e.data.startsWith('{"t":"ps"')) rtIn.ps++;
			else if (e.data.includes('"denied"') || e.data.includes('"fix"')) rtIn.refus++;
		};
		ws.onerror = () => { };
		rtTimer = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'pos', x: +x.toFixed(2), y: +y.toFixed(2), z: Math.round(z), a: +a.toFixed(3), p: 0, s: 0, b: 0 })); }, 100);
	}
	let n = 0, nextSave = performance.now() + (walker ? 4000 : 30000);
	while (!stop) {
		const t0 = performance.now();
		const extra = { pos: [+x.toFixed(2), +y.toFixed(2), +z.toFixed(2), +a.toFixed(3)], hide: 0 };
		if (++n % 10 === 1) extra.nf = 1;
		if (n === 1) extra.g = 8;
		const r = await call(cookie, 'poll', { rev, vd: 96, play: p.play, ...extra });
		if (r) {
			if (r.rev) rev = r.rev;
			if (r.correct) { [x, y, z] = r.correct; corrections++; }
		}
		if (walker) {   // 1,5 kube en 2 s, par petits pas (le temps réel voit les positions intermédiaires)
			a += (Math.random() - 0.5) * 0.6;
			for (let k = 0; k < 10 && !stop; k++) { x += Math.cos(a) * 0.15; y += Math.sin(a) * 0.15; await sleep(ws ? 100 : 0); }
		}
		if (performance.now() >= nextSave) {
			nextSave = performance.now() + (walker ? 4000 : 30000);
			await call(cookie, 'save', { state: { ...s, px: x, py: y, pz: z, angle: a }, play: p.play, owner: p.player?.id });
		}
		await sleep(Math.max(0, 2000 - (performance.now() - t0)));
	}
	clearInterval(rtTimer);
	ws?.close();
}

const cookies = Object.values(JSON.parse(fs.readFileSync(opt.cookies, 'utf8')));
const n = opt.n || cookies.length;
const t0 = Date.now();
const bots = cookies.slice(0, n).map((c, i) => bot(c, i < n * opt.marche));
await sleep(opt.secs * 1000);
stop = true;
await Promise.all(bots);
const secs = (Date.now() - t0) / 1000;

const q = (l, p) => l[Math.min(l.length - 1, Math.floor(l.length * p))];
console.log(`${n} joueurs (${Math.round(n * opt.marche)} qui marchent), ${secs.toFixed(0)} s, ${corrections} positions corrigées par le serveur`);
console.log('action                     nombre   /s     médiane   90 %    99 %     max   taille moy.');
if (opt.rt) console.log(`temps réel reçu : ${(rtIn.msgs / secs).toFixed(0)} messages/s (${rtIn.ps} de positions), ${(rtIn.bytes / secs / 1024).toFixed(0)} Ko/s en tout, ${rtIn.refus} refus ou renvois`);
for (const [a, s] of [...stats].sort()) {
	const l = s.ms.sort((u, v) => u - v);
	if (l.length) console.log(`${a.padEnd(26)} ${String(l.length).padStart(6)} ${(l.length / secs).toFixed(1).padStart(5)} ${q(l, 0.5).toFixed(0).padStart(8)} ms ${q(l, 0.9).toFixed(0).padStart(5)} ${q(l, 0.99).toFixed(0).padStart(7)} ${l[l.length - 1].toFixed(0).padStart(7)}   ${(s.bytes / l.length / 1024).toFixed(1).padStart(7)} Ko`);
	for (const [e, k] of s.err) console.log(`   erreur x${k} : ${e}`);
}
