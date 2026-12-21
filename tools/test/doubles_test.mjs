// Essai des doubles comptes : deux comptes du même navigateur regroupés, un compte d'ailleurs non. Serveur local
// (KUBE_DEV_LOGIN=1), base de TEST, jeu hors maintenance.
// usage (Docker) : docker compose exec app node tools/test/doubles_test.mjs
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };

// un « navigateur » : ses cookies (KUBEDEV y reste d'un compte à l'autre, comme dans un vrai navigateur)
class Browser {
	constructor(ip) { this.jar = new Map(); this.ip = ip; }
	take(r) { for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) this.jar.set(kv.slice(0, i), v); else this.jar.delete(kv.slice(0, i)); } }
	get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
	async login(pseudo) {
		this.jar.delete('KUBESESS');
		this.take(await fetch(SITE + 'dev/login?pseudo=' + pseudo, { redirect: 'manual', headers: { Cookie: this.cookie } }));
		const r = await fetch(SITE + 'api/me', { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: this.cookie,
			'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36' }, body: '{}' });
		this.take(r);
		return r.json();
	}
}
const tag = Math.random().toString(36).slice(2, 7);
const names = ['Dbl' + tag + 'a', 'Dbl' + tag + 'b', 'Seul' + tag];
const idOf = async n => (await db.query('SELECT id FROM players WHERE pseudo = $1', [n])).rows[0]?.id;
try {
	const shared = new Browser(), other = new Browser();
	const m1 = await shared.login(names[0]);
	ok(m1.logged, 'premier compte connecté', m1);
	const dev1 = shared.jar.get('KUBEDEV');
	ok(/^[0-9a-f]{64}$/.test(dev1 || ''), 'repère du navigateur posé (KUBEDEV)', dev1);
	await shared.login(names[1]);
	ok(shared.jar.get('KUBEDEV') === dev1, 'même navigateur, autre compte : même repère');
	await other.login(names[2]);
	ok(other.jar.get('KUBEDEV') && other.jar.get('KUBEDEV') !== dev1, 'autre navigateur : autre repère');
	const ids = [];
	for (const n of names) ids.push(await idOf(n));
	const tr = (await db.query('SELECT player_id, device, ua FROM player_traces WHERE player_id = ANY($1)', [ids])).rows;
	ok(tr.length === 3 && tr.every(t => t.ua.includes('Chrome/130')), 'une trace par compte, avec le navigateur', tr.length);
	ok(!tr.some(t => t.device.includes(dev1)), 'seulement l\'empreinte du repère en base, jamais le repère');
	// l'autre compte : un autre réseau (sinon, en local, tout vient de la même adresse)
	await db.query("UPDATE player_traces SET ip = '203.0.113.9' WHERE player_id = $1", [ids[2]]);
	await db.query("UPDATE players SET last_ip = '203.0.113.9' WHERE id = $1", [ids[2]]);

	const { doubles } = await import('../../server/controllers/admin/dashboard.mjs');
	const { Db } = await import('../../server/core/db.mjs');
	const sdb = new Db();
	const r = await doubles({ db: sdb });
	await sdb.release();
	const mine = r.groups.filter(g => g.players.some(p => ids.includes(p.id)));
	const dev = mine.find(g => g.kind === 'device');
	ok(dev && dev.players.map(p => p.id).sort().join() === [ids[0], ids[1]].sort().join(), 'groupe « même navigateur » : les deux comptes, pas le troisième', dev);
	ok(dev && dev.key.length === 8 && dev.players.every(p => p.ua.includes('Chrome')), 'repère court et navigateur montrés', dev && { key: dev.key });
	ok(!mine.some(g => g.players.some(p => p.id === ids[2])), 'le compte seul n\'apparaît dans aucun groupe');
} finally {
	const ids = [];
	for (const n of names) { const id = await idOf(n); if (id) ids.push(id); }
	await db.query('DELETE FROM player_traces WHERE player_id = ANY($1)', [ids]);
	await db.query('DELETE FROM wallet_history WHERE player_id = ANY($1)', [ids]);
	await db.query('DELETE FROM players WHERE id = ANY($1)', [ids]);
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'tout est OK');
process.exit(fails ? 1 : 0);
