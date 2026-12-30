// Essai de plusieurs groupes par joueur (server/controllers/groupes.mjs, réglage grp_per_player) : entrer dans plusieurs groupes, le
// maximum (demandes et invitations effacées, deux acceptations au même instant), groupe principal (choisi, caché, en
// quittant un groupe), chat de chaque groupe,
// droits de zone de tous ses groupes. Serveur local (KUBE_DEV_LOGIN=1), base de TEST, jeu hors maintenance.
// usage (Docker) : docker compose exec app node tools/test/groupes_plusieurs_test.mjs
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const run = Math.random().toString(36).slice(2, 5).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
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
	main() { return one('SELECT groupe_main AS g FROM players WHERE id = $1', [this.id]).then(r => r.g); }
	create(n, entry = 2) { return this.call('group_create', { name: `Groupe ${run}${n}`, tag: run + n }).then(async r => { if (r.id) await db.query('UPDATE groupes SET entry = $2 WHERE id = $1', [r.id, entry]); return r.id ?? r; }); }
}
const [adm, a, b, c, d, j, k] = await Promise.all(['adm', 'ca', 'cb', 'cc', 'cd', 'jo', 'ko'].map(n => new Client(n).login()));
await db.query('UPDATE players SET is_admin = 1 WHERE id = $1', [adm.id]);
const cfg0 = (await adm.call('admin_game')).cfg;
const setMax = n => adm.call('admin_game_set', { cfg: { ...cfg0, grp_per_player: n } });
try {
	ok((await setMax(3)).ok, 'réglage : 3 groupes par joueur');
	ok((await setMax(0)).error, 'réglage 0 refusé');
	const [A, B, C, D] = [await a.create('A'), await b.create('B'), await c.create('C', 0), await d.create('D', 0)];
	ok([A, B, C, D].every(Number.isInteger), 'quatre groupes créés', [A, B, C, D]);
	let r = await j.call('group_join', { g: A });
	ok(r.joined && await j.main() === A, 'premier groupe rejoint : son tag s\'affiche');
	r = await j.call('group_join', { g: B });
	ok(r.joined && await j.main() === A, 'deuxième groupe rejoint, le tag ne change pas', r);
	ok((await j.call('group_join', { g: B })).error, 'deux fois le même groupe : refusé');
	await j.call('group_join', { g: C }); await j.call('group_join', { g: D });
	await j.call('group_join', { g: C });
	ok((await db.query('SELECT 1 FROM groupe_demandes WHERE player_id = $1', [j.id])).rowCount === 2, 'deux demandes en attente dans d\'autres groupes');
	// deux chefs l'acceptent au même instant : une seule place reste
	const both = await Promise.all([c.call('group_decide', { g: C, pid: j.id, yes: 1 }), d.call('group_decide', { g: D, pid: j.id, yes: 1 })]);
	ok(both.filter(x => x.ok).length === 1, 'deux acceptations au même instant : une seule passe', both);
	ok((await db.query('SELECT 1 FROM groupe_membres WHERE player_id = $1', [j.id])).rowCount === 3, 'trois groupes, pas quatre');
	ok((await db.query('SELECT 1 FROM groupe_demandes WHERE player_id = $1', [j.id])).rowCount === 0, 'au maximum : l\'autre demande est effacée');
	ok((await j.call('group_create', { name: 'Trop ' + run, tag: run + 'Z' })).error, 'au maximum : pas de création');
	ok((await j.call('group', { t: run + (both[0].ok ? 'D' : 'C') })).full === 3, 'page d\'un autre groupe : maximum atteint');
	let me = await j.call('me');
	ok(me.groups.length === 3 && me.groups[0].id === A && me.group.id === A, 'me : ses groupes, celui du tag en premier', me.groups);
	ok((await j.call('groups')).mine.length === 3, 'page Groupes : trois cartes');
	ok((await j.call('groups_mine')).groups.length === 3, 'page Louer : trois groupes');
	ok((await a.call('player_page', { id: j.id })).groups?.length === 3, 'fiche publique : trois groupes');

	// chat : chaque groupe a son salon
	r = await j.call('chat_send', { ch: 'c', g: B, text: 'bonjour B' });
	ok(r.ok && r.grp === B, 'message dans le deuxième groupe', r);
	const hb = await b.call('chat_history'), ha = await a.call('chat_history'), hj = await j.call('chat_history');
	ok(hb.c.some(m => m.text === 'bonjour B') && !ha.c.some(m => m.text === 'bonjour B'), 'lu par le groupe B, pas par A');
	ok(hj.grp.id === A && hj.grps.length === 2 && hj.grps.find(g => g.id === B).m.length === 1, 'historique : un salon par groupe', hj.grps);
	ok((await k.call('chat_send', { ch: 'c', g: B, text: 'intrus' })).error, 'pas membre : refusé');

	// droits de zone : la ligne de son deuxième groupe compte
	const { myGroups, rentalRight } = await import('../../server/game/zones.mjs');
	const { Db, pool } = await import('../../server/core/db.mjs');
	const p = { id: j.id, pseudo: j.pseudo, etwin_id: null }, rent = { player_id: b.id, rights: JSON.stringify([{ name: '#' + B, put: true }]) }, sdb = new Db();
	await myGroups({ db: sdb }, p, [rent]);
	ok(rentalRight(rent, p, 'put') && !rentalRight(rent, p, 'take'), 'droits du deuxième groupe');
	await sdb.release(); await pool.end();

	// groupe principal : choisi parmi les siens, suivi par le chat et le nom au-dessus du personnage
	const tagOf = async () => [(await j.call('chat_history')).c.concat((await j.call('chat_history')).grps.flatMap(g => g.m)).find(m => m.pid === j.id).tag, (await a.call('looks', { ids: [j.id] })).tags[j.id]];
	r = await j.call('group_tag', { g: B });
	ok(r.ok && r.groupTag && r.groups[0].id === B && await j.main() === B, 'groupe principal choisi', r);
	ok((await tagOf()).every(t => t === run + 'B'), 'son tag au chat et au-dessus du personnage', await tagOf());
	ok((await j.call('me')).group.id === B, 'me : le principal en premier');
	ok((await k.call('group_tag', { g: B })).error && await k.main() === null, 'un groupe dont on n\'est pas membre : refusé');
	r = await j.call('group_tag', { show: 0 });
	ok(!r.groupTag && (await j.call('me')).groupTag === false && !(await tagOf()).some(Boolean), 'tag caché partout', await tagOf());
	ok((await j.call('group_tag', { show: 1 })).groups[0].id === A && await j.main() === A, 'de nouveau affiché : le premier rejoint');

	// quitter un groupe : le tag ne change que s'il venait de lui
	await j.call('group_leave', { g: B });
	ok(await j.main() === A, 'quitter un autre groupe : le tag reste');
	await a.call('group_member', { g: A, pid: j.id, kick: 1 });
	const left = (await j.call('me')).groups;
	ok(left.length === 1 && await j.main() === left[0].id, 'exclu du groupe du tag : celui qui reste prend la place', left);
	await j.call('group_tag', { show: 0 });
	await j.call('group_join', { g: A });
	ok(await j.main() === 0, 'tag caché : reste caché en entrant ailleurs');
	await j.call('group_leave', { g: A }); await j.call('group_leave', { g: left[0].id });
	ok(await j.main() === 0 && (await j.call('me')).groups.length === 0, 'plus de groupe, choix « caché » gardé');

	// chef de plusieurs groupes ; dissoudre l'un laisse l'autre
	const K1 = await k.create('K'), K2 = await k.create('L');
	ok(Number.isInteger(K1) && Number.isInteger(K2) && await k.main() === K1, 'chef de deux groupes');
	await k.call('group_dissolve', { g: K1, confirm: run + 'K' });
	ok(await k.main() === K2, 'groupe du tag dissous : l\'autre prend la place');
	// 1 : comme avant
	await setMax(1);
	ok(/déjà partie d'un groupe/.test((await k.call('group_join', { g: A })).error || ''), 'réglage à 1 : un seul groupe');
	ok((await k.call('me')).groups.length === 1, 'réglage baissé : personne n\'est renvoyé');
} finally {
	await adm.call('admin_game_set', { cfg: cfg0 });
	await db.query('UPDATE players SET is_admin = 0 WHERE id = $1', [adm.id]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
