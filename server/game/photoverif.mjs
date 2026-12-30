// Vérification des photos (anti-triche) : le jeu envoie avec chaque photo sa caméra (position, regard, champ de vision) et
// l'éclairage de la Montre ; le serveur refait la photo en petit avec ses propres données (le vrai monde, les textures officielles :
// game/temoin.mjs) et la compare à l'image reçue. Textures truquées ou image retouchée (capture collée…) : « suspecte ».
// Une photo n'est publiée (photos.hidden 2 -> 0) que si la vérification n'a rien à redire ; sinon (suspecte, impossible à
// vérifier) elle reste retenue jusqu'à ce qu'un modérateur la publie ou la refuse (panneau admin, Photos). Réglages de l'admin
// (Réglages, Photos) : photo_verif (vérification), photo_hash (contrôle de l'empreinte), photo_gap (délai entre deux photos).
// Empreinte des textures : le jeu envoie celle de l'atlas qu'il a chargé (SHA-256) ; différente de celle du serveur, la photo
// n'est même pas refaite. Ce n'est qu'un premier filtre (le code est public : un tricheur peut envoyer la bonne) ; la photo
// témoin reste le vrai contrôle.
// Coût borné : une photo à la fois, dans un fil de travail à part (temoin-worker.mjs), quelques dizaines de millisecondes
// chacune ; au plus QUEUE_MAX en attente : au-delà, la photo est refusée avant même d'être enregistrée (reserveSlot,
// controllers/photos.mjs), une avalanche de photos ne ralentit donc ni le serveur ni la modération.
// photos.verif : NULL pas vérifiée, 0 rien à redire, 1 suspecte, 2 impossible à vérifier (fondu à l'écran, musée…) ;
// photos.verif_info : le détail (JSON).
import { Worker } from 'node:worker_threads';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.mjs';
import { Db } from '../core/db.mjs';
import { isObj } from '../core/values.mjs';
import { SKY_MAX } from './anticheat.mjs';
import { setting, setSetting } from './settings.mjs';
import { terrain } from './world.mjs';
import { livePos, playersNear } from '../realtime.mjs';

const QUEUE_MAX = 20;          // photos en attente au plus (une seconde de travail environ)
const JOB_MS = 15000;          // une vérification qui dure plus : abandonnée (fil de travail relancé)
const VOL = 192;               // cube de monde autour de la caméra (au-delà : le brouillard), en kubes
const FOVS = [0, 70, 90, 110]; // champ de vision du jeu (0 : celui d'origine, 60° de large ; sinon champ vertical, jouer.html)
const NEAR_LIVE = 6;           // kubes : caméra de la photo et position en direct du joueur (retard de l'envoi compris)
const NEAR_SAVED = 40;         // kubes : la même chose avec la dernière position enregistrée (toutes les 2 s)
// autre joueur dessiné sur la photo (le jeu dit où : shot.av) : boîte autour de ses pieds, bras tendus et chapeaux compris
// (src/js/game.js, AV_BOX : la même ; le jeu ne dessine pas un joueur dont la boîte contient la caméra). Plus large s'il nage
// (ronds dans l'eau) ou s'il prend une photo (flash)
const AV_BOX = { r: 0.65, z0: -0.05, z1: 2.4 }, AV_SWIM = 1.6, AV_FLASH = 1.0;
const AV_NEAR = 3;             // kubes : un joueur annoncé par le jeu doit être là pour le serveur (position en direct), sinon ignoré

