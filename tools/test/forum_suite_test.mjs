// Essai de la suite d'un ancien sujet sur le forum d'Eternaltwin (etContinue) : ses anciens messages restent ici, figés ; la
// première réponse crée le sujet là-bas, les suivantes y sont relues ; sujet effacé là-bas : redevient une archive d'ici.
// Faux Eternaltwin local et base de TEST VIDE (schéma à jour) : les tables du forum y sont vidées.
// usage : KUBE_DB_URL=postgres://… node tools/test/forum_suite_test.mjs
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

// ------------------------------------------------------------------ faux Eternaltwin
const ADMIN = randomUUID(), SECTION = 'kube_main';
const threads = new Map();   // id -> { id, title, ctime, posts: [] }
const author = { type: 'UserForumActor', user: { id: ADMIN, display_name: { current: { value: 'Admin' } } } };
const newPost = body => { const t = new Date().toISOString(); return { id: randomUUID(), ctime: t, author, rev: { id: randomUUID(), time: t, content: { html: `<p>${body}</p>` } } }; };
const postJson = (p, full) => ({ id: p.id, ctime: p.ctime, author: p.author, revisions: full ? { count: 1, offset: 0, items: [p.rev] } : { count: 1, last: p.rev } });
const threadJson = (t, posts) => ({ id: t.id, title: t.title, ctime: t.ctime, is_pinned: false, is_locked: false, section: { key: SECTION },
	posts: { count: t.posts.length, items: posts }, last_post: t.posts.length ? { id: t.posts.at(-1).id, ctime: t.posts.at(-1).ctime } : null });
