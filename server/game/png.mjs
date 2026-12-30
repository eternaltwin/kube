// PNG envoyé par un joueur (avatars) : vérifié en entier puis réécrit avec les seuls morceaux qui font l'image. Les pixels sont
// ceux du fichier, à l'identique ; textes, date, profil, animation et octets ajoutés à la fin ne sont ni gardés ni servis.
import zlib from 'node:zlib';

const SIGN = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
export const isPng = b => b.length > 8 && b.subarray(0, 8).equals(SIGN);
// type de couleur : [valeurs par pixel, profondeurs permises]
const COLORS = { 0: [1, [1, 2, 4, 8, 16]], 2: [3, [8, 16]], 3: [1, [1, 2, 4, 8]], 4: [2, [8, 16]], 6: [4, [8, 16]] };

// b : octets du fichier ; size : côté exact attendu. Le PNG nettoyé, ou null (illisible, autre taille, entrelacé)
export function pngClean(b, size) {
	if (!isPng(b)) return null;
	const kept = [SIGN], data = [];
	let head = null, plte = false, i = 8;
	for (; ;) {
		if (i + 12 > b.length) return null;
		const len = b.readUInt32BE(i), end = i + 12 + len;
		if (end > b.length) return null;
		const type = b.toString('latin1', i + 4, i + 8), body = b.subarray(i + 8, end - 4);
		if (zlib.crc32(b.subarray(i + 4, end - 4)) !== b.readUInt32BE(end - 4)) return null;
		if (!head) {
			if (type !== 'IHDR' || len !== 13) return null;
			head = { depth: body[8], color: COLORS[body[9]], pal: body[9] === 3 };
			if (body.readUInt32BE(0) !== size || body.readUInt32BE(4) !== size || !head.color?.[1].includes(head.depth)
				|| body[10] || body[11] || body[12]) return null;
		} else if (type === 'IHDR') return null;
		if (type === 'PLTE') plte = true;
		if (type === 'IDAT') data.push(body);
		if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) kept.push(b.subarray(i, end));
		i = end;
		if (type === 'IEND') break;
	}
	if (head.pal && !plte) return null;
	// les pixels : une ligne = un octet de filtre (0 à 4) puis ses points ; ni plus ni moins (une image piégée s'arrête à la taille attendue)
	const row = 1 + Math.ceil(size * head.color[0] * head.depth / 8);
	let px;
	try { px = zlib.inflateSync(Buffer.concat(data), { maxOutputLength: row * size }); } catch (e) { return null; }
	if (px.length !== row * size) return null;
	for (let y = 0; y < size; y++) if (px[y * row] > 4) return null;
	return Buffer.concat(kept);
}