// empreinte des textures servies (public/tex : atlas.png puis atlas.json, comme src/js/site.js loadAtlas), relue si elles changent
let texMemo = null;
export function officialTex() {
	const dir = [path.join(ROOT, 'public', 'tex'), path.join(ROOT, 'src', 'public', 'tex')].find(d => fs.existsSync(path.join(d, 'atlas.png')));
	if (!dir) return null;
	const files = ['atlas.png', 'atlas.json'].map(f => path.join(dir, f)), stamp = files.map(f => fs.statSync(f).mtimeMs).join(',') + dir;
	if (texMemo?.stamp !== stamp) {
		const h = crypto.createHash('sha256');
		for (const f of files) h.update(fs.readFileSync(f));
		texMemo = { stamp, hash: h.digest('hex') };
	}
	return texMemo.hash;
}
// Empreintes officielles d'avant : une page de jeu ouverte avant une mise à jour garde les textures d'alors, et envoie leur
// empreinte (photos honnêtes retenues « textures modifiées » juste après une mise à jour, 2026-12-19). Elles restent acceptées
// TEX_GRACE après avoir été remplacées. Réglage tex_history : [{ h : empreinte, until : remplacée à (ms), null pour l'actuelle }],
// tenu à jour ici : une nouvelle empreinte servie y entre dès la première photo vérifiée.
const TEX_GRACE = 3 * 86400e3;
// versions servies juste avant que cet historique existe (src/public/tex de 51239c7 et 311c0a6) : acceptées TEX_GRACE à partir
// de la première vérification
const TEX_BEFORE = ['46d58516f3df8176c9d35fe7fdd6d79d4aeab457629888b6db962e5dd2c5399e', '20105d74a0a0b85e9a951f329ed33b089ce13fe3296c6d73577e1e2242104afd'];
async function texAccepted(db, cur, sent) {
	const ctx = { db, cache: {} }, now = Date.now();
	let hist = await setting(ctx, 'tex_history', null);
	if (!Array.isArray(hist)) hist = TEX_BEFORE.map(h => ({ h, until: now }));
	if (hist.at(-1)?.h !== cur || hist.at(-1)?.until !== null) {
		hist = hist.filter(e => e.h !== cur).map(e => ({ h: e.h, until: e.until ?? now })).filter(e => now - e.until < TEX_GRACE);
		hist.push({ h: cur, until: null });
		await setSetting(ctx, 'tex_history', hist);
	}
	if (sent === cur) return true;
	return hist.some(e => e.h === sent && e.until !== null && now - e.until < TEX_GRACE);
}

const TAU = Math.PI * 2;
const fin = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

// caméra envoyée par le jeu (game.js, takePhoto) : { x, y, z, a, p, fov, fx, fade, vd }, ou null si elle est absente ou invalide
// (vd : distance de vue, réglable par les admins seulement)
export function parseShot(v) {
	if (!isObj(v)) return null;
	const { x, y, z, p } = v, fov = v.fov ?? 0, fx = v.fx ?? 0;
	// le jeu ajoute chaque rotation à l'angle sans le ramener à un tour : après une quinzaine de tours sur soi-même, il dépassait
	// ±100 et la photo arrivait « sans sa caméra » (2026-12-18, photos honnêtes retenues). Ramené entre 0 et 2π
	if (!fin(v.a, -1e9, 1e9)) return null;
	const a = ((v.a % TAU) + TAU) % TAU;
	if (!fin(x, -1e7, 1e7) || !fin(y, -1e7, 1e7) || !fin(z, -5, SKY_MAX + 4) || !fin(p, -3, 3)) return null;
	if (!FOVS.includes(fov) || ![0, 1, 2, 3, 4].includes(fx)) return null;
	// Montre en temps réel (4) : l'instant de la photo (ms), dont le témoin refait la lumière (soleil.js). Pas vérifié contre
	// l'heure du serveur : les autres éclairages se choisissent librement, une autre heure n'aide pas à tricher
	const rt = fx === 4 ? (fin(v.rt, 1577836800000, 4102444800000) ? Math.round(v.rt) : null) : null;   // de 2020 à 2100
	if (fx === 4 && rt === null) return null;
	const vd = Number.isInteger(v.vd) && v.vd >= 16 && v.vd <= 1024 ? v.vd : 96;
	const tex = typeof v.tex === 'string' && /^[0-9a-f]{64}$/.test(v.tex) ? v.tex : null;
	// joueurs dessinés sur la photo : [x, y, z, drapeaux] (absent : jeu d'avant, l'ancienne façon)
	const av = Array.isArray(v.av) ? v.av.slice(0, 16).filter(a => Array.isArray(a) && fin(a[0], -1e7, 1e7) && fin(a[1], -1e7, 1e7) && fin(a[2], -5, SKY_MAX + 4))
		.map(a => [a[0], a[1], a[2], Number.isInteger(a[3]) ? a[3] & 3 : 0]) : null;
	// réglages « Lumière » de la Montre (curseurs de jouer.html) ; absents ou hors des curseurs : ceux par défaut
	const t = isObj(v.tune) ? v.tune : {}, TR = { exp: [0.5, 1.8], sun: [0, 2], amb: [0.3, 2.5], sat: [0, 2] };
	const tune = fx ? Object.fromEntries(Object.entries(TR).map(([k, [lo, hi]]) => [k, fin(t[k], lo, hi) ? t[k] : 1])) : null;
	return { x, y, z, a, p, fov, fx, fade: v.fade ? 1 : 0, vd, tune, tex, av, ...(rt !== null ? { rt } : {}) };
}

// projection du jeu pour une image w x h (renderer.js, camera ; l'image d'une photo n'est jamais plus large que 4/3)
export function camOf(s, w, h) {
	let sx, sy;
	if (s.fov) { sy = 1 / Math.tan(s.fov * Math.PI / 360); sx = sy * h / w; }
	else { const half = Math.PI / 6; sx = 1 / Math.tan(half); sy = Math.cos(half) / Math.sin((h / w) * half); }
	return { x: s.x, y: s.y, z: s.z, angle: s.a, angleZ: s.p, sx, sy };
}

