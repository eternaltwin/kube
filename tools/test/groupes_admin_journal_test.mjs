// Essai du journal d'un groupe pour toute son administration (server/game/groupe-journal.mjs, groupLog) : création, réglages, images,
// places, présentation, pages, invitations, demandes, rangs, titres, dissolution, modération du forum ; rien si rien ne change.
// Serveur local (KUBE_DEV_LOGIN=1), base de TEST. usage (Docker) : docker compose exec app node tools/test/groupes_admin_journal_test.mjs
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const run = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
const one = async (sql, args) => (await db.query(sql, args)).rows[0];

class Client {
	constructor(name) { this.pseudo = `${name}_${run}`; this.jar = new Map(); }
	take(r) { for (const c of r.headers.getSetCookie()) { const kv = c.split(';')[0], i = kv.indexOf('='); this.jar.set(kv.slice(0, i), kv.slice(i + 1)); } }
	get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
	async login() {
		this.take(await fetch(SITE + 'dev/login?pseudo=' + this.pseudo, { redirect: 'manual' }));
		this.id = (await one('SELECT id FROM players WHERE pseudo = $1', [this.pseudo])).id;
		await db.query("UPDATE players SET tokens = 5000, created_at = created_at - INTERVAL '30 days' WHERE id = $1", [this.id]);
		return this;
	}
	async call(action, body = {}) {
		const r = await fetch(SITE + 'api/' + action, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: this.cookie }, body: JSON.stringify(body) });
		this.take(r);
		const j = await r.json();
		if (r.status >= 500) throw new Error(`${action} : ${r.status} ${JSON.stringify(j)}`);
		return j;
	}
}
const [chef, a, b, c] = await Promise.all(['chef', 'aa', 'bb', 'cc'].map(n => new Client(n).login()));
const tag = run + 'A', tag2 = run + 'B', name = 'Admin ' + run, G = (await chef.call('group_create', { name, tag })).id;
await db.query('UPDATE groupes SET extra = 5 WHERE id = $1', [G]);
let seen = 0;
// lignes ajoutées depuis la dernière fois, de la plus ancienne à la plus récente (telles que les voit le chef)
const fresh = async () => {
	const n = Number((await one('SELECT COUNT(*) n FROM groupe_journal WHERE groupe_id = $1', [G])).n), out = [];
	for (let p = 1; out.length < n - seen; p++) out.push(...(await chef.call('group_journal', { g: G, page: p })).list);
	const l = out.slice(0, n - seen).reverse(); seen = n; return l;
};
const good = async (p, action, o) => { const r = await p.call(action, { g: G, ...o }); if (r.error) throw new Error(`${action} : ${r.error}`); return r; };
const kinds = l => l.map(x => x.kind).join();
const base = { name, tag, desc: '', color: '#0d5e93', theme: 'lavande', photo: 0, logo: 0, entry: 0, pages: 1 };
try {
	let l = await fresh();
	ok(kinds(l) === 'create' && l[0].text === name && l[0].actorId === chef.id, 'création', l);
	await good(chef, 'group_set', base);
	l = await fresh();
	ok(!l.length, 'réglages enregistrés sans changement : rien', l);
	await good(chef, 'group_set', { ...base, name: name + ' bis', tag: tag2, desc: 'Coucou', color: '#1f7f86', theme: 'ciel', entry: 1, pages: 0 });
	l = await fresh();
	ok(kinds(l) === 'name,tag,desc,color,theme,entry,pages', 'une ligne par réglage changé', kinds(l));
	ok(l[0].was === name && l[0].text === name + ' bis' && l[1].was === tag && l[1].text === tag2 && l[5].was === '0' && l[5].text === '1', 'ancien et nouveau : nom, tag, entrée', l);
	const photo = (await one("INSERT INTO photos (player_id, w, h, zx, zy, title) VALUES ($1, 10, 10, 5, 5, 't') RETURNING id", [chef.id])).id, now = { ...base, name: name + ' bis', tag: tag2, desc: 'Coucou', color: '#1f7f86', theme: 'ciel', pages: 0 };
	await good(chef, 'group_set', { ...now, entry: 1, photo, logo: photo }); await good(chef, 'group_set', { ...now, entry: 0, photo });
	l = await fresh();
	ok(kinds(l) === 'banner,logo,entry,logo' && l[0].text === '1' && !l[3].text, 'images choisies, puis retirée', l);
	await good(chef, 'group_slot'); await good(chef, 'group_home', { body: 'Bienvenue' }); await good(chef, 'group_home', { body: 'Bienvenue' });
	l = await fresh();
	ok(kinds(l) === 'slot,home' && +l[0].text > 5, 'place achetée, présentation (une seule fois)', l);
	const p = (await good(chef, 'group_page_save', { title: 'Page', body: 'x' })).p;
	await good(chef, 'group_page_save', { p, title: 'Page 2', body: 'x' });
	l = await fresh();
	ok(kinds(l) === 'page,pageedit' && l[1].was === 'Page' && l[1].ref === p, 'page écrite puis renommée', l);
	await good(chef, 'group_page_delete', { p });
	const all = (await chef.call('group_journal', { g: G })).list;
	ok(kinds(await fresh()) === 'pagedel' && all.find(x => x.kind === 'page')?.ref === undefined, 'page effacée : notée, l\'histoire reste, sans lien', all.slice(0, 3));

	await good(chef, 'group_invite', { pseudo: a.pseudo }); await good(chef, 'group_decide', { pid: a.id }); await good(chef, 'group_invite', { pseudo: a.pseudo }); await good(a, 'group_join');
	await good(b, 'group_join'); await good(chef, 'group_decide', { pid: b.id }); await good(b, 'group_join'); await good(chef, 'group_decide', { pid: b.id, yes: 1 });
	l = await fresh();
	ok(kinds(l) === 'invite,uninvite,invite,join,askno,join' && l[0].targetId === a.id && !l[3].targetId && l[5].actorId === b.id && l[5].targetId === chef.id, 'invitation, annulation, demande refusée puis acceptée (par qui)', l);
	await good(chef, 'group_member', { pid: a.id, rank: 1 }); await good(chef, 'group_member', { pid: a.id, rank: 1 }); await good(chef, 'group_member', { pid: a.id, rank: 1, admin: 1 });
	await good(a, 'group_member', { pid: b.id, title: 'Jardinier' }); await good(a, 'group_member', { pid: b.id, title: 'Jardinier' });
	l = await fresh();
	ok(kinds(l) === 'rank,rank,title' && l[0].was === 'membre' && l[0].text === 'adjoint' && l[1].text === 'admin' && l[2].text === 'Jardinier' && l[2].actorId === a.id, 'rangs et titre d\'un membre', l);

	const s = (await good(b, 'group_topic_new', { title: 'Sujet', text: 'un' })).id;
	await db.query("UPDATE groupe_messages SET created_at = created_at - INTERVAL '1 hour'");
	await good(b, 'group_post', { s, text: 'deux' });
	for (const [x, on] of [['pin', 1], ['pin', 1], ['pin', 0], ['lock', 1], ['lock', 0]]) await good(a, 'group_topic_' + x, { s, on });
	const second = (await one('SELECT MAX(id) id FROM groupe_messages WHERE sujet_id = $1', [s])).id, first = (await one('SELECT MIN(id) id FROM groupe_messages WHERE sujet_id = $1', [s])).id;
	await good(a, 'group_post_delete', { id: second }); await good(a, 'group_post_delete', { id: first });
	l = await fresh();
	const rows = (await db.query('SELECT kind, target_id t FROM groupe_journal WHERE groupe_id = $1 ORDER BY id', [G])).rows.slice(-6);
	ok(rows.map(r => r.kind).join() === 'pin,unpin,lock,unlock,postdel,topicdel' && rows[4].t === b.id && rows[5].t === b.id, 'forum : épinglé, verrouillé, message et sujet effacés', rows);
	seen = Number((await one('SELECT COUNT(*) n FROM groupe_journal WHERE groupe_id = $1', [G])).n);
	await good(chef, 'group_chef', { pid: b.id }); await good(b, 'group_dissolve_vote', { v: 1, confirm: tag2 }); await good(b, 'group_dissolve_vote', { v: 0 });
	await good(b, 'group_dissolve_vote', { v: 1, confirm: tag2 }); await good(chef, 'group_dissolve_vote', { v: -1 });
	l = await fresh();
	ok(kinds(l) === 'chef,diss,dissback,diss,dissno' && l[1].text === '1', 'nouveau chef, dissolution demandée, retirée, refusée', l);
	ok((await c.call('group_journal', { g: G })).error, 'toujours fermé aux autres');
} finally {
	await db.query('DELETE FROM photos WHERE player_id = $1', [chef.id]);
	const { Db, pool } = await import('../../server/core/db.mjs'), { groupDrop } = await import('../../server/game/groupes.mjs'), sdb = new Db();
	await groupDrop({ db: sdb }, G); await sdb.release(); await pool.end();
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
