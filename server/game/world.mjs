// Le monde en ligne n'existe que sur le serveur. Chaque grande zone (256 x 256 x 32) est générée une fois par server/gen/world.mjs
// (src/js/worldgen.js avec la clé tirée de KUBE_WORLD_SECRET), puis gardée dans <KUBE_WORLD_CACHE>/u<univers>/ :
//   <bx>_<by>.bin.gz   le vrai terrain compressé (~10 Ko) : la référence, jamais effacée
//   <bx>_<by>.bin.z    biome + kubes compressés, ce que reçoit le jeu (filons enfermés cachés) ; action « chunk » : admins
//   <bx>_<by>.bin.t    la même chose découpée en 256 tuiles de 16 x 16 compressées une à une (action « tiles », voir tiles()),
//                      faite depuis le .z au premier besoin
//   <bx>_<by>.bin.land résumé pour la carte de l'onglet Cadeaux (admin)
// Le vrai terrain des grandes zones où l'on joue reste en mémoire (2 Mo chacune, les plus récemment lues) : savoir ce qu'il y a
// dans une case ne coûte alors rien. (Les anciens fichiers bruts <bx>_<by>.bin sont encore lus s'il n'y a pas de .gz.)
// Le jeu ne reçoit que les tuiles à portée de vue du joueur (game/vision.mjs) ; la carte du site, seulement les zones découvertes.
// worldBlock() = ce qu'il y a vraiment dans une case : la modification des joueurs si elle existe, sinon le terrain d'origine.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { cfg, WORLD_CACHE } from '../config.mjs';
import { fail } from '../core/context.mjs';
import { B_WATER, B_INVISIBLE, B_MESSAGE, VEIN_KUBES } from './constants.mjs';
import { publish } from '../realtime.mjs';
import { TILE } from '../../src/js/vision.js';

const inflateRaw = promisify(zlib.inflateRaw);
const deflateRaw = promisify(zlib.deflateRaw);
const execFileP = promisify(execFile);

export const UNIVERSE = 0;
export const RAW = 2097152;   // 256 x 256 x 32 kubes
export const DIR = path.join(WORLD_CACHE, 'u' + UNIVERSE);
const GEN = path.join(import.meta.dirname, '../gen/world.mjs');   // à côté de ce fichier (server/ ou build/)

export const worldPath = (bx, by) => path.join(DIR, `${bx}_${by}.bin`);
export const addrOf = (x, y, z) => { const bx = Math.floor(x / 256), by = Math.floor(y / 256); return [bx, by, (x - bx * 256) | ((y - by * 256) << 8) | (z << 16)]; };

