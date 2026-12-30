// Confidentialité des zones louées (rentals.secret : 0 publique, 1 invisible sur le profil, 2 invisible partout) : au niveau 1, la carte
// (map_zones) donne leur nom et leur locataire, mais seulement aux joueurs qui connaissent la zone (Dolmen touché, ou sur place) ; au
// niveau 2, seulement « louée » ; jamais celles d'un groupe d'exil. Changement groupé (rent_secret), anciennes cases. Serveur et base de TEST.
// usage : KUBE_DB_URL=... node tools/test/zones_privees_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
const BASE = process.argv[2] || 'http://localhost:8080/kube/';
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const tag = Math.random().toString(36).slice(2, 8), X = 4000 + Math.floor(Math.random() * 900) * 10, Y = -7000;
const all = [];
async function account(name) {
	const pseudo = `${name}_${tag}`, r = await fetch(`${BASE}dev/login?pseudo=${pseudo}`, { redirect: 'manual' });
	const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
	const id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
	all.push(id);
	return { pseudo, id, call: async (action, body = {}) => (await fetch(`${BASE}api/${action}`, { method: 'POST',
		headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) })).json() };
}
const zone = (p, zx, zy, name, { secret = 1, exile = 0, rights = '[]' } = {}) => db.query(`INSERT INTO rentals (zx, zy, player_id, until, name, secret, exile, rights)
	VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '10 days', $4, $5, $6, $7)`, [zx, zy, p.id, name, secret, exile, rights]);
const at = (l, zx, zy) => (l || []).find(r => r.zx === zx && r.zy === zy);
try {
	const a = await account('loc'), b = await account('dolmen'), c = await account('ignore');
	await zone(a, X, Y, 'Cabane');
	await zone(a, X + 1, Y, 'Voisine');
	await zone(a, X, Y + 2, 'Exil', { exile: 1 });
	await db.query('UPDATE players SET discovered = $1 WHERE id = $2', [JSON.stringify([`${X},${Y}`, `${X},${Y + 2}`]), b.id]);

	let m = await b.call('map_zones'), z = at(m.rentals, X, Y);
	ok(z && z.name === 'Cabane' && z.owner === a.pseudo && z.ownerId === a.id, 'zone découverte : nom et locataire', m);
	ok(z && !('rights' in z) && !('desc' in z), 'ni droits ni description', z);
	ok(!at(m.rentals, X + 1, Y), 'zone voisine pas découverte : rien');
	ok(!at(m.rentals, X, Y + 2), 'exil découvert : toujours caché');
	m = await c.call('map_zones');
	ok(Array.isArray(m.rentals) && !m.rentals.some(r => r.ownerId === a.id), 'joueur qui n\'a rien découvert : rien', m);
	const me = await c.call('me');
	ok(Array.isArray(me.rentals) && !me.rentals.some(r => r.ownerId === a.id), 'ni dans les locations envoyées à tous', Object.keys(me));
	await db.query('UPDATE players SET px = $1, py = $2, pz = 5 WHERE id = $3', [X * 32 + 16, Y * 32 + 16, c.id]);
	m = await c.call('map_zones');
	ok(at(m.rentals, X, Y)?.owner === a.pseudo, 'sur place : nom et locataire');
	const p = await b.call('player_page', { id: a.id });
	ok(p.rentals && !p.rentals.length, 'fiche publique : aucune zone', p.rentals);

	const level = async (zx = X, zy = Y) => (await db.query('SELECT secret, name, rights FROM rentals WHERE zx = $1 AND zy = $2', [zx, zy])).rows[0];
	let r = await a.call('rent_secret', { zones: [[X, Y], [X + 1, Y]], secret: 2 });
	ok(at(r.rentals, X, Y)?.secret === 2 && (await level(X + 1)).secret === 2, 'deux zones invisibles partout d\'un coup', r);
	ok((await level()).name === 'Cabane', 'le nom ne change pas');
	z = at((await b.call('map_zones')).rentals, X, Y);
	ok(z && z.anon && !('name' in z) && !('owner' in z) && !('ownerId' in z), 'niveau 2, zone découverte : louée, sans nom ni locataire', z);
	ok(at((await c.call('me')).rentals, X, Y)?.near === true, 'niveau 2, sur place : envoyée au jeu (near), pas à la carte');
	r = await a.call('rent_secret', { zones: [[X, Y]], secret: 0 });
	ok((await b.call('player_page', { id: a.id })).rentals.length === 1, 'publique : sur la fiche');
	ok(at((await b.call('me')).rentals, X, Y)?.owner === a.pseudo, 'publique : envoyée à tous');

	// refus
	r = await b.call('rent_secret', { zones: [[X, Y]], secret: 2 });
	ok(r.error && (await level()).secret === 0, 'zone d\'un autre : refusé', r);
	await zone(b, X + 5, Y, 'À b', { secret: 0, rights: JSON.stringify([{ name: a.pseudo, manage: true }]) });
	r = await a.call('rent_secret', { zones: [[X, Y], [X + 5, Y]], secret: 2 });
	ok(r.error && (await level()).secret === 0 && (await level(X + 5)).secret === 0, 'gérant, même avec une de ses zones : tout est refusé', r);
	r = await a.call('rent_update', { zx: X + 5, zy: Y, name: 'Gérée', desc: '', rights: [], secret: 2 });
	ok(!r.error && (await level(X + 5)).secret === 0 && (await level(X + 5)).name === 'Gérée', 'gérant (rent_update) : nom changé, pas la confidentialité', r);
	for (const secret of [3, -1, '1', null, undefined]) ok((await a.call('rent_secret', { zones: [[X, Y]], secret })).error, `niveau ${JSON.stringify(secret)} refusé`);
	for (const zones of [[], null, 'x', [[1]], [['a', 'b']], [[1e12, 0]]]) ok((await a.call('rent_secret', { zones, secret: 1 })).error, `zones ${JSON.stringify(zones)} refusées`);

	// ancienne case à cocher (vrai / faux)
	const old = secret => a.call('rent_update', { zx: X, zy: Y, name: 'Cabane', desc: '', rights: [], ...(secret === undefined ? {} : { secret }) });
	await old(true); ok((await level()).secret === 2, 'ancienne case cochée : invisible partout');
	await a.call('rent_secret', { zones: [[X, Y]], secret: 1 });
	await old(true); ok((await level()).secret === 1, 'ancienne case, zone déjà au niveau 1 : inchangée');
	await old(); ok((await level()).secret === 1, 'sans confidentialité : inchangée');
	await old(false); ok((await level()).secret === 0, 'ancienne case décochée : publique');
} finally {
	await db.query('DELETE FROM rentals WHERE player_id = ANY($1)', [all]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'tout est bon');
process.exit(fails ? 1 : 0);
