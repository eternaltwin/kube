// Essai des admins d'un groupe (server/controllers/groupes.mjs, groupe_membres.admin) : plusieurs admins avec les pouvoirs du chef, sans
// pouvoir exclure ni rétrograder un autre admin ou le chef, ni dissoudre ou passer la main ; succession du chef (départ, compte
// supprimé) à un admin d'abord. Serveur local (KUBE_DEV_LOGIN=1), base de TEST, jeu hors maintenance.
// usage (Docker) : docker compose exec app node tools/test/groupes_admins_test.mjs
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
const names = ['chef', 'adm1', 'adm2', 'adj', 'mem', 'site'], P = [];
for (const n of names) P.push(await new Client(n).login());
const [chef, a1, a2, adj, mem, site] = P;
const tag = run + 'G';
const G = (await chef.call('group_create', { name: 'Admins ' + run, tag })).id;
await db.query('UPDATE groupes SET entry = 2, extra = 4 WHERE id = $1', [G]);
for (const p of [a1, a2, adj, mem]) await p.call('group_join', { g: G });
const role = async p => { const r = await one('SELECT rank, admin FROM groupe_membres WHERE groupe_id = $1 AND player_id = $2', [G, p.id]); return r ? `${r.rank}${r.admin ? 'a' : ''}` : '-'; };
const member = (by, p, o) => by.call('group_member', { g: G, pid: p.id, ...o });
const settings = { g: G, name: 'Admins ' + run, tag, desc: '', color: '#0d5e93', theme: 'ciel', photo: 0, logo: 0, entry: 2, pages: 1 };
try {
	await member(chef, a1, { rank: 1, admin: 1 }); await member(chef, adj, { rank: 1 });
	ok(await role(a1) === '1a' && await role(adj) === '1', 'le chef nomme un admin et un adjoint');
	ok((await member(adj, mem, { rank: 1, admin: 1 })).error && await role(mem) === '0', 'un adjoint ne nomme pas d\'admin');
	ok((await member(a1, a2, { rank: 1, admin: 1 })).ok && await role(a2) === '1a', 'un admin en nomme un autre');
	const r = await a1.call('group', { t: tag });
	ok(r.power === 2 && r.rank === 1 && r.admin && r.members[0].id === chef.id && r.members[1].admin && r.members[2].admin && !r.members[3].admin, 'page : pouvoir du chef, admins après le chef', r.members.map(m => m.pseudo));

	// pleins pouvoirs
	ok((await a1.call('group_set', settings)).ok, 'admin : réglages');
	ok((await adj.call('group_set', settings)).error, 'adjoint : pas les réglages');
	ok((await a1.call('group_slot', { g: G })).ok, 'admin : achète une place');
	ok((await a1.call('group_home', { g: G, body: 'Bienvenue' })).ok, 'admin : présentation');
	ok(/JPEG/.test((await a1.call('group_image', { g: G, kind: 'logos', img: '' })).error || '') && /admins/.test((await adj.call('group_image', { g: G, kind: 'logos', img: '' })).error || ''), 'admin : images (droit vérifié avant l\'image)');
	const s = (await mem.call('group_topic_new', { g: G, title: 'Sujet', text: 'Texte' })).id;
	ok((await a1.call('group_topic_pin', { g: G, s, on: 1 })).ok && (await a1.call('group_topic_lock', { g: G, s, on: 1 })).ok, 'admin : forum');
	ok((await member(a1, adj, { rank: 0 })).ok && await role(adj) === '0' && (await member(a1, adj, { rank: 1 })).ok, 'admin : retire et nomme un adjoint');

	// entre admins, et envers le chef
	ok((await member(a1, a2, { kick: 1 })).error && await role(a2) === '1a', 'un admin n\'en exclut pas un autre');
	ok((await member(a1, a2, { rank: 0 })).error && (await member(a1, a2, { rank: 1 })).error && await role(a2) === '1a', 'ni ne le rétrograde');
	ok((await member(a1, a2, { title: 'x' })).error, 'ni ne change son titre');
	ok((await member(a1, chef, { kick: 1 })).error && (await member(a1, chef, { rank: 0 })).error && await role(chef) === '2', 'ni le chef');
	ok((await member(adj, a1, { kick: 1 })).error && await role(a1) === '1a', 'un adjoint n\'exclut pas un admin');
	ok((await a1.call('group_pass', { g: G, pid: a2.id })).error && await role(a2) === '1a', 'passer la main : le chef seul');
	ok((await a1.call('group_dissolve', { g: G, confirm: tag })).error && await one('SELECT 1 FROM groupes WHERE id = $1', [G]), 'dissoudre : le chef seul');
	await db.query('UPDATE players SET is_admin = 1 WHERE id = $1', [site.id]);
	ok((await member(site, a2, { rank: 1 })).ok && await role(a2) === '1', 'administrateur du site : retire un admin');
	await member(chef, a2, { rank: 1, admin: 1 });
	ok((await member(chef, a2, { rank: 0 })).ok && await role(a2) === '0', 'le chef retire un admin');
	await member(chef, a2, { rank: 1, admin: 1 });
	ok((await member(a2, a2, { rank: 1 })).ok && await role(a2) === '1', 'un admin se démet lui-même');
	ok((await member(a1, adj, { kick: 1 })).ok && await role(adj) === '-', 'un admin exclut un adjoint');

	// succession : a2 est adjoint (entré avant mem), a1 admin
	ok((await chef.call('group_leave', { g: G })).ok && await role(chef) === '-' && await role(a1) === '2', 'le chef part : l\'admin devient chef');
	ok((await a1.call('group_leave', { g: G })).error && await role(a1) === '2', 'sans admin : le chef passe d\'abord la main');
	await member(a1, mem, { rank: 1, admin: 1 });
	const { groupsForget } = await import('../../server/game/groupes.mjs'), { Db, pool } = await import('../../server/core/db.mjs'), sdb = new Db();
	await groupsForget({ db: sdb }, a1.id);
	await sdb.release(); await pool.end();
	ok(await role(mem) === '2' && await role(a2) === '1', 'compte du chef supprimé : l\'admin passe avant l\'adjoint, même entré plus tard');
	ok((await mem.call('group_pass', { g: G, pid: a2.id })).ok && await role(a2) === '2' && await role(mem) === '1', 'passer la main : l\'ancien chef devient adjoint');
	ok((await db.query('SELECT 1 FROM groupe_membres WHERE groupe_id = $1 AND rank = 2', [G])).rowCount === 1, 'un seul chef');
} finally {
	await db.query('UPDATE players SET is_admin = 0 WHERE id = $1', [site.id]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