// ------------------------------------------------------------------ fichiers du monde gardés en base
// u0.keep (îles de l'ancien monde gardées, server/gen/keep-islands.mjs) : sans lui, server/gen/world.mjs refait l'ancien monde
// partout. Le cache du monde peut être vidé (nouvelle mise en ligne chez un hébergeur) : la base garde l'original (world_files).
// Au démarrage, avant toute génération : la base écrit le fichier s'il manque ou diffère ; un fichier sans copie en base (ancienne
// installation) y est enregistré. Après avoir refait u0.keep : tools/import_uploads.mjs --keep, sinon la base le remplace.
export const KEEP_FILE = DIR + '.keep';
export async function syncWorldFiles(db) {
	const name = path.basename(KEEP_FILE);
	const saved = await db.val('SELECT data FROM world_files WHERE name = ?', [name]);
	const disk = fs.existsSync(KEEP_FILE) ? fs.readFileSync(KEEP_FILE) : null;
	if (saved) {
		if (disk && disk.equals(saved)) return;
		if (disk) console.warn(`Kube : ${KEEP_FILE} diffère de la copie en base : remplacé par elle.`);
		fs.mkdirSync(path.dirname(KEEP_FILE), { recursive: true });
		const tmp = `${KEEP_FILE}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, saved);
		fs.renameSync(tmp, KEEP_FILE);
	} else if (disk) {
		await db.q('INSERT INTO world_files (name, data) VALUES (?, ?) ON CONFLICT (name) DO NOTHING', [name, disk]);
		console.log(`Kube : ${name} enregistré en base.`);
	}
}

// ------------------------------------------------------------------ génération (une fois par grande zone)
const known = new Set();      // grandes zones dont les fichiers existent (vérifié une fois)
const running = new Map();    // générations en cours : une seule par grande zone, même demandée par plusieurs joueurs
const GEN_MAX = Math.max(1, Math.min(4, (os.availableParallelism?.() ?? 2) - 1));
let genActive = 0;
const genQueue = [];

export function generated(bx, by) {
	const k = `${bx},${by}`;
	if (known.has(k)) return true;
	const f = worldPath(bx, by);
	if (fs.existsSync(f + '.z') && (fs.existsSync(f + '.gz') || fs.existsSync(f))) { known.add(k); return true; }
	return false;
}
// grande zone générée au besoin ; renvoie le chemin de base (.bin)
export async function ensure(bx, by) {
	const f = worldPath(bx, by);
	if (generated(bx, by)) return f;
	const k = `${bx},${by}`;
	let p = running.get(k);
	if (!p) {
		p = generate(bx, by, f).finally(() => running.delete(k));
		running.set(k, p);
	}
	await p;
	return f;
}
async function generate(bx, by, f) {
	if (genActive >= GEN_MAX) await new Promise(r => genQueue.push(r));   // au plus GEN_MAX générations en même temps
	genActive++;
	try {
		fs.mkdirSync(DIR, { recursive: true });
		await execFileP(process.execPath, [GEN, String(UNIVERSE), String(bx), String(by), f], {
			// la graine secrète passe par l'environnement (pas sur la ligne de commande, visible dans la liste des processus)
			env: { ...process.env, KUBE_WORLD_SECRET: String(cfg('world_secret', '')) }, timeout: 120000, windowsHide: true,
		});
	} catch (e) {
		console.error(`Kube : génération du monde impossible (${bx}, ${by}) :`, (e.stderr || e.message || '').toString().trim());
		fail('Le serveur ne peut pas générer le monde.', 500);
	} finally {
		genActive--;
		genQueue.shift()?.();
	}
	if (!generated(bx, by)) fail('Le serveur ne peut pas générer le monde.', 500);
}

// ------------------------------------------------------------------ terrain d'origine en mémoire
const TERRAIN_MAX = Math.max(4, cfg('world_mem', 32));   // grandes zones gardées (2 Mo chacune)
const terrains = new Map();   // "bx,by" -> Promise<Buffer>, les plus récemment lues à la fin
// vrai terrain d'une grande zone (2 Mo, un octet par kube : x | y << 8 | z << 16), sans les modifications des joueurs
export function terrain(bx, by) {
	const k = `${bx},${by}`;
	let p = terrains.get(k);
	if (p) { terrains.delete(k); terrains.set(k, p); return p; }
	p = readTerrain(bx, by);
	p.catch(() => terrains.delete(k));
	terrains.set(k, p);
	if (terrains.size > TERRAIN_MAX) terrains.delete(terrains.keys().next().value);
	return p;
}
// même chose sans la garder en mémoire (admin : parcours de centaines de grandes zones, qui chasserait celles des joueurs)
export function terrainPeek(bx, by) {
	return terrains.get(`${bx},${by}`) ?? readTerrain(bx, by);
}
async function readTerrain(bx, by) {
	const f = await ensure(bx, by);
	let t;
	try { t = fs.existsSync(f + '.gz') ? await inflateRaw(await fs.promises.readFile(f + '.gz')) : await fs.promises.readFile(f); } catch { t = null; }
	if (!t || t.length !== RAW) { console.error(`Kube : ${f}.gz illisible`); fail('Le serveur ne peut pas lire le monde.', 500); }
	return t;
}

// la grande zone telle que le jeu la reçoit (sans les modifications des joueurs, envoyées à part par l'action « zone »)
const chunks = new Map();   // "bx,by" -> Buffer (.z, quelques Ko)
export async function worldChunk(bx, by) {
	const k = `${bx},${by}`;
	let c = chunks.get(k);
	if (c) { chunks.delete(k); chunks.set(k, c); return c; }
	c = await fs.promises.readFile((await ensure(bx, by)) + '.z');
	chunks.set(k, c);
	if (chunks.size > 512) chunks.delete(chunks.keys().next().value);
	return c;
}
// ------------------------------------------------------------------ tuiles (ce que le jeu reçoit, voir src/js/vision.js)
// Fichier .t : « KT1 » + 0, 257 décalages u32 (début de chaque tuile après l'en-tête, puis la fin), puis les 256 tuiles, chacune
// en deflate brut de [biome 256 octets][kubes 8 192 octets : x | y << 4 | z << 8]. Tuile n° (tx & 15) | (ty & 15) << 4.
// Faites une fois par grande zone (~30 ms, compression hors du fil principal), envoyées telles quelles : rien à calculer par requête.
export const TILE_RAW = TILE * TILE + TILE * TILE * 32;   // 8 448 octets
const T_HEAD = 4 + 257 * 4;
const tileFiles = new Map();   // "bx,by" -> Promise<Buffer> (.t), les plus récemment lues à la fin
// truth : vrai terrain (.gz, filons enfermés compris), pour les admins hors test anti-triche (rayons X) -> fichier .ta
async function buildTiles(f, truth = false) {
	const raw = await inflateRaw(await fs.promises.readFile(f + '.z'));   // [biome 65 536][kubes 2 097 152]
	if (truth) raw.set(fs.existsSync(f + '.gz') ? await inflateRaw(await fs.promises.readFile(f + '.gz')) : await fs.promises.readFile(f), 65536);
	const parts = await Promise.all(Array.from({ length: 256 }, (_, t) => {
		const x0 = (t & 15) * TILE, y0 = (t >> 4) * TILE, out = Buffer.allocUnsafe(TILE_RAW);
		for (let y = 0; y < TILE; y++) raw.copy(out, y * TILE, (y0 + y) * 256 + x0, (y0 + y) * 256 + x0 + TILE);
		for (let z = 0; z < 32; z++)
			for (let y = 0; y < TILE; y++) {
				const src = 65536 + (x0 | ((y0 + y) << 8) | (z << 16));
				raw.copy(out, 256 + (y << 4 | z << 8), src, src + TILE);
			}
		return deflateRaw(out, { level: 9 });
	}));
	const head = Buffer.alloc(T_HEAD);
	head.write('KT1\0', 0, 'latin1');
	let o = 0;
	parts.forEach((p, i) => { head.writeUInt32LE(o, 4 + i * 4); o += p.length; });
	head.writeUInt32LE(o, 4 + 256 * 4);
	const buf = Buffer.concat([head, ...parts]);
	const ext = truth ? '.ta' : '.t', tmp = `${f}${ext}.${process.pid}.tmp`;
	await fs.promises.writeFile(tmp, buf);
	await fs.promises.rename(tmp, f + ext);   // jamais un fichier à moitié écrit
	return buf;
}
async function readTiles(bx, by, truth) {
	const f = await ensure(bx, by), ext = truth ? '.ta' : '.t';
	try {
		const [st, sz] = await Promise.all([fs.promises.stat(f + ext), fs.promises.stat(f + '.z')]);
		if (st.mtimeMs >= sz.mtimeMs) {
			const buf = await fs.promises.readFile(f + ext);
			if (buf.length > T_HEAD && buf.toString('latin1', 0, 4) === 'KT1\0') return buf;
		}
	} catch { }
	return buildTiles(f, truth);
}
// tuile t de la grande zone (bx, by), compressée (vue sur le fichier, pas de copie)
// truth : vrai terrain (admins hors test anti-triche), sinon ce que reçoivent les joueurs (filons enfermés cachés)
export async function worldTile(bx, by, t, truth = false) {
	const k = `${bx},${by}${truth ? ',v' : ''}`;
	let p = tileFiles.get(k);
	if (p) { tileFiles.delete(k); tileFiles.set(k, p); }
	else {
		p = readTiles(bx, by, truth);
		p.catch(() => tileFiles.delete(k));
		tileFiles.set(k, p);
		if (tileFiles.size > 256) tileFiles.delete(tileFiles.keys().next().value);   // ~60 Ko chacune
	}
	const buf = await p;
	return buf.subarray(T_HEAD + buf.readUInt32LE(4 + t * 4), T_HEAD + buf.readUInt32LE(8 + t * 4));
}

// cache vidé (outils : monde remis à zéro)
export function forget() { known.clear(); terrains.clear(); chunks.clear(); tileFiles.clear(); }

// kube du terrain d'origine
export async function worldBase(x, y, z) {
	if (z < 0 || z > 31) return 0;
	const [bx, by, a] = addrOf(x, y, z);
	return (await terrain(bx, by))[a];
}

// ------------------------------------------------------------------ modifications des joueurs (table world_edits)
export async function blockAt(ctx, x, y, z) {
	const [bx, by, a] = addrOf(x, y, z);
	return ctx.db.val('SELECT block FROM world_edits WHERE gx = ? AND gy = ? AND addr = ?', [bx, by, a]);
}
// ce qu'il y a vraiment dans la case
export async function worldBlock(ctx, x, y, z) {
	return (await blockAt(ctx, x, y, z)) ?? worldBase(x, y, z);
}
// plusieurs cases d'un coup (une seule requête par grande zone) : [[x, y, z], …] -> Map "x,y,z" -> kube (dans l'ordre des cases)
export async function worldBlocks(ctx, cells) {
	const out = new Map();
	if (!cells.length) return out;
	const groups = new Map();
	for (const [x, y, z] of cells) {
		const [bx, by, a] = addrOf(x, y, z);
		const k = `${bx},${by}`;
		if (!groups.has(k)) groups.set(k, new Set());
		groups.get(k).add(a);
	}
	const edits = new Map(), bases = new Map();
	for (const [k, addrs] of groups) {
		const [bx, by] = k.split(',').map(Number);
		for (const [a, b] of await ctx.db.rows('SELECT addr, block FROM world_edits WHERE gx = ? AND gy = ? AND addr = ANY(?::int[])', [bx, by, [...addrs]]))
			edits.set(`${k}:${a}`, b);
	}
	for (const [x, y, z] of cells) {
		const [bx, by, a] = addrOf(x, y, z), key = `${x},${y},${z}`;
		let b = edits.get(`${bx},${by}:${a}`);
		if (b === undefined) {
			if (z < 0 || z > 31) b = 0;
			else {
				const k = `${bx},${by}`;
				if (!bases.has(k)) bases.set(k, await terrain(bx, by));
				b = bases.get(k)[a];
			}
		}
		if (!out.has(key)) out.set(key, b);
	}
	return out;
}
// un kube donné (connu du serveur, donc posé ou révélé) dans un petit volume autour d'un point
export async function blockNear(ctx, id, x, y, z, r = 1, down = 2, up = 1) {
	const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
	const groups = new Map();
	for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -down; dz <= up; dz++) {
		const zz = z0 + dz;
		if (zz < 1 || zz > 31) continue;
		const [bx, by, a] = addrOf(x0 + dx, y0 + dy, zz);
		const k = `${bx},${by}`;
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(a);
	}
	for (const [k, addrs] of groups) {
		const [bx, by] = k.split(',').map(Number);
		if (await ctx.db.val('SELECT 1 FROM world_edits WHERE gx = ? AND gy = ? AND block = ? AND addr = ANY(?::int[]) LIMIT 1', [bx, by, id, addrs])) return true;
	}
	return false;
}
// comme blockNear, pour un grand rayon (kube Ressort à portée d'un saut en pleine course) : lit seulement les kubes de ce type
// posés dans les grandes zones touchées (peu nombreux), au lieu de demander chaque case une par une
export async function blockNearWide(ctx, id, x, y, z, r, down = 14, up = 0) {
	const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
	const gx0 = Math.floor((x0 - r) / 256), gx1 = Math.floor((x0 + r) / 256), gy0 = Math.floor((y0 - r) / 256), gy1 = Math.floor((y0 + r) / 256);
	for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
		const rows = await ctx.db.all('SELECT addr FROM world_edits WHERE gx = ? AND gy = ? AND block = ?', [gx, gy, id]);
		for (const { addr } of rows) {
			const a = Number(addr), bx = gx * 256 + (a & 255), by = gy * 256 + ((a >> 8) & 255), bz = a >> 16;
			if (Math.abs(bx - x0) <= r && Math.abs(by - y0) <= r && bz >= z0 - down && bz <= z0 + up) return true;
		}
	}
	return false;
}
// enregistre un kube posé (b) ou pris (0) ; les autres joueurs le voient tout de suite (fin de la requête)
export async function writeBlock(ctx, me, x, y, z, b) {
	const [bx, by, a] = addrOf(x, y, z);
	await ctx.db.q(`WITH w AS (INSERT INTO world_edits (gx, gy, addr, block, player_id, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block, player_id = EXCLUDED.player_id, updated_at = EXCLUDED.updated_at)
		INSERT INTO edit_log (gx, gy, addr, block, player_id) VALUES (?, ?, ?, ?, ?)`, [bx, by, a, b, me.id, bx, by, a, b, me.id]);
	ctx.rtEdit(me.id, x, y, z, b);
	if (b === 0) await revealVeins(ctx, x, y, z);
}
// cases transformées par le serveur (mégakube, exil) : la dernière action (touche U) n'est plus annulable si elle porte sur l'une
// d'elles. Sinon, dans la minute, prendre le kube obtenu là où était posé le 27e kube était pris pour une annulation, et refusé.
export function forgetUndo(sess, cells) {
	const u = sess.get('undo');
	if (u && cells.some(([x, y, z]) => `${x},${y},${z}` === u[0])) sess.del('undo');
}

// Une case vient d'être vidée : les filons à côté, masqués dans ce que reçoit le jeu (voir server/gen/world.mjs), deviennent
// visibles. On envoie leurs vrais kubes (toute la veine reliée) comme des modifications sans joueur : le jeu les applique comme
// les autres. Coût : 6 lectures du terrain en mémoire ; la base n'est interrogée que si un voisin est un filon (rare).
export async function revealVeins(ctx, x, y, z) {
	const next = (x, y, z) => [[x - 1, y, z], [x + 1, y, z], [x, y - 1, z], [x, y + 1, z], [x, y, z - 1], [x, y, z + 1]];
	const todo = next(x, y, z), seen = new Set(), out = [];
	while (todo.length && seen.size < 96) {
		const [cx, cy, cz] = todo.pop();
		const k = `${cx},${cy},${cz}`;
		if (seen.has(k) || cz < 1 || cz > 31) continue;
		seen.add(k);
		const v = await worldBase(cx, cy, cz);
		if (!VEIN_KUBES.has(v) || (await blockAt(ctx, cx, cy, cz)) !== null) continue;   // pas un filon, ou déjà modifié (donc connu du jeu)
		const [bx, by, a] = addrOf(cx, cy, cz);
		await ctx.db.q(`WITH w AS (INSERT INTO world_edits (gx, gy, addr, block) VALUES (?, ?, ?, ?) ON CONFLICT (gx, gy, addr) DO NOTHING)
			INSERT INTO edit_log (gx, gy, addr, block, player_id) VALUES (?, ?, ?, ?, NULL)`, [bx, by, a, v, bx, by, a, v]);
		out.push([cx, cy, cz, v, 1]);   // 1 : révélation (le jeu l'ignore si le joueur a déjà changé cette case)
		todo.push(...next(cx, cy, cz));
	}
	if (out.length) publish({ t: 'e', by: 0, l: out });   // tout de suite, au joueur qui creuse aussi
}

// la grande zone entière avec les modifications des joueurs (copie de 2 Mo, un octet par kube)
export async function worldWithEdits(ctx, bx, by) {
	const t = Buffer.from(await terrain(bx, by));
	for (const [a, b] of await ctx.db.rows('SELECT addr, block FROM world_edits WHERE gx = ? AND gy = ?', [bx, by])) t[a] = b;
	return t;
}

// Vue du dessus pour la carte du site : pour chaque colonne de la grande zone, le kube visible d'en haut et sa hauteur (les kubes
// Mirage, invisibles, sont traversés). Seulement pour les zones 32 x 32 de zones (Set "zx,zy") ; ailleurs 0.
// Renvoie 65 536 octets de kubes, 65 536 octets de hauteurs puis 65 536 octets de biomes.
export async function worldTop(ctx, bx, by, zones) {
	const out = Buffer.alloc(65536 * 3);
	const todo = [];
	for (let zy = 0; zy < 8; zy++) for (let zx = 0; zx < 8; zx++) if (zones.has(`${bx * 8 + zx},${by * 8 + zy}`)) todo.push([zx, zy]);
	if (!todo.length) return out;
	const t = await worldWithEdits(ctx, bx, by);
	// biome (survol de la carte : « Zone [x][y] — Forêt... ») : début du .z, seulement pour les zones connues
	const bio = (await inflateRaw(await worldChunk(bx, by))).subarray(0, 65536);
	for (const [zx, zy] of todo)
		for (let y = zy * 32; y < zy * 32 + 32; y++) {
			bio.copy(out, 131072 + zx * 32 + (y << 8), zx * 32 + (y << 8), zx * 32 + (y << 8) + 32);
			for (let x = zx * 32; x < zx * 32 + 32; x++) {
				const a = x | (y << 8);
				for (let z = 31; z >= 0; z--) {
					const b = t[a | (z << 16)];
					if (b !== 0 && b !== B_INVISIBLE) { out[a] = b; out[65536 + a] = z; break; }
				}
			}
		}
	return out;
}

// contenu d'une zone 32 x 32 : kubes (hors eau) et colonnes occupées — conditions de l'offre spéciale de location
export async function zoneCounts(ctx, zx, zy) {
	const bx = Math.floor(zx * 32 / 256), by = Math.floor(zy * 32 / 256);
	const t = await worldWithEdits(ctx, bx, by);
	const ox = zx * 32 - bx * 256, oy = zy * 32 - by * 256;
	let count = 0, ground = 0, forums = 0;
	for (let y = oy; y < oy + 32; y++) for (let x = ox; x < ox + 32; x++) {
		let col = false;
		for (let z = 1; z < 32; z++) {
			const b = t[x | (y << 8) | (z << 16)];
			if (b !== 0 && b !== B_WATER) { count++; col = true; }
			if (b === B_MESSAGE) forums++;
		}
		if (col) ground++;
	}
	return { count, ground, forums };
}
// offre spéciale de location : moins de 200 kubes et 130 colonnes occupées au plus
export async function specialOk(ctx, zx, zy) {
	const c = await zoneCounts(ctx, zx, zy);
	return c.count < 200 && c.ground <= 130;
}

// ménage : fichiers bruts (2 Mo) qui ont leur .gz, inutiles depuis que le terrain se lit compressé
export async function pruneRaw() {
	let n = 0;
	let names;
	try { names = await fs.promises.readdir(DIR); } catch { return 0; }
	const set = new Set(names);
	for (const f of names) if (f.endsWith('.bin') && set.has(f + '.gz') && set.has(f + '.z')) { try { await fs.promises.unlink(path.join(DIR, f)); n++; } catch { } }
	return n;
}
