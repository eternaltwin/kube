// Essai : avatars par taille (server/game/photos.mjs, png.mjs). PNG gardé au pixel près et nettoyé, fichiers faux ou de mauvaise taille
// refusés, image principale en repli, type servi, retrait par taille, par l'admin et avec le compte. Base de TEST : crée des comptes et les efface.
// usage (Docker) : docker compose exec app node tools/test/avatars_test.mjs [http://localhost:8080/kube/]
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra).slice(0, 300))); if (!cond) fails++; };
const q = async (sql, a = []) => (await db.query(sql, a)).rows;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
async function call(p, a, b = {}) {
	const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: 'KUBESESS=' + p.cookie }, body: JSON.stringify(b) });
	return { status: r.status, ...await r.json().catch(() => ({})) };
}
const get = async url => { const r = await fetch(SITE + url); return { status: r.status, type: r.headers.get('content-type'), sniff: r.headers.get('x-content-type-options'), body: Buffer.from(await r.arrayBuffer()) }; };
const made = [];
async function player(extra = {}) {
	const pseudo = 'Ava' + Math.random().toString(36).slice(2, 8), cookie = crypto.randomBytes(32).toString('base64url');
	const id = (await q("INSERT INTO players (pseudo, pass_hash, items, is_admin, is_guest) VALUES ($1, '!', '{}', $2, $3) RETURNING id", [pseudo, extra.admin ? 1 : 0, extra.guest ? 1 : 0]))[0].id;
	await q("INSERT INTO sessions (id, data, expires) VALUES ($1, $2, now() + interval '1 day')", [sha(cookie), JSON.stringify({ pid: id, sv: 0 })]);
	made.push(id);
	return { id, pseudo, cookie };
}
// --- PNG RGBA de w x h, pixels au hasard ; o.extra : morceaux en plus, o.data : autres octets de pixels, o.crc : somme fausse
const SIGN = Buffer.from('89504e470d0a1a0a', 'hex');
const chunk = (type, data, bad) => {
	const t = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
	len.writeUInt32BE(data.length); crc.writeUInt32BE((zlib.crc32(t) ^ (bad ? 1 : 0)) >>> 0);
	return Buffer.concat([len, t, crc]);
};
function png(w, h = w, o = {}) {
	const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6; head[12] = o.interlaced ? 1 : 0;
	const raw = o.data ?? Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), crypto.randomBytes(w * 4)])));
	return Buffer.concat([SIGN, chunk('IHDR', head), ...(o.extra ?? []), chunk('IDAT', zlib.deflateSync(raw), o.crc), chunk('IEND', Buffer.alloc(0)), o.tail ?? Buffer.alloc(0)]);
}
const url = b => 'data:image/png;base64,' + b.toString('base64');
// en-tête JPEG suffisant pour le serveur (signature et taille)
const jpg = 'data:image/jpeg;base64,' + Buffer.from('ffd8ffc0000b08006e006e01011100ffd9', 'hex').toString('base64');
let photo = 0;
try {
	const A = await player(), M = await player({ admin: true }), V = await player({ guest: true });
	const set = (format, b) => call(A, 'avatar_set', { format, img: typeof b === 'string' ? b : url(b) });
	ok((await call(V, 'avatar_set', { format: 40, img: url(png(40)) })).status === 403, 'visiteur : refusé');

	let r = await call(A, 'avatar_set', { img: jpg });
	ok(r.ok && /\/\d+\.jpg\?v=/.test(r.avatar) && r.avatar40 === r.avatar && r.avatar24 === r.avatar, 'JPEG sans format (comme avant) : sert à toutes les tailles', r);
	const mainUrl = r.avatar;
	ok((await get(mainUrl)).type === 'image/jpeg', 'servi en JPEG');

	const p40 = png(40), p24 = png(24);
	r = await set(40, p40);
	ok(r.ok && r.avatar === mainUrl && r.avatar40.includes('_40.png?v=') && r.avatar24 === mainUrl, 'PNG 40 : à part, les autres ne changent pas', r);
	const url40 = r.avatar40;
	let f = await get(url40);
	ok(f.type === 'image/png' && f.sniff === 'nosniff' && f.body.equals(p40), 'servi en PNG, octet pour octet', [f.type, f.sniff]);
	r = await set(24, png(24, 24, { extra: [chunk('tEXt', Buffer.from('Comment\0<script>secret</script>')), chunk('acTL', Buffer.alloc(8))], tail: Buffer.from('PK<script>') }));
	f = await get(r.avatar24);
	ok(r.ok && !f.body.includes('script') && !f.body.includes('acTL') && f.body.subarray(-8, -4).toString() === 'IEND', 'textes, animation et octets ajoutés : retirés', r);

	for (const [what, format, b] of [
		['mauvaise taille', 40, png(41)], ['pas carré', 40, png(40, 24)], ['taille d\'un autre format', 24, p40], ['JPEG pour 40', 40, jpg],
		['format inconnu', 60, png(60)], ['somme de contrôle fausse', 40, png(40, 40, { crc: true })], ['tronqué', 40, p40.subarray(0, p40.length - 20)],
		['entrelacé', 40, png(40, 40, { interlaced: true })], ['pixels en moins', 40, png(40, 40, { data: Buffer.alloc(100) })],
		['pixels en trop (bombe)', 40, png(40, 40, { data: Buffer.alloc(20e6) })], ['HTML déguisé', 40, Buffer.concat([SIGN, Buffer.from('<html><script>1</script>')])],
		['texte', 40, 'data:image/png;base64,!!!'], ['SVG', 40, 'data:image/svg+xml;base64,PHN2Zy8+'],
	]) { r = await set(format, b); ok(r.status === 400, 'refusé : ' + what, r); }
	ok((await get(url40)).body.equals(p40), 'l\'image d\'avant n\'a pas bougé');

	// --- où chaque taille sert
	photo = (await q("INSERT INTO photos (player_id, w, h, zx, zy, title) VALUES ($1, 10, 10, 5, 5, 't') RETURNING id", [M.id]))[0].id;
	r = await call(A, 'photo_comment', { id: photo, text: 'joli' });
	ok(r.photo?.comments[0].avatar === url40, 'commentaire : image de 40', r.photo?.comments);
	await q("INSERT INTO zone_posts (zx, zy, player_id, text) VALUES (777778, 777778, $1, 'z')", [A.id]);
	r = await call(M, 'zforum', { zx: 777778, zy: 777778 });
	ok(r.posts?.[0].avatar === url40, 'forum de zone : image de 40', r);
	r = await call(M, 'player_page', { id: A.id });
	ok(r.player?.avatar === mainUrl, 'fiche : image principale', r.player?.avatar);

	// --- image principale en PNG
	const p110 = png(110);
	r = await set(110, p110);
	f = await get(r.avatar);
	ok(r.ok && /\/\d+\.png\?v=/.test(r.avatar) && r.avatar !== mainUrl && f.type === 'image/png' && f.body.equals(p110), 'PNG de 110 : gardé tel quel', r);
	r = await set(110, png(128));
	ok(r.status === 400, 'PNG principal d\'une autre taille : refusé', r);

	// --- retrait
	r = await call(A, 'avatar_remove', { format: 40 });
	ok(r.ok && r.avatar40 === r.avatar && r.avatar24.includes('_24.'), 'retrait de 40 : retour à l\'image principale, 24 gardée', r);
	ok((await get(url40)).status === 404, 'image retirée : 404');
	r = await call(A, 'avatar_remove', { format: 110 });
	ok(r.avatar === null && r.avatar40 === null && r.avatar24.includes('_24.'), 'retrait de l\'image principale seule', r);
	await set(40, p40);
	r = await call(M, 'admin_act', { id: A.id, do: 'avatar' });
	const left = async () => (await q('SELECT (SELECT COUNT(*) FROM avatar_files WHERE player_id = $1)::int + (SELECT COUNT(*) FROM avatar_formats WHERE player_id = $1)::int AS n', [A.id]))[0].n;
	const row = (await q('SELECT avatar, avatar_px, avatar40, avatar24 FROM players WHERE id = $1', [A.id]))[0];
	ok(r.ok && await left() === 0 && Object.values(row).every(v => v === 0), 'admin « Retirer l\'avatar » : toutes les tailles', [r, row]);
	await set(110, p110); await set(24, p24);
	r = await call(M, 'admin_act', { id: A.id, do: 'delete' });
	ok(r.ok && await left() === 0, 'compte supprimé : plus aucune image', r);
} finally {
	await q('DELETE FROM photos WHERE id = $1', [photo]);
	for (const x of ['photo_comments', 'zone_posts', 'notifs', 'wallet_history', 'avatar_files']) await q(`DELETE FROM ${x} WHERE player_id = ANY($1)`, [made]);
	await q('DELETE FROM sessions WHERE data ~ $1', [`"pid":(${made.join('|')}),`]);
	await q('DELETE FROM players WHERE id = ANY($1)', [made]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
