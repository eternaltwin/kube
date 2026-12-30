// Rareté des kubes : génère un monde entier (1000 x 1000 zones de 32 x 32 par défaut, soit 125 x 125 grandes zones de 256 x 256,
// centrées sur le milieu du monde, ou ailleurs : --centre) avec le générateur du jeu et compte chaque kube. Pour connaître leur rareté.
// Rien n'est lu ni écrit dans la base ou le cache du serveur. Secret : une phrase d'essai, JAMAIS celui du vrai monde (les comptes
// révéleraient un peu de sa carte) ; la rareté ne dépend presque pas du secret sur un monde de cette taille.
// Algorithme : celui du monde en ligne (v2 : Flash avec une clé, voir server/gen/world.mjs), sans îles reprises d'un ancien monde.
//
// usage : node tools/simule_monde.mjs [--zones 1000] [--secret TEXTE] [--workers N] [--centre ZX,ZY] [--echantillon N] [--out FICHIER.json]
//   --centre ZX,ZY : milieu du carré, en zones (0,0 par défaut). Certaines îles n'existent que loin du centre du monde : --centre 15000,0
//   --echantillon N : seulement N grandes zones prises au hasard, pour mesurer la durée ou aller vite (noté dans le résultat)
//
// Pour chaque kube, à z >= 1 seulement (le jeu ne prend rien à z = 0, la mer) :
//   n : nombre dans le monde ; zones : zones de 32 x 32 qui en ont ; max : le plus dans une seule zone ;
//   local : nombre moyen autour d'un de ces kubes, dans sa zone (somme des n² / somme des n) : abondance là où on le trouve
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Generator } from '../src/js/worldgen.js';
import { NAMES, LABELS } from '../src/js/blocks.js';

const N = 256;   // kubes différents au plus (un octet)
if (!isMainThread) {
	const gen = new Generator(0, { key: workerData.key, v2: true });
	parentPort.on('message', ([bx, by]) => {
		const { blocks } = gen.generate(bx, by);
		// par zone de 32 x 32 (8 x 8 par grande zone) : adresse = x | y << 8 | z << 16
		const c = new Uint32Array(64 * N);
		for (let a = 65536; a < blocks.length; a++) c[((((a >> 13) & 7) << 3 | ((a >> 5) & 7)) << 8) | blocks[a]]++;
		parentPort.postMessage(c);
	});
} else {
	const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
	const zones = Math.trunc(+opt('zones', 1000)), sample = Math.trunc(+opt('echantillon', 0)), secret = opt('secret', 'simulation de test'), out = opt('out', ''), centre = opt('centre', '0,0').split(',').map(Number);
	if (!(zones >= 8) || !(sample >= 0) || centre.length !== 2 || !centre.every(Number.isInteger)) { console.error('usage : voir le début du fichier'); process.exit(2); }
	const side = Math.ceil(zones / 8), [bx0, by0] = centre.map(c => Math.floor(c / 8) - Math.floor(side / 2));
	const h = createHash('sha256').update('kube-world:' + secret).digest(), key = [h.readUInt32LE(0), h.readUInt32LE(4)];   // comme server/gen/world.mjs
	let todo = [];
	for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) todo.push([bx0 + x, by0 + y]);
	if (sample && sample < todo.length) {   // tirage sans remise
		for (let i = 0; i < sample; i++) { const j = i + Math.floor(Math.random() * (todo.length - i)); [todo[i], todo[j]] = [todo[j], todo[i]]; }
		todo = todo.slice(0, sample);
	}
	const total = todo.length, nw = Math.min(total, Math.trunc(+opt('workers', availableParallelism())));
	const n = new Float64Array(N), pres = new Float64Array(N), max = new Float64Array(N), sq = new Float64Array(N);
	const t0 = Date.now();
	let done = 0, land = 0;
	const add = c => {
		for (let z = 0; z < 64; z++) {
			let any = false;
			for (let k = 1; k < N; k++) {
				const v = c[z * N + k];
				if (!v) continue;
				any = true;
				n[k] += v; pres[k]++; sq[k] += v * v;
				if (v > max[k]) max[k] = v;
			}
			if (any) land++;
		}
		if (++done % 500 === 0 || done === total) console.error(`${done} / ${total} grandes zones, ${Math.round((Date.now() - t0) / 1000)} s`);
	};
	await Promise.all(Array.from({ length: nw }, () => new Promise((ok, ko) => {
		const w = new Worker(new URL(import.meta.url), { workerData: { key } });
		const next = () => { const j = todo.pop(); if (j) w.postMessage(j); else { w.terminate(); ok(); } };
		w.on('message', c => { add(c); next(); });
		w.on('error', ko);
		next();
	})));
	const kubes = {};
	for (let k = 1; k < NAMES.length; k++)
		kubes[k] = { nom: LABELS[NAMES[k]] || NAMES[k], n: n[k], zones: pres[k], max: max[k], local: n[k] ? Math.round(sq[k] / n[k] * 10) / 10 : 0 };
	const res = {
		zones: [side * 8, side * 8], origine: [bx0 * 8, by0 * 8], complet: total === side * side, grandesZones: total, zonesTerre: land,
		secret, algorithme: 'v2', secondes: Math.round((Date.now() - t0) / 1000), kubes,
	};
	const txt = JSON.stringify(res, null, '\t') + '\n';
	if (out) writeFileSync(out, txt); else process.stdout.write(txt);
}
