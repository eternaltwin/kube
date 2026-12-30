// Délouer une zone (rent_end) : le locataire seulement, sans remboursement, location effacée avec ses droits et sa notification ; voisins
// d'un exil toujours cachés ; zone de nouveau libre. « Jours de location » gardés, mais un même jour d'une même zone n'est compté qu'une fois
// (historique, server/game/rentlog.mjs : minuit, changement d'heure, gérant, exil, admin, anciennes locations). Serveur et base de TEST.
// usage : KUBE_DB_URL=... node tools/test/delouer_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
const BASE = process.argv[2] || 'http://localhost:8080/kube/';
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const tag = Math.random().toString(36).slice(2, 8), X = 4000 + Math.floor(Math.random() * 900) * 10, Y = -7100;
const all = [];
async function account(name) {
	const pseudo = `${name}_${tag}`, r = await fetch(`${BASE}dev/login?pseudo=${pseudo}`, { redirect: 'manual' });
	const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
	const id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
	all.push(id);
	return { pseudo, id, call: async (action, body = {}) => (await fetch(`${BASE}api/${action}`, { method: 'POST',
		headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) })).json() };
}
const zone = (p, zx, zy, { exile = 0, rights = [], days = 1 } = {}) => db.query(`INSERT INTO rentals (zx, zy, player_id, until, name, secret, exile, rights)
	VALUES ($1, $2, $3, CURRENT_TIMESTAMP + $4 * INTERVAL '1 day', 'Essai', 0, $5, $6)`, [zx, zy, p.id, days, exile, JSON.stringify(rights)]);
