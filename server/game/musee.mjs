// Monde d'origine (musée) : fabrication depuis le panneau admin (onglet Serveur), sans rien installer sur le serveur.
// 1. game/musee-fabrique.mjs, dans un thread à part : télécharge l'archive publique d'Eternaltwin et la lit au fil de l'eau
//    (grandes zones et zones nommées), dans <ARCHIVE>.nouveau ;
// 2. tools/musee/carte.mjs (même Node, autre processus, 2 threads) : images de la vue de loin (page cartemusee) ;
// 3. <ARCHIVE>.nouveau prend la place de <ARCHIVE> d'un coup (l'ancien musée reste servi jusque-là), puis l'ancien est effacé.
// Environ 2,6 Go sur le disque, environ 25 minutes (surtout la carte) selon le réseau. Un redémarrage du serveur pendant la fabrication
// l'arrête : il suffit de la relancer (elle repart de zéro).
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { ROOT, ARCHIVE } from '../config.mjs';
import { ARCHIVE_URL } from './musee-fabrique.mjs';

const NOUVEAU = ARCHIVE + '.nouveau', ANCIEN = ARCHIVE + '.ancien';
const INFO = path.join(ARCHIVE, 'fabrique.json');   // date et contenu, écrit à la fin

let la = null, laT = 0;
// le musée est-il installé ? (relu au plus une fois par minute : appelé pour chaque grande zone absente)
export function museeLa() {
	const t = Date.now();
	if (la === null || t - laT > 60000) { la = fs.existsSync(path.join(ARCHIVE, 'zones.json')); laT = t; }
	return la;
}

// fabrication en cours (une seule à la fois) ou dernière terminée depuis le démarrage
let job = null;
const journal = m => { job.log.push(`${new Date().toISOString().slice(11, 19)} ${m}`); if (job.log.length > 60) job.log.splice(0, job.log.length - 60); };

export function museeEtat() {
	let info = null;
	try { info = JSON.parse(fs.readFileSync(INFO, 'utf8')); } catch {}
	return {
		la: museeLa(), info, source: ARCHIVE_URL,
		job: job && { etape: job.etape, lu: job.lu, total: job.total, debut: job.debut, fin: job.fin, erreur: job.erreur, log: job.log },
	};
}

export function museeFabriquer() {
	if (job && !job.fin) throw new Error('Une fabrication est déjà en cours.');
	job = { etape: 'téléchargement', lu: 0, total: 0, debut: Date.now(), fin: null, erreur: null, log: [] };
	run().catch(e => { job.erreur = e.message; job.etape = 'échec'; job.fin = Date.now(); journal('échec : ' + e.message); fs.rm(NOUVEAU, { recursive: true, force: true }, () => {}); });
}

const effacer = d => fs.promises.rm(d, { recursive: true, force: true });

async function run() {
	journal('ménage du dossier de travail');
	await effacer(NOUVEAU);
	journal('téléchargement et lecture de ' + ARCHIVE_URL);
	const r = await new Promise((res, rej) => {
		const w = new Worker(new URL('./musee-fabrique.mjs', import.meta.url), { workerData: { musee: true, src: ARCHIVE_URL, dest: NOUVEAU } });
		w.on('message', m => {
			if (m.log) journal(m.log);
			if (m.lu) { job.lu = m.lu; job.total = m.total; }
			if (m.fini) res(m.fini);
			if (m.erreur) rej(new Error(m.erreur));
		});
		w.on('error', rej);
		w.on('exit', c => rej(new Error('fabrication arrêtée (code ' + c + ')')));
	});
	if (r.grandesZones < 1000) throw new Error('archive presque vide : ' + r.grandesZones + ' grandes zones');
	job.lu = job.total;
	job.etape = 'carte';
	journal('carte du musée (vue de loin)');
	await new Promise((res, rej) => {
		const p = spawn(process.execPath, [path.join(ROOT, 'tools/musee/carte.mjs'), NOUVEAU, '--workers', '2'], { stdio: ['ignore', 'pipe', 'pipe'] });
		let err = '';
		p.stdout.setEncoding('utf8').on('data', t => t.split('\n').filter(Boolean).forEach(journal));
		p.stderr.setEncoding('utf8').on('data', t => { err = (err + t).slice(-500); });
		p.on('error', rej);
		p.on('exit', c => c === 0 ? res() : rej(new Error('carte : ' + (err.trim().split('\n').pop() || 'code ' + c))));
	});
	job.etape = 'installation';
	fs.writeFileSync(path.join(NOUVEAU, 'fabrique.json'), JSON.stringify({ at: Date.now(), source: ARCHIVE_URL, ...r }));
	await effacer(ANCIEN);
	if (fs.existsSync(ARCHIVE)) fs.renameSync(ARCHIVE, ANCIEN);
	fs.renameSync(NOUVEAU, ARCHIVE);
	la = null;
	journal('musée installé');
	job.etape = 'fini'; job.fin = Date.now();
	await effacer(ANCIEN);
}
