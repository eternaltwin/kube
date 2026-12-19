// Stockage S3 (config.mjs, s3Cfg) : déposer, lire et effacer des fichiers. Requêtes signées ici (AWS Signature V4), sans
// dépendance ; le seau est dans le chemin de l'adresse (<endpoint>/<seau>/<clé>), comme le demande Garage.
import crypto from 'node:crypto';
import { s3Cfg } from '../config.mjs';

const S3 = s3Cfg();
export const s3On = S3 !== null;

const sha256 = d => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

async function request(method, key, body = null, type = null) {
	const url = new URL(`${S3.endpoint}/${enc(S3.bucket)}/${key.split('/').map(enc).join('/')}`);
	const date = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');   // 20261219T153000Z
	const day = date.slice(0, 8), scope = `${day}/${S3.region}/s3/aws4_request`;
	const signed = { host: url.host, 'x-amz-content-sha256': sha256(body ?? ''), 'x-amz-date': date };
	const names = Object.keys(signed).join(';');
	const canonical = [method, url.pathname, '', Object.entries(signed).map(([k, v]) => `${k}:${v}\n`).join(''), names, signed['x-amz-content-sha256']].join('\n');
	const key4 = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac('AWS4' + S3.secret, day), S3.region));
	const signature = hmac(key4, ['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n')).toString('hex');
	const headers = {
		'x-amz-content-sha256': signed['x-amz-content-sha256'], 'x-amz-date': date,
		Authorization: `AWS4-HMAC-SHA256 Credential=${S3.id}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
	};
	if (type) headers['Content-Type'] = type;
	return fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20000) });
}
const failed = async (res, what) => new Error(`S3 : ${what} : ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);

export async function s3Put(key, data, type = 'image/jpeg') {
	const res = await request('PUT', key, data, type);
	if (!res.ok) throw await failed(res, `dépôt de ${key}`);
	await res.arrayBuffer();
}
// contenu du fichier, ou null s'il n'existe pas
export async function s3Get(key) {
	const res = await request('GET', key);
	if (res.status === 404) { await res.arrayBuffer(); return null; }
	if (!res.ok) throw await failed(res, `lecture de ${key}`);
	return Buffer.from(await res.arrayBuffer());
}
// taille et empreinte MD5 (ETag d'un fichier déposé en une fois), ou null s'il n'existe pas
export async function s3Head(key) {
	const res = await request('HEAD', key);
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`S3 : taille de ${key} : ${res.status}`);
	return { size: Number(res.headers.get('content-length')), etag: String(res.headers.get('etag') ?? '').replace(/"/g, '') };
}
export async function s3Delete(key) {
	const res = await request('DELETE', key);
	if (!res.ok && res.status !== 404) throw await failed(res, `effacement de ${key}`);
	await res.arrayBuffer();
}