const server = http.createServer(async (req, res) => {
	let raw = ''; for await (const c of req) raw += c;
	const body = raw ? JSON.parse(raw) : null;
	const u = new URL(req.url, 'http://x'), path = u.pathname.replace('/api/v1/forum/', '');
	const off = Number(u.searchParams.get('offset')) || 0, lim = Number(u.searchParams.get('limit')) || 50;
	const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
	if (path === 'sections/' + SECTION && req.method === 'GET') {
		const all = [...threads.values()].filter(t => !t.deleted);
		return send(200, { threads: { count: all.length, items: all.slice(off, off + lim).map(t => threadJson(t, [])) } });
	}
	if (path === 'sections/' + SECTION && req.method === 'POST') {
		const t = { id: randomUUID(), title: body.title, ctime: new Date().toISOString(), posts: [newPost(body.body)] };
		threads.set(t.id, t);
		return send(200, threadJson(t, t.posts.map(p => postJson(p, false))));
	}
	const m = path.match(/^threads\/([0-9a-f-]{36})$/);
	if (m && threads.has(m[1])) {
		const t = threads.get(m[1]);
		if (t.deleted) return send(404, { error: 'ThreadNotFound' });
		if (req.method === 'POST') { const p = newPost(body.body); t.posts.push(p); return send(200, postJson(p, true)); }
		return send(200, threadJson(t, t.posts.slice(off, off + lim).map(p => postJson(p, false))));
	}
	send(404, { error: 'NotFound' });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
process.env.ETERNALTWIN_URL = `http://127.0.0.1:${server.address().port}/`;
process.env.ETERNALTWIN_CLIENT_ID = 'test'; process.env.ETERNALTWIN_CLIENT_SECRET = 'test';
process.env.KUBE_ETWIN_FORUM = SECTION;

// ------------------------------------------------------------------ base : un ancien sujet de 3 messages
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
await db.query('TRUNCATE forum_threads, forum_posts, forum_reads RESTART IDENTITY');
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const [{ id: tid }] = await q("INSERT INTO forum_threads (title, player_id, etwin_author, created_at, last_post_at) VALUES ('Le compteur infini', NULL, 'Angelisium', '2026-12-01', '2026-12-02') RETURNING id");
for (let i = 1; i <= 3; i++) await q("INSERT INTO forum_posts (thread_id, player_id, etwin_author, text, created_at) VALUES ($1, NULL, 'Ancien', $2, $3)", [tid, `n°${i} {d100=${i}}`, `2026-12-0${i}`]);
const [{ id: sticky }] = await q("INSERT INTO forum_threads (title, player_id, sticky) VALUES ('Règles', NULL, 1) RETURNING id");
await q("INSERT INTO forum_posts (thread_id, player_id, text, as_mod) VALUES ($1, NULL, 'Règles', 1)", [sticky]);

const et = await import('../../server/game/etforum.mjs');
const { Db } = await import('../../server/core/db.mjs');
const E = et.etForum();
const me = { id: null, etwin_id: ADMIN, etwin_token: 'jeton' };
const sdb = new Db();

// 1. relecture : rien là-bas, l'ancien sujet reste tel quel
await et.freshList();
ok((await q('SELECT etwin_id FROM forum_threads WHERE id = $1', [tid]))[0].etwin_id === null, 'avant : ancien sujet non relié');

// 2. première réponse : le sujet est créé là-bas avec elle seule, l'ancien sujet y est relié
const pid = await et.etContinue(E, sdb, me, { id: tid, title: 'Le compteur infini' }, 'Je continue : 4');
const [t1] = await q('SELECT etwin_id, etwin_import, title, etwin_author FROM forum_threads WHERE id = $1', [tid]);
const remote = threads.get(t1.etwin_id?.trim());
ok(remote && remote.posts.length === 1 && remote.title === 'Le compteur infini', 'là-bas : sujet créé avec la seule réponse', remote && { n: remote.posts.length, title: remote.title });
ok(Number(t1.etwin_import) === 2, 'ici : sujet relié (continué)', t1);
const posts1 = await q('SELECT id, text, etwin_id, hidden FROM forum_posts WHERE thread_id = $1 ORDER BY id', [tid]);
ok(posts1.length === 4 && posts1.slice(0, 3).every(p => p.etwin_id === null && p.hidden === 0) && posts1[3].id === pid && posts1[3].etwin_id, 'ici : 3 anciens messages figés + la réponse reliée', posts1);
ok(posts1[0].text === 'n°1 {d100=1}', 'anciens tirages intacts');

// 3. réponse écrite là-bas : relue dans le même sujet, anciens messages gardés, titre et auteur d'ici gardés
const other = newPost('Réponse de là-bas'); other.author = { type: 'UserForumActor', user: { id: randomUUID(), display_name: { current: { value: 'Visiteur' } } } };
remote.posts.push(other);
await wait(10500);   // un sujet n'est relu qu'au bout de FRESH_THREAD (10 s)
await et.freshThread(remote.id);
const posts2 = await q('SELECT text, etwin_id, hidden FROM forum_posts WHERE thread_id = $1 AND hidden = 0 ORDER BY id', [tid]);
ok(posts2.length === 5 && posts2[4].text.includes('Réponse de là-bas'), 'relecture : réponse de là-bas ajoutée, anciens gardés', posts2.map(p => p.text));
ok((await q('SELECT COUNT(*)::int AS n FROM forum_threads'))[0].n === 2, 'relecture : aucun sujet en double');
const [t2] = await q('SELECT title, etwin_author, hidden FROM forum_threads WHERE id = $1', [tid]);
ok(t2.title === 'Le compteur infini' && t2.etwin_author === 'Angelisium' && t2.hidden === 0, 'sujet : titre et auteur d\'origine gardés', t2);

// 4. sujet effacé là-bas : redevient une archive d'ici, avec ses anciens messages
remote.deleted = true;
await wait(10500);   // la section n'est relue qu'au bout de FRESH_LIST (20 s) depuis la relecture du 1.
await et.freshList();
const [t3] = await q('SELECT etwin_id, etwin_import, hidden FROM forum_threads WHERE id = $1', [tid]);
ok(t3.etwin_id === null && Number(t3.etwin_import) === 0 && t3.hidden === 0, 'effacé là-bas : redevient un ancien sujet visible', t3);
const posts3 = await q('SELECT text FROM forum_posts WHERE thread_id = $1 AND hidden = 0 ORDER BY id', [tid]);
ok(posts3.length === 3 && posts3.every(p => p.text.startsWith('n°')), 'effacé là-bas : les 3 anciens messages restent', posts3);

// 5. nouvelle réponse : nouvelle suite là-bas
await et.etContinue(E, sdb, me, { id: tid, title: 'Le compteur infini' }, 'Encore');
const [t4] = await q('SELECT etwin_id, etwin_import FROM forum_threads WHERE id = $1', [tid]);
ok(t4.etwin_id && t4.etwin_id.trim() !== remote.id && Number(t4.etwin_import) === 2, 'nouvelle suite créée là-bas', t4);
ok((await q('SELECT COUNT(*)::int AS n FROM forum_posts WHERE thread_id = $1 AND hidden = 0', [tid]))[0].n === 4, '3 anciens + la nouvelle réponse');

// 6. le panneau ne compte pas ces sujets comme « recopiés » (pas d'annulation à proposer)
const st = await et.importState(sdb);
ok(st.recopies === 0 && st.reste.sujets === 1, 'panneau : 0 recopié, 1 ancien sujet non continué (les Règles)', { recopies: st.recopies, reste: st.reste });

await sdb.release();
await db.end(); server.close();
console.log(fails ? `${fails} essai(s) raté(s)` : 'tout est bon');
process.exit(fails ? 1 : 0);