// le monde autour de (cx, cy) tel qu'il est maintenant (terrain + modifications des joueurs) : { x0, y0, S, data }
export async function volumeAt(db, cx, cy) {
	const S = VOL, x0 = Math.floor(cx) - S / 2, y0 = Math.floor(cy) - S / 2, SS = S * S;
	const data = new Uint8Array(SS * 32);
	for (let by = Math.floor(y0 / 256); by <= Math.floor((y0 + S - 1) / 256); by++)
		for (let bx = Math.floor(x0 / 256); bx <= Math.floor((x0 + S - 1) / 256); bx++) {
			// partie de la grande zone dans le cube (coordonnées dans la grande zone)
			const ax = Math.max(0, x0 - bx * 256), bx2 = Math.min(255, x0 + S - 1 - bx * 256);
			const ay = Math.max(0, y0 - by * 256), by2 = Math.min(255, y0 + S - 1 - by * 256);
			const t = await terrain(bx, by);
			for (let z = 0; z < 32; z++) for (let ly = ay; ly <= by2; ly++) {
				const src = ax | (ly << 8) | (z << 16), dst = (bx * 256 + ax - x0) + (by * 256 + ly - y0) * S + z * SS;
				data.set(t.subarray(src, src + bx2 - ax + 1), dst);
			}
			const edits = await db.rows(`SELECT addr, block FROM world_edits WHERE gx = ? AND gy = ?
				AND (addr & 255) BETWEEN ? AND ? AND ((addr >> 8) & 255) BETWEEN ? AND ?`, [bx, by, ax, bx2, ay, by2]);
			for (const [a, b] of edits) {
				const lx = a & 255, ly = (a >> 8) & 255, z = a >> 16;
				data[(bx * 256 + lx - x0) + (by * 256 + ly - y0) * S + z * SS] = b;
			}
		}
	return { x0, y0, S, data };
}

// ------------------------------------------------------------------ fil de travail, file d'attente
let worker = null, jobSeq = 0;
const waiting = new Map();   // numéro -> résolution
function getWorker() {
	if (worker) return worker;
	worker = new Worker(new URL('./temoin-worker.mjs', import.meta.url));
	worker.on('message', m => { const done = waiting.get(m.id); if (done) { waiting.delete(m.id); done(m); } });
	const dead = e => {
		if (e) console.error('Kube vérification des photos :', e.message || e);
		worker = null;
		for (const done of waiting.values()) done({ verdict: 'erreur', why: ['fil de travail arrêté'] });
		waiting.clear();
	};
	worker.on('error', dead);
	worker.on('exit', () => { if (worker) dead(); });
	worker.unref();   // n'empêche pas le serveur de s'arrêter
	return worker;
}
function runInWorker(job) {
	return new Promise(resolve => {
		const id = ++jobSeq, w = getWorker();
		const timer = setTimeout(() => { if (waiting.delete(id)) { resolve({ verdict: 'erreur', why: ['trop long'] }); w.terminate(); } }, JOB_MS);
		waiting.set(id, m => { clearTimeout(timer); resolve(m); });
		w.postMessage({ ...job, id }, [job.img.buffer, job.vol.data.buffer]);
	});
}

const queue = [];
let busy = false, reserved = 0;
// place dans la file, prise avant d'enregistrer la photo (des envois au même instant ne peuvent pas dépasser QUEUE_MAX) : faux
// si la file est pleine. Rendue par verifyLater, ou par releaseSlot si l'envoi échoue avant
export function reserveSlot() {
	if (queue.length + reserved >= QUEUE_MAX) return false;
	reserved++;
	return true;
}
export function releaseSlot() { if (reserved > 0) reserved--; }
// photo à vérifier (place déjà prise : reserveSlot) : { id, pid, admin, kwatch, shot, img (octets JPEG), w, h, saved : dernière
// position enregistrée [x, y], hashCheck : contrôle de l'empreinte (réglage photo_hash de l'admin) }. Renvoie la promesse du verdict : 0 rien à redire (publiée), 1 suspecte, 2 pas vérifiable,
// null erreur
export function verifyLater(p) {
	releaseSlot();
	return new Promise(done => {
		// position en direct prise maintenant (au moment de l'envoi), pas quand vient son tour
		queue.push({ ...p, live: livePos(p.pid), others: p.shot ? playersNear(p.shot.x, p.shot.y, VOL, p.pid) : [], done });
		pump();
	});
}
async function pump() {
	if (busy || !queue.length) return;
	busy = true;
	const p = queue.shift();
	const db = new Db();
	let code = null;
	try {
		const r = await verify(db, p);
		code = r.verdict === 'ok' ? 0 : r.verdict === 'suspect' || r.verdict === 'doute' ? 1 : 2;   // (doute : retenue, comme suspecte)
		delete r.id;
		// rien à redire : publiée (si elle attend encore : un modérateur a pu passer avant)
		await db.q(`UPDATE photos SET verif = ?, verif_info = ?${code === 0 ? ', hidden = CASE WHEN hidden = 2 THEN 0 ELSE hidden END' : ''} WHERE id = ?`,
			[code, JSON.stringify(r), p.id]);
	} catch (e) {
		console.error(`Kube vérification de la photo ${p.id} :`, e.message);
	} finally {
		await db.release();
		p.done(code);
		busy = false;
		setImmediate(pump);
	}
}

