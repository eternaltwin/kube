// Photos et avatars des joueurs, bannières des groupes : dans le stockage S3 s'il est rempli (core/s3.mjs), sinon en base (tables
// photo_files, avatar_files, groupe_banners et groupe_logos) ; jamais sur le disque, qu'un hébergeur peut vider à chaque mise en
// ligne. Servis par uploadsHandler aux adresses uploads/photos/..., uploads/avatars/..., uploads/banners/... et uploads/logos/...
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg } from '../config.mjs';
import { fail } from '../core/context.mjs';
import { pool } from '../core/db.mjs';
import { s3On, s3Put, s3Get, s3Head, s3Delete } from '../core/s3.mjs';
import { str } from '../core/values.mjs';
import { isPng, pngClean } from './png.mjs';

// Photo masquée (supprimée par son auteur ou par la modération, photos.hidden = 1) : son adresse <id>.jpg ne répond plus ; elle
// reste lisible à <id>.<clé>.jpg et <id>.<clé>_t.jpg, avec une clé secrète tirée de l'identifiant (les numéros se suivent :
// <id>.jpg se devinerait). Seul l'admin reçoit cette adresse (liste de modération).
export function photoKey(id) {
	// jamais de clé connue de tous : sans secret dans la configuration, on refuse plutôt que de rendre les photos masquées devinables
	const secret = String(cfg('rt_secret') || cfg('world_secret') || '');
	if (secret === '') fail('Configuration incomplète : KUBE_RT_SECRET ou KUBE_WORLD_SECRET.', 500);
	return crypto.createHmac('sha256', secret).update(`photo:${id}`).digest('hex').slice(0, 20);
}
export const photoThumb = (id, hidden) => `uploads/photos/${hidden ? `${id}.${photoKey(id)}` : id}_t.jpg`;

// image JPEG envoyée par le navigateur (« data:image/jpeg;base64,… ») : octets, ou null si ce n'est pas un JPEG
export function jpegData(v) {
	const s = str(v).replace(/^data:image\/jpeg;base64,/, '');
	if (!s || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;   // base64 strict (comme base64_decode(…, true))
	const b = Buffer.from(s, 'base64');
	return b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF ? b : null;
}
// PNG envoyé par le navigateur (« data:image/png;base64,… »), exactement size x size : octets vérifiés et nettoyés, ou null
export function pngData(v, size) {
	const s = str(v);
	if (!s.startsWith('data:image/png;base64,') || s.length > 450000) return null;
	const b = pngClean(Buffer.from(s.slice(22), 'base64'), size);
	return b && b.length <= 100000 ? b : null;
}
// largeur et hauteur d'un JPEG (en-tête SOF), ou null s'il est illisible
export function jpegSize(b) {
	let i = 2;
	while (i + 3 < b.length) {
		if (b[i] !== 0xFF) return null;
		const m = b[i + 1];
		if (m === 0xFF) { i++; continue; }                                    // remplissage
		if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }     // marqueurs sans longueur
		if (m === 0xD9 || m === 0xDA) return null;                            // fin, ou image sans en-tête de taille avant
		const len = b.readUInt16BE(i + 2);
		if (len < 2) return null;
		if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
			if (i + 9 > b.length) return null;
			const h = b.readUInt16BE(i + 5), w = b.readUInt16BE(i + 7);
			return w > 0 && h > 0 ? { w, h } : null;
		}
		i += 2 + len;
	}
	return null;
}
export async function writeFileAtomic(file, data) {
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
	await fs.promises.writeFile(tmp, data);
	await fs.promises.rename(tmp, file);
}

// ------------------------------------------------------------------ fichiers des images
// dans le S3 : photos/<id>.jpg, photos/<id>_t.jpg (miniature), avatars/<joueur>.jpg (même quand c'est un PNG : le type est lu
// dans l'image) et avatars/<joueur>_<taille>.png. Celles restées en base d'avant le S3 restent
// lisibles jusqu'à ce que moveImagesToS3 les y ait recopiées.
const photoObj = (id, thumb) => `photos/${id}${thumb ? '_t' : ''}.jpg`, avatarObj = (pid, size = 110) => `avatars/${pid}${size === 110 ? '.jpg' : `_${size}.png`}`;
export const AVATAR_SIZES = [110, 40, 24];   // 110 : image principale
const mime = b => isPng(b) ? 'image/png' : 'image/jpeg';
// images d'un groupe envoyées par son chef : bannière (banners) et image du groupe (logos), chacune dans sa table
const GROUP_IMAGES = { banners: 'groupe_banners', logos: 'groupe_logos' }, groupObj = (kind, gid) => `${kind}/${gid}.jpg`;

