// Essai de plusieurs chefs dans un groupe (server/controllers/groupes.mjs) : nommer un autre chef, qu'on ne peut plus exclure ni
// rétrograder ; quitter sa place ou la céder, jamais de groupe sans chef (même deux départs au même instant) ; dissolution avec l'accord
// de tous les chefs en place ; liste des groupes sans doublon ; compte d'un chef supprimé par un administrateur.
// Serveur local (KUBE_DEV_LOGIN=1), base de TEST, jeu hors maintenance.
// usage (Docker) : docker compose exec app node tools/test/groupes_chefs_test.mjs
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
const [a, b, c, adm, adj, mem, site] = await Promise.all(['ca', 'cb', 'cc', 'adm', 'adj', 'mem', 'site'].map(n => new Client(n).login()));
const role = async (g, p) => { const r = await one('SELECT rank, admin FROM groupe_membres WHERE groupe_id = $1 AND player_id = $2', [g, p.id]); return r ? `${r.rank}${r.admin ? 'a' : ''}` : '-'; };
const alive = async g => !!(await one('SELECT 1 FROM groupes WHERE id = $1', [g]));
const chefs = async g => Number((await one('SELECT COUNT(*) AS n FROM groupe_membres WHERE groupe_id = $1 AND rank = 2', [g])).n);
const accords = async g => Number((await one('SELECT COUNT(*) AS n FROM groupe_membres WHERE groupe_id = $1 AND dissout = 1', [g])).n);
const bell = async (p, kind) => Number((await one('SELECT COUNT(*) AS n FROM notifs WHERE player_id = $1 AND kind = $2', [p.id, kind])).n);
let k = 0;
// groupe neuf dont by est le seul chef, avec les membres donnés
async function group(by, ...members) {
	const tag = run + 'ABCDEFGHIJKLMNOP'[k++], r = await by.call('group_create', { name: `Chefs ${k} ${run}`, tag });
	if (r.error) throw new Error('group_create : ' + r.error);
	await db.query('UPDATE groupes SET entry = 2, extra = 6 WHERE id = $1', [r.id]);
	for (const p of members) { const j = await p.call('group_join', { g: r.id }); if (j.error) throw new Error('group_join : ' + j.error); }
	return { id: r.id, tag };
}
const cfg = (await (async () => { await db.query('UPDATE players SET is_admin = 1 WHERE id = $1', [site.id]); return site.call('admin_game'); })()).cfg;
try {
	ok(cfg.grp_per_player === 4, 'réglage par défaut : 4 groupes par joueur', cfg.grp_per_player);
	const { id: G, tag } = await group(a, b, c, adm, adj, mem);
	const chef = (by, p) => by.call('group_chef', { g: G, pid: p.id }), vote = (by, v, confirm = tag) => by.call('group_dissolve_vote', { g: G, v, confirm });
	await a.call('group_member', { g: G, pid: adm.id, rank: 1, admin: 1 }); await a.call('group_member', { g: G, pid: adj.id, rank: 1 });

	// un seul chef
	ok((await a.call('group_chef_quit', { g: G })).error && (await vote(a, 1)).error && await chefs(G) === 1 && await alive(G), 'seul chef : ne quitte pas sa place, pas de vote');
	for (const [p, n] of [[adm, 'admin'], [adj, 'adjoint'], [mem, 'membre'], [site, 'administrateur du site']]) ok((await chef(p, p === mem ? adj : mem)).error && await chefs(G) === 1, `un ${n} ne nomme pas de chef`);

	// nommer
	ok((await chef(a, b)).ok && await role(G, b) === '2' && await bell(b, 'gchef') === 1, 'un chef en nomme un autre, prévenu');
	ok((await chef(a, b)).error && (await chef(a, a)).error, 'pas deux fois');
	ok((await a.call('group_member', { g: G, pid: b.id, kick: 1 })).error && (await a.call('group_member', { g: G, pid: b.id, rank: 0 })).error && (await a.call('group_member', { g: G, pid: b.id, title: 'x' })).error
		&& (await adm.call('group_member', { g: G, pid: b.id, kick: 1 })).error && await role(G, b) === '2', 'un chef n\'en exclut, n\'en rétrograde ni n\'en renomme un autre');
	const l = await a.call('groups', { f: tag });
	ok(l.groups.length === 1 && l.total === 1 && l.groups[0].chef.split(', ').sort().join() === [a.pseudo, b.pseudo].sort().join(), 'liste : une seule ligne, les deux chefs', l.groups);
	const all = (await a.call('groups')).groups.map(g => g.id);
	ok(new Set(all).size === all.length, 'liste entière : sans doublon');

	// place de chef
	ok((await a.call('group_pass', { g: G, pid: b.id })).error && await role(G, a) === '2', 'céder sa place à un autre chef : non');
	ok((await a.call('group_pass', { g: G, pid: c.id })).ok && await role(G, a) === '1' && await role(G, c) === '2' && await role(G, b) === '2', 'céder sa place : adjoint, l\'autre chef reste');
	ok((await b.call('group_chef_quit', { g: G })).ok && await role(G, b) === '1' && await chefs(G) === 1, 'quitter sa place');
	const j = (await a.call('group_journal', { g: G })).list;
	ok(j.filter(x => x.kind === 'chefend').length === 2 && j.some(x => x.kind === 'chef' && x.targetId === c.id), 'journal', j.map(x => x.kind));
	await chef(c, a); await chef(c, b);

	// dissolution : a, b, c chefs
	ok((await a.call('group_dissolve', { g: G, confirm: tag })).error && await alive(G), 'plusieurs chefs : pas de dissolution directe');
	for (const p of [adm, adj, mem, site]) ok((await vote(p, 1)).error && (await vote(p, -1)).error && await accords(G) === 0, `pas chef : pas de vote (${p.pseudo})`);
	ok((await vote(a, 1, 'NON')).error && await accords(G) === 0, 'sans le tag : refusé');
	ok((await vote(a, 1)).ok && await alive(G) && await bell(b, 'gdiss') === 1 && await bell(c, 'gdiss') === 1 && await bell(a, 'gdiss') === 0, 'demandée : les autres chefs prévenus');
	ok((await b.call('group', { t: tag })).diss.join() === String(a.id) && (await adm.call('group', { t: tag })).diss === undefined, 'la page montre qui a validé, aux chefs');
	ok((await b.call('notifs')).list.some(x => x.kind === 'gdiss' && x.group.tag === tag), 'notification lisible');
	ok((await vote(a, 1)).ok && await alive(G) && await accords(G) === 1, 'valider deux fois ne compte qu\'une fois');
	ok((await vote(a, 0)).ok && await accords(G) === 0 && await bell(b, 'gdiss') === 0, 'accord retiré : plus de demande');
	await vote(a, 1); await vote(b, 1);
	ok((await vote(c, -1)).ok && await accords(G) === 0 && await alive(G) && await bell(a, 'gdissno') === 1 && await bell(b, 'gdissno') === 1, 'un refus annule tout, prévenus');
	// nouveau chef pendant une demande
	await vote(a, 1); await vote(b, 1);
	await chef(a, mem);
	ok(await bell(mem, 'gdiss') === 1 && !(await vote(c, 1)).dissolved && await alive(G), 'nouveau chef : son accord manque encore');
	// départs : ne dissolvent rien
	ok((await mem.call('group_chef_quit', { g: G })).ok && await alive(G) && await accords(G) === 3 && await bell(mem, 'gdiss') === 0, 'le dernier manquant quitte sa place : rien n\'est dissous');
	ok((await c.call('group_pass', { g: G, pid: mem.id })).ok && await accords(G) === 2 && !(await vote(a, 1)).dissolved && await alive(G), 'place cédée : l\'accord ne suit pas');
	ok((await mem.call('group_leave', { g: G })).ok && await alive(G) && await chefs(G) === 2 && await accords(G) === 2, 'un chef quitte le groupe : les autres le gardent');
	ok((await b.call('group_leave', { g: G })).ok && await alive(G) && await chefs(G) === 1 && await accords(G) === 0, 'reste un seul chef : la demande disparaît');
	ok((await vote(a, 1)).error && await alive(G), 'et le vote aussi');
	await chef(a, c); await vote(a, 1);
	const done = await vote(c, 1);
	ok(done.dissolved && !(await alive(G)) && await bell(a, 'gdiss') + await bell(c, 'gdiss') + await bell(b, 'gchef') === 0, 'le dernier accord dissout le groupe', done);

	// au même instant
	for (let i = 0; i < 5; i++) {
		const g = (await group(a, b, mem)).id;
		await a.call('group_chef', { g, pid: b.id });
		const r = await Promise.all([a, b].map(p => p.call(i % 2 ? 'group_leave' : 'group_chef_quit', { g, n: 3 })));
		ok(r.filter(x => x.ok).length === 1 && await chefs(g) === 1 && await alive(g), `deux chefs partent au même instant (${i % 2 ? 'du groupe' : 'de leur place'}) : un seul passe`, r);
		await db.query('UPDATE players SET is_admin = 1 WHERE id = $1', [site.id]);
		await site.call('group_dissolve', { g, confirm: (await one('SELECT tag FROM groupes WHERE id = $1', [g])).tag });
	}
	const two = await group(a, b); await a.call('group_chef', { g: two.id, pid: b.id });
	const r2 = await Promise.all([a, b].map(p => p.call('group_leave', { g: two.id, n: 2 })));
	ok(r2.filter(x => x.ok).length === 1 && await alive(two.id) && await chefs(two.id) === 1, 'deux seuls membres partent : pas de dissolution par surprise', r2);
	const last = await role(two.id, a) === '2' ? a : b;
	ok((await last.call('group_leave', { g: two.id, n: 1 })).dissolved, 'le dernier membre, prévenu, dissout en partant');
	const both = await group(a, b); await a.call('group_chef', { g: both.id, pid: b.id });
	const r3 = await Promise.all([a, b].map(p => p.call('group_dissolve_vote', { g: both.id, v: 1, confirm: both.tag })));
	ok(r3.filter(x => x.dissolved).length === 1 && !(await alive(both.id)), 'deux accords au même instant : dissous une fois', r3);

	// administrateur du site : dissolution directe, et compte d'un chef supprimé
	const s = await group(a, b, adm); await a.call('group_chef', { g: s.id, pid: b.id }); await a.call('group_member', { g: s.id, pid: adm.id, rank: 1, admin: 1 });
	await a.call('group_dissolve_vote', { g: s.id, v: 1, confirm: s.tag });
	const del = await site.call('admin_act', { id: b.id, do: 'delete' });
	ok(!del.error && !(await one('SELECT 1 FROM players WHERE id = $1', [b.id])) && await alive(s.id) && await chefs(s.id) === 1 && await role(s.id, a) === '2' && await role(s.id, adm) === '1a' && await accords(s.id) === 0, 'compte d\'un chef supprimé : l\'autre reste seul chef, l\'admin reste admin', del);
	await a.call('group_chef', { g: s.id, pid: adm.id });
	ok((await site.call('group_dissolve', { g: s.id, confirm: s.tag })).ok && !(await alive(s.id)), 'administrateur du site : dissolution directe');
} finally {
	await db.query('UPDATE players SET is_admin = 0 WHERE id = $1', [site.id]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