async function verify(db, p) {
	const s = p.shot;
	if (!s) return { verdict: 'impossible', why: ['caméra absente'] };
	// d'abord l'empreinte des textures du jeu : différente, la photo n'est pas refaite
	const tex = p.hashCheck === false ? null : officialTex();   // (contrôle coupé dans l'admin : seule la comparaison compte)
	if (tex && s.tex && !(await texAccepted(db, tex, s.tex))) return { verdict: 'suspect', why: ['empreinte'] };
	const noTex = !!tex && !s.tex;
	if (s.fade) return { verdict: 'impossible', why: ['fondu'] };
	// la caméra doit être là où est le joueur (en direct, sinon sa dernière position enregistrée) : pas ailleurs dans le monde
	const live = p.live;
	if (live && live.w !== 'main') return { verdict: 'impossible', why: ['musée'] };
	const far = live ? Math.hypot(s.x - live.x, s.y - live.y) > NEAR_LIVE || Math.abs(s.z - live.z) > NEAR_LIVE
		: p.saved ? Math.hypot(s.x - p.saved[0], s.y - p.saved[1]) > NEAR_SAVED : false;
	if (far) return { verdict: 'suspect', why: ['position'] };
	// éclairage de la Montre sans l'avoir : le jeu ne le permet pas
	if (s.fx && !p.kwatch) return { verdict: 'suspect', why: ['montre'] };
	// brouillard : celui du jeu ; un admin peut voir plus loin (au-delà du cube de monde : pas vérifiable)
	const vd = p.admin ? s.vd : 96;
	if (vd > VOL / 2) return { verdict: 'impossible', why: ['distance de vue'] };
	const fogD2 = vd === 96 ? 8160 : (vd - 6) * (vd - 6);
	const cam = camOf(s, p.w, p.h);
	const vol = await volumeAt(db, s.x, s.y);
	// autres joueurs : leur place sur la photo n'est pas jugée. Celle que le jeu annonce (là où il les a dessinés), s'il y a bien
	// un joueur à cet endroit pour le serveur (sinon, rien n'est caché : un tricheur ne peut pas cacher ce qu'il veut) ; jeu
	// d'avant : autour de leur position en direct, avec de la marge pour le temps de l'envoi
	const M = 1.2, boxes = s.av ? s.av.filter(([x, y, z]) => p.others.some(o => Math.abs(o.x - x) <= AV_NEAR && Math.abs(o.y - y) <= AV_NEAR && Math.abs(o.z - z) <= AV_NEAR))
		.map(([x, y, z, f]) => { const r = f & 1 ? AV_SWIM : f & 2 ? AV_FLASH : AV_BOX.r; return { x0: x - r, y0: y - r, z0: z + (f & 1 ? -0.6 : AV_BOX.z0), x1: x + r, y1: y + r, z1: z + AV_BOX.z1 }; })
		: p.others.map(o => ({ x0: o.x - M, y0: o.y - M, z0: o.z - 0.3, x1: o.x + M, y1: o.y + M, z1: o.z + 2.3 }));
	const r = await runInWorker({ img: new Uint8Array(p.img), vol, cam, fx: s.fx, rt: s.rt ?? null, tune: s.tune, boxes, fogD2 });
	// trop peu de kubes pour juger les textures et la lumière (mer et ciel, un joueur en gros plan) mais rien qui ne colle
	// (taches cherchées partout, ciel et eau compris) : publiée, marquée « vérifiée en partie » pour la modération
	if (r.verdict === 'incomplet') { r.verdict = 'ok'; r.part = 1; }
	// pas d'empreinte (le jeu l'envoie toujours) : dans le doute, à la modération
	if (noTex && !p.admin) { r.verdict = 'suspect'; r.why = ['empreinte absente', ...(r.why || [])]; }
	return r;
}