// dans la transaction qui crée la photo : si l'envoi échoue, la photo n'est pas créée
export async function savePhotoFiles(db, id, img, thumb) {
	if (!s3On) return db.q('INSERT INTO photo_files (photo_id, img, thumb) VALUES (?, ?, ?)', [id, img, thumb]);
	try { await Promise.all([s3Put(photoObj(id), img), s3Put(photoObj(id, true), thumb)]); } catch (e) {
		await dropPhotoFiles([id]);
		throw e;
	}
}
async function saveAvatarFile(db, pid, size, img) {
	if (s3On) {
		await s3Put(avatarObj(pid, size), img, mime(img));
		await dropAvatarRow(db, pid, size);   // l'ancien, pas encore recopié : il ne doit plus revenir
	} else if (size === 110) await db.upsert('avatar_files', { player_id: pid, img }, ['player_id'], ['img']);
	else await db.upsert('avatar_formats', { player_id: pid, size, img }, ['player_id', 'size'], ['img']);
}
const dropAvatarRow = (db, pid, size) => size === 110 ? db.q('DELETE FROM avatar_files WHERE player_id = ?', [pid])
	: db.q('DELETE FROM avatar_formats WHERE player_id = ? AND size = ?', [pid, size]);
// image d'un avatar (size : une de AVATAR_SIZES) et sa version : l'heure, pour ne jamais reprendre celle d'une image retirée, que
// les navigateurs ont encore en cache
export async function saveAvatar(db, pid, size, img, png) {
	await saveAvatarFile(db, pid, size, img);
	const col = size === 110 ? 'avatar' : `avatar${size}`;
	await db.q(`UPDATE players SET ${col} = GREATEST(${col} + 1, EXTRACT(EPOCH FROM now())::int)${size === 110 ? `, avatar_px = ${png ? 1 : 0}` : ''} WHERE id = ?`, [pid]);
}
export async function removeAvatar(db, pid, sizes = AVATAR_SIZES) {
	for (const size of sizes) {
		await dropAvatarRow(db, pid, size);
		await db.q(`UPDATE players SET ${size === 110 ? 'avatar = 0, avatar_px = 0' : `avatar${size} = 0`} WHERE id = ?`, [pid]);
	}
	await dropAvatarFile(pid, sizes);
}
// image d'un groupe envoyée par son chef (kind : banners ou logos)
export async function saveGroupImage(db, kind, gid, img) {
	if (!s3On) return db.upsert(GROUP_IMAGES[kind], { groupe_id: gid, img }, ['groupe_id'], ['img']);
	await s3Put(groupObj(kind, gid), img);
	await db.q(`DELETE FROM ${GROUP_IMAGES[kind]} WHERE groupe_id = ?`, [gid]);
}
export async function dropGroupImage(db, kind, gid) {
	await db.q(`DELETE FROM ${GROUP_IMAGES[kind]} WHERE groupe_id = ?`, [gid]);
	if (s3On) await s3Delete(groupObj(kind, gid)).catch(e => console.error('Kube : image', kind, 'du groupe', gid, ':', e.message));
}
// après l'effacement en base (photo_files, avatar_files) : effacées aussi du S3. Un échec est noté, sans bloquer la suppression.
export async function dropPhotoFiles(ids) {
	if (!s3On) return;
	for (const id of ids) for (const thumb of [false, true])
		await s3Delete(photoObj(id, thumb)).catch(e => console.error('Kube : photo', id, ':', e.message));
}
export async function dropAvatarFile(pid, sizes = AVATAR_SIZES) {
	if (s3On) for (const size of sizes) await s3Delete(avatarObj(pid, size)).catch(e => console.error('Kube : avatar', pid, ':', e.message));
}
async function imageBytes(obj, sql, ...ids) {
	if (s3On) {
		const b = await s3Get(obj);
		if (b) return b;
	}
	return (await pool.query(sql, ids)).rows[0]?.data ?? null;
}