const row = async (zx, zy) => (await db.query('SELECT * FROM rentals WHERE zx = $1 AND zy = $2', [zx, zy])).rows[0];
const player = async p => (await db.query('SELECT tokens, st_rent FROM players WHERE id = $1', [p.id])).rows[0];
const place = (p, zx, zy) => db.query('UPDATE players SET px = $1, py = $2, pz = 5, tokens = 1000 WHERE id = $3', [zx * 32 + 16, zy * 32 + 16, p.id]);
try {
	const a = await account('loc'), b = await account('gerant'), c = await account('autre');
	await zone(c, X + 1, Y);   // voisine : rend [X][Y] louable
	await place(a, X, Y); await place(c, X, Y);

	// jours comptés, sans remboursement
	let r = await a.call('rent', { zx: X, zy: Y, offer: 'week' });
	ok(r.ok && (await player(a)).st_rent === 7, 'louée une semaine : 7 jours comptés', r);
	ok((await row(X, Y)).secret === 1, 'nouvelle location : invisible sur le profil');
	await a.call('rent_secret', { zones: [[X, Y]], secret: 2 });
	r = await a.call('rent', { zx: X, zy: Y, offer: 'week' });
	ok(r.ok && r.days === 7 && (await player(a)).st_rent === 14, 'prolongée : 14 jours', r);
	ok((await row(X, Y)).secret === 2, 'et toujours invisible partout');
	await a.call('rent_update', { zx: X, zy: Y, name: 'Chez moi', desc: 'x', rights: [{ name: b.pseudo, put: true, take: true, sleep: true, manage: true }] });
	await db.query("UPDATE rentals SET until = CURRENT_TIMESTAMP + INTERVAL '1 day' WHERE zx = $1 AND zy = $2", [X, Y]);   // 13 jours passés
	const n = await a.call('notifs');
	ok(n.list?.some(i => i.kind === 'rent' && i.zx === X), 'notification « expire bientôt »', n);
	r = await b.call('rent_end', { zx: X, zy: Y });
	ok(r.error && await row(X, Y), 'gérant : refusé', r);
	r = await c.call('rent_end', { zx: X, zy: Y });
	ok(r.error && await row(X, Y), 'autre joueur : refusé', r);
	const before = await player(a);
	const two = await Promise.all([a.call('rent_end', { zx: X, zy: Y }), a.call('rent_end', { zx: X, zy: Y })]);
	r = two.find(x => x.ok);
	ok(r && two.filter(x => x.ok).length === 1, 'deux demandes en même temps : une seule compte', two);
	ok(!await row(X, Y) && !r.rentals.some(z => z.zx === X && z.zy === Y), 'location effacée, et partie de la réponse');
	const after = await player(a);
	ok(after.tokens === before.tokens, 'aucun remboursement', [before, after]);
	ok(after.st_rent === 14, 'jours de location gardés', after);
	ok(!(await a.call('notifs')).list.some(i => i.kind === 'rent' && i.zx === X), 'notification effacée');
	ok(!(await b.call('me')).rentals.some(z => z.zx === X && z.zy === Y), 'le gérant ne l\'a plus');
	r = await b.call('rent_update', { zx: X, zy: Y, name: 'z', rights: [] });
	ok(r.error, 'le gérant ne peut plus la modifier', r);

	// louer et délouer en boucle ne rapporte aucun jour
	for (let i = 0; i < 2; i++) { await a.call('rent', { zx: X, zy: Y, offer: 'week' }); await a.call('rent_end', { zx: X, zy: Y }); }
	ok((await player(a)).st_rent === 14, 'louer / délouer en boucle : aucun jour gagné', await player(a));
	ok((await player(a)).tokens < after.tokens, 'et chaque location est payée');

	// libre pour un autre, remise à neuf
	r = await c.call('rent', { zx: X, zy: Y, offer: 'week' });
	const z = await row(X, Y);
	ok(r.ok && z.player_id === c.id && z.name === '' && !z.rights && z.secret === 1 && r.days === 7, 'relouée par un autre : sans l\'ancien nom, les anciens droits ni la confidentialité', [r, z]);
	r = await a.call('rent_end', { zx: X, zy: Y });
	ok(r.error && await row(X, Y), 'l\'ancien locataire ne peut plus la délouer', r);

	// voisines : gardées, mais ne rendent plus louable ce qu'elles ne touchent pas
	await c.call('rent_end', { zx: X, zy: Y });
	await c.call('rent_end', { zx: X + 1, zy: Y });
	r = await a.call('rent', { zx: X, zy: Y, offer: 'week' });
	ok(r.error, 'plus rien de loué à côté : zone plus louable', r);

	// location finie
	await zone(a, X, Y + 1, { days: -1 });
	r = await a.call('rent_end', { zx: X, zy: Y + 1 });
	ok(r.error, 'location finie : rien à délouer', r);

	// exil de a, voisins b et c de part et d'autre : ils restent cachés l'un et l'autre
	await zone(b, X - 1, Y + 5); await zone(a, X, Y + 5, { exile: 1 }); await zone(c, X + 1, Y + 5); await zone(c, X + 2, Y + 5);
	const d = await account('temoin'), sees = async () => (await d.call('me')).rentals.filter(q => q.zy === Y + 5).length;
	ok(await sees() === 0, 'groupe d\'exil : caché');
	r = await a.call('rent_end', { zx: X, zy: Y + 5 });
	ok(r.ok && await sees() === 0, 'exil déloué : ses voisins restent cachés', [r, await sees()]);
	const ex = (await db.query('SELECT zx, exile FROM rentals WHERE zy = $1 ORDER BY zx', [Y + 5])).rows;
	ok(ex.length === 3 && ex[0].exile === 1 && ex[1].exile + ex[2].exile === 1, 'un exil par morceau', ex);

	// ---------------------------------------------------------------- jours de location : un joueur et une zone neufs à chaque cas
	await zone(c, X + 1, Y + 20, { days: 300 });   // voisine : rend [X][Y + 20] louable
	const Z = { zx: X, zy: Y + 20 }, days = async p => (await player(p)).st_rent;
	const fresh = async name => {
		await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2', [Z.zx, Z.zy]);
		const p = await account(name);
		await place(p, Z.zx, Z.zy);
		await db.query('UPDATE players SET tokens = 100000, is_admin = 0 WHERE id = $1', [p.id]);
		return p;
	};
	const rent = async (p, offer) => { const q = await p.call('rent', { ...Z, offer }); if (!q.ok) ok(false, 'location ' + offer, q); return q; };
	const end = async p => { const q = await p.call('rent_end', Z); if (!q.ok) ok(false, 'délouer', q); };
	// n jours plus tard : tout ce qui est daté dans la zone recule d'autant
	const later = async n => {
		await db.query('UPDATE rent_history SET start_day = start_day - $1, end_day = end_day - $1 WHERE zx = $2 AND zy = $3', [n, Z.zx, Z.zy]);
		await db.query("UPDATE rentals SET end_day = end_day - $1, until = until - $1 * INTERVAL '1 day' WHERE zx = $2 AND zy = $3", [n, Z.zx, Z.zy]);
	};
	const month = d => { const q = new Date(); q.setUTCMonth(q.getUTCMonth() + d); return Math.round((q - Date.now()) / 86400000); };
	// nouveaux joueurs : 14 jours d'avance au plus ; les cas plus longs passent par un compte admin (sans limite)
	const long = p => db.query('UPDATE players SET is_admin = 1 WHERE id = $1', [p.id]);

	let p = await fresh('ex1');
	await rent(p, 'week'); await end(p); r = await rent(p, 'week');
	ok(r.days === 0 && await days(p) === 7, 'exemple 1 : 7 jours, déloue, reloue 7 jours : +0', [r.days, await days(p)]);
	p = await fresh('ex2');
	await rent(p, 'week'); await end(p); await later(4); r = await rent(p, 'week');
	ok(r.days === 4 && await days(p) === 11, 'exemple 2 : reloue 7 jours, 4 jours plus tard : +4', [r.days, await days(p)]);
	p = await fresh('ex3'); await long(p);
	await rent(p, 'week'); await end(p); r = await rent(p, 'month');
	ok(r.days === month(1) - 7 && await days(p) === month(1), `exemple 3 : reloue un mois (${month(1)} jours) : +${month(1) - 7}`, [r.days, await days(p)]);
	await end(p); r = await rent(p, 'week');
	ok(r.days === 0, 'puis 7 jours, déjà dans le mois : +0', r.days);
	for (let i = 0; i < 4; i++) { await end(p); await rent(p, 'week'); await rent(p, 'week'); }
	ok(await days(p) === month(1), 'boucle louer, prolonger, délouer : rien de plus', await days(p));
	const h = (await db.query('SELECT * FROM rent_history WHERE player_id = $1 ORDER BY id', [p.id])).rows;
	ok(h.length === 11 && h[0].ended_at && !h.at(-1).ended_at && h[0].end_day - h[0].start_day === 7, 'historique : une ligne par location, fin réelle notée', h.length);
	p = await fresh('fini');
	await rent(p, 'week'); await later(8); r = await rent(p, 'week');
	ok(r.days === 7 && await days(p) === 14, 'relouée après la fin normale : +7', r.days);

	// gérant
	p = await fresh('proprio');
	let g = await account('gere'); await place(g, Z.zx, Z.zy);
	await rent(p, 'week');
	await p.call('rent_update', { ...Z, name: '', rights: [{ name: g.pseudo, manage: true }] });
	r = await rent(g, 'week');
	ok(r.days === 7 && await days(g) === 7 && await days(p) === 7, 'gérant qui prolonge : +7 pour lui, rien pour le locataire', [r.days, await days(p)]);
	await end(p); r = await rent(g, 'week');
	ok(r.days === 7, 'il loue lui-même les 7 premiers jours, pas encore comptés pour lui : +7', r.days);
	r = await rent(g, 'week');
	ok(r.days === 0 && await days(g) === 14, 'puis prolonge sur les jours déjà comptés : +0', [r.days, await days(g)]);

	// anciennes locations (sans historique : end_day NULL)
	p = await fresh('ancien'); await zone(p, Z.zx, Z.zy, { days: 5 });
	await end(p); r = await rent(p, 'week');
	ok(r.days === 2, 'ancienne location de 5 jours délouée, relouée 7 jours : +2', r.days);
	p = await fresh('ancien2'); await zone(p, Z.zx, Z.zy, { days: 5 });
	r = await rent(p, 'week');
	ok(r.days === 7, 'ancienne location prolongée : +7', r.days);
	await end(p); await rent(p, 'week'); r = await rent(p, 'week');
	ok(r.days === 2, 'puis délouée et relouée 14 jours : +2', r.days);
	p = await fresh('exil'); await zone(p, Z.zx, Z.zy, { days: 100, exile: 1 });
	await end(p); r = await rent(p, 'week');
	ok(r.days === 7, 'ancien exil déloué : aucun jour perdu, +7', r.days);

	// admin : donner, terminer, offrir des jours
	const adm = await account('admin'); await long(adm);
	p = await fresh('donne'); g = await account('recoit'); await place(g, Z.zx, Z.zy);
	await zone(p, Z.zx, Z.zy, { days: 7 });
	const set = async body => { const q = await adm.call('admin_rental_set', { ...Z, ...body }); if (!q.ok) ok(false, 'admin', q); };
	await set({ do: 'give', pseudo: g.pseudo });
	await end(g); r = await rent(g, 'week');
	ok(r.days === 7, 'zone reçue d\'un admin, délouée, relouée : +7 (jamais comptés pour lui)', r.days);
	await end(g); r = await rent(p, 'week');
	ok(r.days === 0, 'l\'ancien locataire la reloue : +0', r.days);
	await set({ do: 'extend', days: 10 });
	ok(await days(p) === 0, 'jours offerts : pas comptés');
	await set({ do: 'end' }); await rent(p, 'week');
	ok(await days(p) === 0, 'terminée par un admin puis relouée : +0', await days(p));
	await rent(p, 'week');
	ok(await days(p) === 7, 'les jours offerts, payés ensuite, comptent', await days(p));
	r = await adm.call('admin_act', { id: p.id, do: 'delete' });
	ok(r.ok && !(await db.query('SELECT 1 FROM rent_history WHERE player_id = $1', [p.id])).rows.length, 'compte supprimé : historique vidé', r);

	// vrai exil (admin : ni Téléports ni distance vérifiés), sur une zone louée une semaine
	p = await fresh('exile'); await long(p);
	await rent(p, 'week');
	const play = (await p.call('play', {})).play;
	r = await p.call('exile', { x: Z.zx * 32 + 10, y: Z.zy * 32 + 10, z: 20, play });
	ok(r.ok && await days(p) === 7 && (await row(Z.zx, Z.zy)).exile === 1, 'exil sur sa zone louée : aucun jour compté', r.error);
	r = await rent(p, 'week');
	ok(r.days === 7, 'exil prolongé d\'une semaine : +7', r.days);
	await end(p); r = await rent(p, 'month');
	ok(r.days === month(1) - 7, 'exil déloué, reloué un mois : seuls les 7 premiers jours étaient comptés', r.days);

	// horloge réglée à la main : minuit et changements d'heure (heure de Paris), avec le vrai code et la base
	const { Db } = await import('../../server/core/db.mjs'), log = await import('../../server/game/rentlog.mjs'), now0 = Date.now;
	const ctx = { db: new Db() };
	let who = 0, cases = 0;
	const at0 = async (iso, cur, n, free) => {   // location ou prolongation de n jours à cet instant : comme rent()
		Date.now = () => Date.parse(iso);
		try {
			const q = await log.rentSpan(ctx, who, Z.zx, Z.zy, cur, n, free);
			const from = cur ? Date.parse(cur.until.replace(' ', 'T') + 'Z') : Date.parse(iso);
			return { ...q, cur: { ...Z, player_id: who, exile: 0, end_day: q.end, until: new Date(from + n * 86400000).toISOString().slice(0, 19).replace('T', ' ') } };
		} finally { Date.now = now0; }
	};
	const case0 = async f => { who = (await account('heure' + ++cases)).id; await f(); };
	await case0(async () => {
		await at0('2027-01-10T22:59:00Z', null, 7);   // 23 h 59
		ok((await at0('2027-01-10T22:59:59Z', null, 7)).days === 0, 'une minute avant minuit : +0');
		ok((await at0('2027-01-10T23:00:00Z', null, 7)).days === 1, 'à minuit pile : le jour est écoulé, +1');
	});
	await case0(async () => {
		await at0('2027-01-10T12:00:00Z', null, 7);
		{ const q = await at0('2027-01-10T12:00:00Z', null, 30); ok(q.days === 23, 'exemple 3 exact : 7 jours, puis 30 jours : +23', q); }
	});
	await case0(async () => {
		const q = await at0('2027-10-29T22:30:00Z', null, 7);   // samedi 30 octobre 0 h 30 ; l'heure recule le 31 : fin à 23 h 30, la veille du 7e jour
		ok(q.days === 7, 'passage à l\'heure d\'hiver : 7 jours', q);
		const e = await at0('2027-11-05T12:00:00Z', q.cur, 7);
		ok(e.days === 7 && e.end - q.end === 7, 'prolongée ensuite : 7 jours', e);
	});
	await case0(async () => {
		const q = await at0('2027-03-27T22:30:00Z', null, 7);   // 27 mars 23 h 30 ; l'heure avance le 28 : fin à 0 h 30, le lendemain du 7e jour
		ok(q.days === 7, 'passage à l\'heure d\'été : 7 jours', q);
		ok((await at0('2027-03-28T21:59:00Z', null, 7)).days === 1, 'le lendemain, 23 h 59 : +1');
	});
	await case0(async () => {
		const q = await at0('2027-01-31T12:00:00Z', null, 100, true);
		ok(q.days === 0, 'exil : aucun jour compté');
		const e = await at0('2027-02-01T12:00:00Z', q.cur, 7);
		ok(e.days === 7, 'exil prolongé : +7', e);
		{ const q = await at0('2027-02-01T12:00:00Z', null, 30); ok(q.days === 30, 'exil déloué, reloué 30 jours : +30, rien de perdu', q); }
	});
	await ctx.db.release();
} finally {
	await db.query('DELETE FROM rentals WHERE player_id = ANY($1)', [all]);
	await db.query('DELETE FROM rent_history WHERE player_id = ANY($1)', [all]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'tout est bon');
process.exit(fails ? 1 : 0);
