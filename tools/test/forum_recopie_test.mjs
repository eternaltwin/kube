// Essai de la recopie des anciens sujets vers le forum d'Eternaltwin, reprise après un redémarrage au milieu d'un sujet.
// Faux Eternaltwin local (seulement l'API du forum dont se sert server/game/etforum.mjs) et base de TEST VIDE (schéma à jour) :
// les tables du forum y sont vidées.
// usage : KUBE_DB_URL=postgres://… node tools/test/forum_recopie_test.mjs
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
		const all = [...threads.values()];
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
		if (req.method === 'POST') { const p = newPost(body.body); t.posts.push(p); return send(200, postJson(p, true)); }
		return send(200, threadJson(t, t.posts.slice(off, off + lim).map(p => postJson(p, false))));
	}
	send(404, { error: 'NotFound' });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
process.env.ETERNALTWIN_URL = `http://127.0.0.1:${server.address().port}/`;
process.env.ETERNALTWIN_CLIENT_ID = 'test'; process.env.ETERNALTWIN_CLIENT_SECRET = 'test';
process.env.KUBE_ETWIN_FORUM = SECTION;

// ------------------------------------------------------------------ base : état d'une recopie coupée par un redémarrage
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
await db.query('TRUNCATE forum_threads, forum_posts, forum_reads RESTART IDENTITY');
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const oldThread = async (title, n) => {
	const [{ id }] = await q('INSERT INTO forum_threads (title, player_id) VALUES ($1, NULL) RETURNING id', [title]);
	for (let i = 1; i <= n; i++) await q("INSERT INTO forum_posts (thread_id, player_id, etwin_author, text) VALUES ($1, NULL, 'Ancien', $2)", [id, `${title} ${i}`]);
	return id;
};
// sujet à moitié recopié : créé là-bas avec son premier message, puis le serveur a redémarré
async function halfDone(tid) {
	const [first] = await q('SELECT id, text FROM forum_posts WHERE thread_id = $1 ORDER BY id LIMIT 1', [tid]);
	const t = { id: randomUUID(), title: 'copie', ctime: new Date().toISOString(), posts: [newPost(first.text)] };
	threads.set(t.id, t);
	await q('UPDATE forum_threads SET etwin_pending = $1 WHERE id = $2', [t.id, tid]);
	await q('UPDATE forum_posts SET etwin_id = $1, etwin_rev = $2, etwin_src = 1, etwin_import = 1 WHERE id = $3', [t.posts[0].id, t.posts[0].rev.id, first.id]);
	return t.id;
}
const kube = await oldThread('KUBE', 3), autre = await oldThread('Autre', 2), suivant = await oldThread('Suivant', 3);
const etKube = await halfDone(kube), etSuivant = await halfDone(suivant);
// copie en double de KUBE, faite par la relecture de la section après le redémarrage (versions d'avant la correction)
const [{ id: dup }] = await q("INSERT INTO forum_threads (title, player_id, etwin_id, hidden) VALUES ('KUBE', NULL, $1, 1) RETURNING id", [etKube]);
await q('INSERT INTO forum_reads (player_id, thread_id, last_id) VALUES (1, $1, 0)', [dup]);

const et = await import('../../server/game/etforum.mjs');
const { Db } = await import('../../server/core/db.mjs');

// 1. relecture de la section : les sujets à moitié recopiés n'y entrent pas
await et.freshList();
ok((await q('SELECT 1 FROM forum_threads WHERE etwin_id = $1', [etSuivant])).length === 0, 'relecture : pas de copie en double d\'un sujet à moitié recopié');
ok((await q('SELECT 1 FROM forum_threads WHERE etwin_id = $1', [etKube])).length === 1, 'relecture : le double déjà là n\'est pas recréé une deuxième fois');

// 2. reprise de la recopie
et.importStart({ id: 1, etwin_id: ADMIN, etwin_token: 'jeton' });
const sdb = new Db();
let st;
for (let i = 0; i < 60; i++) { await wait(500); st = await et.importState(sdb); if (st.job?.fin) break; }
await sdb.release();
ok(st.job?.fin && !st.job.erreur, 'reprise : finie sans erreur', st.job?.erreur);
ok(st.reste.sujets === 0 && st.reste.messages === 0, 'reprise : plus rien à recopier', st.reste);
const rows = await q('SELECT id, etwin_id, etwin_pending, etwin_import, hidden FROM forum_threads ORDER BY id');
const k = rows.find(r => r.id === kube);
ok(k.etwin_id === etKube && k.etwin_pending === null && k.etwin_import === 1 && k.hidden === 0, 'KUBE relié au sujet d\'Eternaltwin', k);
ok(!rows.some(r => r.id === dup), 'copie en double effacée');
ok((await q('SELECT 1 FROM forum_reads WHERE thread_id = $1', [dup])).length === 0, 'suivi de lecture du double effacé');
ok(threads.get(etKube).posts.length === 3, 'KUBE : 3 messages là-bas (pas de message en double)', threads.get(etKube).posts.length);
ok(threads.get(etSuivant).posts.length === 3, 'Suivant : 3 messages là-bas', threads.get(etSuivant).posts.length);
ok(rows.find(r => r.id === suivant).etwin_id === etSuivant, 'Suivant relié');
const a = rows.find(r => r.id === autre);
ok(a.etwin_id && threads.get(a.etwin_id)?.posts.length === 2, 'Autre : recopié en entier (2 messages)');
ok(threads.size === 3, 'là-bas : 3 sujets, aucun recréé', threads.size);
const unlinked = await q('SELECT COUNT(*)::int AS n FROM forum_posts WHERE etwin_id IS NULL');
ok(unlinked[0].n === 0, 'tous les messages reliés');
const counts = await q('SELECT thread_id, COUNT(*)::int AS n FROM forum_posts GROUP BY thread_id ORDER BY thread_id');
ok(JSON.stringify(counts.map(c => c.n)) === '[3,2,3]', 'chaque sujet garde ses messages, aucun en plus', counts);

await wait(500);   // relecture lancée à la fin de la recopie
await db.end(); server.close();
console.log(fails ? `${fails} essai(s) raté(s)` : 'tout est bon');
process.exit(fails ? 1 : 0);