// images restées en base d'avant le S3 : recopiées une à une, relues (taille et empreinte MD5), puis retirées de la base. Au
// démarrage, en arrière-plan ; interrompue, elle reprend au démarrage suivant. Un avatar déjà dans le S3 est plus récent : gardé.
export async function moveImagesToS3() {
	if (!s3On) return;
	const md5 = b => crypto.createHash('md5').update(b).digest('hex');
	const copy = async (obj, data, keepNewer) => {
		if (keepNewer && await s3Head(obj)) return;
		await s3Put(obj, data, mime(data));
		const h = await s3Head(obj);
		if (!h || h.size !== data.length || h.etag !== md5(data)) throw new Error(`${obj} relu différent après sa recopie`);
	};
	let photos = 0, avatars = 0, banners = 0;
	try {
		for (let rows; (rows = (await pool.query('SELECT photo_id, img, thumb FROM photo_files ORDER BY photo_id LIMIT 50')).rows).length;)
			for (const r of rows) {
				await copy(photoObj(r.photo_id), r.img);
				await copy(photoObj(r.photo_id, true), r.thumb);
				await pool.query('DELETE FROM photo_files WHERE photo_id = $1', [r.photo_id]);
				photos++;
			}
		for (let rows; (rows = (await pool.query('SELECT player_id, img FROM avatar_files ORDER BY player_id LIMIT 50')).rows).length;)
			for (const r of rows) {
				await copy(avatarObj(r.player_id), r.img, true);
				await pool.query('DELETE FROM avatar_files WHERE player_id = $1 AND img = $2', [r.player_id, r.img]);
				avatars++;
			}
		for (let rows; (rows = (await pool.query('SELECT player_id, size, img FROM avatar_formats ORDER BY player_id, size LIMIT 50')).rows).length;)
			for (const r of rows) {
				await copy(avatarObj(r.player_id, r.size), r.img, true);
				await pool.query('DELETE FROM avatar_formats WHERE player_id = $1 AND size = $2 AND img = $3', [r.player_id, r.size, r.img]);
				avatars++;
			}
		for (const [kind, table] of Object.entries(GROUP_IMAGES))
			for (let rows; (rows = (await pool.query(`SELECT groupe_id, img FROM ${table} ORDER BY groupe_id LIMIT 50`)).rows).length;)
				for (const r of rows) {
					await copy(groupObj(kind, r.groupe_id), r.img, true);
					await pool.query(`DELETE FROM ${table} WHERE groupe_id = $1 AND img = $2`, [r.groupe_id, r.img]);
					banners++;
				}
	} catch (e) {
		console.error(`Kube : recopie des images dans le S3 arrêtée (reprise au prochain démarrage) : ${e.message}`);
	}
	if (photos || avatars || banners) console.log(`Kube : ${photos} photo(s), ${avatars} avatar(s) et ${banners} image(s) de groupe recopiés de la base dans le S3.`);
}

// ------------------------------------------------------------------ images servies
const PHOTO_URL = /^\/photos\/(\d{1,9})(?:\.([0-9a-f]{20}))?(_t)?\.jpg$/, AVATAR_URL = /^\/avatars\/(\d{1,9})(?:\.(?:jpg|png)|_(40|24)\.png)$/, GROUP_URL = /^\/(banners|logos)\/(\d{1,9})\.jpg$/;
function sendImage(req, res, data, open) {
	res.set({ 'Content-Type': mime(data), 'Cache-Control': open ? 'public, max-age=86400' : 'private, no-store' });
	res.send(data);   // ETag fait par express : une image déjà dans le cache du navigateur n'est pas renvoyée (304)
}
// <base>uploads/... (routes/site.mjs) ; tout ce qui n'est pas une image connue : 404
export async function uploadsHandler(req, res, next) {
	if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(404).end();
	try {
		let m = PHOTO_URL.exec(req.path);
		if (m) {
			const id = +m[1], key = m[2], thumb = !!m[3];
			const ph = (await pool.query('SELECT hidden FROM photos WHERE id = $1', [id])).rows[0];
			// visible : seulement par <id>.jpg ; masquée : seulement par l'adresse à clé
			const ok = ph && (key === undefined ? !ph.hidden
				: ph.hidden && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(photoKey(id))));
			const data = ok && await imageBytes(photoObj(id, thumb), `SELECT ${thumb ? 'thumb' : 'img'} AS data FROM photo_files WHERE photo_id = $1`, id);
			return data ? sendImage(req, res, data, !ph.hidden) : res.status(404).end();
		}
		m = AVATAR_URL.exec(req.path);
		if (m) {
			const id = +m[1], size = +(m[2] || 110);
			const data = size === 110 ? await imageBytes(avatarObj(id), 'SELECT img AS data FROM avatar_files WHERE player_id = $1', id)
				: await imageBytes(avatarObj(id, size), 'SELECT img AS data FROM avatar_formats WHERE player_id = $1 AND size = $2', id, size);
			return data ? sendImage(req, res, data, true) : res.status(404).end();
		}
		m = GROUP_URL.exec(req.path);
		if (m) {
			const data = await imageBytes(groupObj(m[1], +m[2]), `SELECT img AS data FROM ${GROUP_IMAGES[m[1]]} WHERE groupe_id = $1`, +m[2]);
			return data ? sendImage(req, res, data, true) : res.status(404).end();
		}
		res.status(404).end();
	} catch (e) { next(e); }
}
