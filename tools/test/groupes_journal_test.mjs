// Essai de la vie d'un groupe (server/game/groupe-journal.mjs) : sujets non lus et nouveaux votes, icône « du nouveau » (et son
// réglage), suivi d'un sujet (une seule notification non lue), journal réservé aux chefs, admins et adjoints, zones montrées seulement si le groupe y a
// des droits, tout oublié au départ ; plusieurs groupes, chacun ses nouveautés et son journal. Serveur local (KUBE_DEV_LOGIN=1), base de TEST, jeu hors maintenance.
// usage (Docker) : docker compose exec app node tools/test/groupes_journal_test.mjs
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
const [chef, a, b, out] = await Promise.all(['chef', 'aa', 'bb', 'dehors'].map(n => new Client(n).login()));
const tag = run + 'J', G = (await chef.call('group_create', { name: 'Journal ' + run, tag })).id;
await db.query('UPDATE groupes SET entry = 2, extra = 4 WHERE id = $1', [G]);
const news = async p => (await p.call('me')).groupNews;
const topics = async p => (await p.call('group_forum', { t: tag })).threads;
const T = async (p, id) => (await topics(p)).find(t => t.id === id);
const open = (p, s) => p.call('group_topic', { t: tag, s });
// attente entre deux messages (throttle) : on vieillit les précédents
const post = async (p, action, o) => {
	await db.query("UPDATE groupe_messages SET created_at = created_at - INTERVAL '1 hour' WHERE player_id = $1", [p.id]);
	const r = await p.call(action, { t: tag, ...o });
	if (r.error) throw new Error(`${action} : ${r.error}`);
	return r;
};
const reply = (p, s, text) => post(p, 'group_post', { s, text });
const bell = async p => (await db.query("SELECT seen FROM notifs WHERE player_id = $1 AND kind = 'gtopic'", [p.id])).rows;
const log = async p => (await p.call('group_journal', { g: G })).list ?? [];
const zx = 5000 + Math.floor(Math.random() * 9000), zy = 7000;
try {
	const s0 = (await post(chef, 'group_topic_new', { title: 'Avant', text: 'Déjà là' })).id;
	await a.call('group_join', { g: G }); await b.call('group_join', { g: G });
	ok((await a.call('group_journal', { g: G })).error && await news(a) === 0, 'simple membre : pas de journal, et rien de nouveau à ce titre', await news(a));
	await db.query('UPDATE groupe_membres SET rank = 1 WHERE groupe_id = $1 AND rank = 0', [G]);
	ok(!(await T(a, s0)).unread && await news(a) === 1, 'entrée : les anciens sujets comptent comme lus (reste l\'arrivée de bb au journal)', [await T(a, s0), await news(a)]);
	await log(a); await log(b); await log(chef);
	ok(await news(a) === 0 && await news(chef) === 0, 'journal ouvert : plus rien de nouveau');

	// non lus et votes
	const s = (await post(chef, 'group_topic_new', { title: 'Sondage', text: 'Votez', poll: { question: 'Oui ?', options: ['Oui', 'Non'] } })).id;
	ok((await T(a, s)).unread === 1 && !(await T(chef, s)).unread && await news(a) === 1 && await news(chef) === 0, 'nouveau sujet : non lu pour les autres, pas pour son auteur', [await T(a, s), await news(a)]);
	const o1 = await open(a, s);
	ok(o1.thread.poll && !(await T(a, s)).unread && await news(a) === 0, 'ouvert : lu', o1);
	const v = await b.call('group_vote', { t: tag, s, choices: [0] });
	ok(v.ok && (await T(a, s)).vote && !(await T(b, s)).vote && await news(a) === 1, 'nouveau vote : non lu pour les autres', [v, await T(a, s)]);
	await open(a, s);
	ok(!(await T(a, s)).vote && await news(a) === 0, 'vote vu en ouvrant');

	// suivi
	ok((await a.call('group_follow', { t: tag, s, on: 1 })).follow && (await open(a, s)).thread.follow, 'suivre un sujet');
	await reply(b, s, 'un'); await reply(b, s, 'deux'); await reply(chef, s, 'trois');
	ok((await bell(a)).length === 1 && (await bell(b)).length === 0 && (await T(a, s)).unread === 3, 'trois réponses : une seule notification, au seul joueur qui suit', await bell(a));
	const n = (await a.call('notifs')).list?.find(x => x.kind === 'gtopic');
	ok(n?.topic === s && n.title === 'Sondage' && n.group.tag === tag, 'notification : sujet et groupe', n);
	await open(a, s);
	ok((await bell(a)).every(x => x.seen), 'ouvrir le sujet lit la notification');
	await reply(a, s, 'moi'); ok((await bell(a)).length === 1, 'pas de notification pour sa propre réponse');
	await reply(b, s, 'quatre'); ok((await bell(a)).filter(x => !x.seen).length === 1, 'réponse suivante : de nouveau prévenu');
	ok((await out.call('group_follow', { t: tag, s, on: 1 })).error, 'un non-membre ne suit pas');
	ok((await b.call('group_read_all', { t: tag })).ok && !(await topics(b)).some(t => t.unread || t.vote), 'tout marquer comme lu');

	// icône coupée
	ok(await news(a) > 0, 'du nouveau avant de couper');
	await a.call('notif_prefs', { prefs: { gnews: 0 } });
	ok(await news(a) === 0, 'icône coupée : rien');
	await a.call('notif_prefs', { prefs: { gnews: 1 } });

	// journal
	await chef.call('group_page_save', { g: G, p: 0, title: 'Règles', body: 'Soyez gentils' });
	const j = await log(b);
	ok(j.filter(x => x.kind === 'msg' && x.ref === s).length === 1 && j.some(x => x.kind === 'topic') && j.some(x => x.kind === 'join') && j.some(x => x.kind === 'page' && x.new), 'journal : sujet, une ligne de réponse par sujet, entrée, page', j.map(x => x.kind));
	ok((await out.call('group_journal', { g: G })).error, 'journal fermé aux autres');
	await db.query('UPDATE players SET is_admin = 1 WHERE id = $1', [out.id]);
	ok((await out.call('group_journal', { g: G })).error, 'et à un administrateur du site qui n\'est pas membre');
	await db.query('UPDATE players SET is_admin = 0 WHERE id = $1', [out.id]);

	// zone : rien sans droits, une ligne avec, plus rien quand ils sont retirés
	await db.query("INSERT INTO rentals (zx, zy, player_id, until, exile, secret) VALUES ($1, $2, $3, (now() AT TIME ZONE 'utc') + INTERVAL '1 day', 0, 1)", [zx, zy, a.id]);
	const right = put => a.call('rent_update', { zx, zy, name: 'Cachette', desc: '', rights: [{ name: '#' + G, put, take: false, sleep: false, manage: false }] });
	await right(false);
	ok(!(await log(b)).some(x => x.zx === zx), 'zone secrète sans droit pour le groupe : absente');
	const ru = await right(true);
	let z = (await log(b)).filter(x => x.zx === zx).map(x => x.kind).sort();
	ok(z.join() === 'zone,zoneend', 'droit donné : zone ouverte, et fin proche', [ru.error, z]);
	await log(b);
	ok((await log(b)).filter(x => x.zx === zx).length === 2, 'fin proche : une seule ligne');
	await db.query("UPDATE rentals SET until = until + INTERVAL '30 days' WHERE zx = $1 AND zy = $2", [zx, zy]);
	await new Promise(r => setTimeout(r, 200));
	z = (await log(b)).filter(x => x.zx === zx).map(x => x.kind);
	ok(!z.includes('zoneend'), 'prolongée : la fin proche disparaît', z);
	await right(false);
	ok(!(await log(b)).some(x => x.zx === zx), 'droit retiré : la zone disparaît du journal');

	// départ, exclusion, effacement
	await a.call('group_leave', { g: G });
	await reply(b, s, 'cinq');
	ok((await bell(a)).length === 0 && await news(a) === 0 && (await db.query('SELECT 1 FROM groupe_suivis WHERE player_id = $1', [a.id])).rowCount === 0, 'parti : plus de suivi, de notification ni de nouveauté');
	await b.call('group_follow', { t: tag, s, on: 1 });
	await reply(chef, s, 'six');
	await chef.call('group_member', { g: G, pid: b.id, kick: 1 });
	ok((await bell(b)).length === 0 && (await log(chef)).some(x => x.kind === 'kick' && x.targetId === b.id), 'exclu : pareil, et noté au journal');
	const d = await chef.call('group_dissolve', { g: G, confirm: tag });
	const left = await one("SELECT (SELECT COUNT(*) FROM groupe_journal WHERE groupe_id = $1) + (SELECT COUNT(*) FROM groupe_suivis WHERE sujet_id = $2) + (SELECT COUNT(*) FROM forum_reads WHERE thread_id = -CAST($2 AS INTEGER)) AS n", [G, s]);
	ok(d.ok && Number(left.n) === 0, 'groupe dissous : journal, suivis et lecture effacés', [d, left]);

	// plusieurs groupes : nouveautés, lecture, suivi et journal de chacun à part
	const t2 = run + 'K', t3 = run + 'L', g2 = (await chef.call('group_create', { name: 'Deux ' + run, tag: t2 })).id, g3 = (await chef.call('group_create', { name: 'Trois ' + run, tag: t3 })).id;
	await db.query('UPDATE groupes SET entry = 2 WHERE id = ANY($1::int[])', [[g2, g3]]);
	for (const g of [g2, g3]) { await a.call('group_join', { g }); await b.call('group_join', { g }); await chef.call('group_member', { g, pid: a.id, rank: 1 }); ok(await news(a) === 1, 'nommé adjoint : seule sa nomination est nouvelle', await news(a)); await a.call('group_journal', { g }); }
	const s2 = (await post(chef, 'group_topic_new', { t: t2, title: 'Dans le deuxième', text: 'x' })).id, s3 = (await post(chef, 'group_topic_new', { t: t3, title: 'Dans le troisième', text: 'x' })).id;
	let m = await a.call('me'), h = await a.call('groups');
	ok(m.groupNews === 2 && m.groupNewsIn.includes(g2) && m.groupNewsIn.includes(g3) && h.mine.length === 2 && h.news[g2].forum === 1 && h.news[g3].forum === 1, 'deux groupes : du nouveau dans chacun', [m.groupNews, m.groupNewsIn, h.news]);
	await a.call('group_read_all', { t: t2 });
	m = await a.call('me');
	ok(m.groupNews === 1 && m.groupNewsIn.join() === String(g3), 'l\'un marqué comme lu : l\'autre reste', m.groupNewsIn);
	await a.call('group_follow', { t: t2, s: s2, on: 1 }); await a.call('group_follow', { t: t3, s: s3, on: 1 });
	await post(chef, 'group_post', { t: t2, s: s2, text: 'y' }); await post(chef, 'group_post', { t: t3, s: s3, text: 'y' });
	ok((await bell(a)).length === 2, 'un sujet suivi dans chacun : deux notifications');
	const j2 = (await a.call('group_journal', { g: g2 })).list;
	ok(j2.some(x => x.ref === s2) && !j2.some(x => x.ref === s3), 'journal : celui de ce groupe seulement');
	await a.call('group_leave', { g: g2 });
	ok((await bell(a)).length === 1 && (await a.call('me')).groupNewsIn.join() === String(g3), 'parti de l\'un : suivi et nouveautés de l\'autre gardés');
	// départ du chef : l'admin prend la suite, noté au journal de ce groupe ; le chef garde l'autre
	await chef.call('group_member', { g: g3, pid: b.id, rank: 1, admin: 1 });
	const lv = await chef.call('group_leave', { g: g3 }), j3 = (await a.call('group_journal', { g: g3 })).list;
	ok(lv.ok && j3.some(x => x.kind === 'chef' && x.targetId === b.id) && j3.some(x => x.kind === 'leave' && x.actorId === chef.id) && (await chef.call('groups')).mine.map(x => x.id).join() === String(g2), 'le chef part : nouveau chef et départ au journal', [lv, j3.map(x => x.kind)]);
	const { groupsForget } = await import('../../server/game/groupes.mjs'), { Db, pool } = await import('../../server/core/db.mjs'), sdb = new Db();
	await groupsForget({ db: sdb }, b.id);
	await sdb.release(); await pool.end();
	ok((await a.call('group_journal', { g: g3 })).list.some(x => x.kind === 'chef' && x.targetId === a.id), 'compte du chef supprimé : nouveau chef au journal');
	await chef.call('group_dissolve', { g: g2, confirm: t2 }); await a.call('group_dissolve', { g: g3, confirm: t3 });
} finally {
	await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2', [zx, zy]);
	await db.query('UPDATE players SET is_admin = 0 WHERE id = $1', [out.id]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
