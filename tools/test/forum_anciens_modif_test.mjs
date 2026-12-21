// Essai : forum relié, les anciens messages se modifient encore par leur auteur (pas ceux des autres, à tirages, recopiés ou
// verrouillés). Second serveur relié à un faux Eternaltwin, base de TEST.
// usage (Docker) : docker compose exec app node tools/test/forum_anciens_modif_test.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

// faux Eternaltwin : toujours en panne (aucune relecture ne change la copie d'ici)
const fake = http.createServer((req, res) => { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end('{"error":"test"}'); });
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const ET = `http://127.0.0.1:${fake.address().port}/`;

const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const maint = (await q("SELECT v FROM settings WHERE k = 'maintenance'"))[0]?.v ?? null;
if (maint !== null) await q("DELETE FROM settings WHERE k = 'maintenance'");

const PORT = 8099, SITE = `http://127.0.0.1:${PORT}/kube/`;
const srv = spawn('node', ['server/index.mjs'], { env: { ...process.env, PORT: String(PORT), KUBE_DEV_LOGIN: '1', KUBE_ETWIN_FORUM: 'kube_test',
	KUBE_ETWIN_URI: ET, KUBE_ETWIN_API: ET }, stdio: ['ignore', 'ignore', 'inherit'] });
const tag = Math.random().toString(36).slice(2, 7);
const names = ['Auteur' + tag, 'Autre' + tag];
const ids = [], tids = [];
try {
	for (let i = 0; i < 60; i++) { await wait(500); try { if ((await fetch(SITE)).status < 500) break; } catch (e) { } }

	let cookie = '';
	for (const c of (await fetch(SITE + 'dev/login?pseudo=' + names[0], { redirect: 'manual' })).headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
	for (const n of names) ids.push((await q('SELECT id FROM players WHERE pseudo = $1', [n]).then(r => r[0]?.id ?? q('INSERT INTO players (pseudo, pass_hash) VALUES ($1, $2) RETURNING id', [n, '!']).then(r => r[0].id))));
	const call = async (a, b = {}) => (await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) })).json();
	const me = await call('me');
	ok(me.forumEt && JSON.stringify(me).includes(names[0]), 'serveur relié, connecté comme l\'auteur', { forumEt: me.forumEt });

	// sujet ancien continué là-bas (etwin_import = 2) : 3 anciens messages d'ici + 1 relié ; un sujet verrouillé ; un message recopié
	const thread = async (title, extra = '') => (await q(`INSERT INTO forum_threads (title, player_id, etwin_id, etwin_import${extra ? ', locked' : ''}) VALUES ($1, $2, $3, 2${extra ? ', 1' : ''}) RETURNING id`, [title, ids[0], randomUUID()]))[0].id;
	const post = async (tid, pid, text, etwin = null, imp = 0) => (await q('INSERT INTO forum_posts (thread_id, player_id, text, etwin_id, etwin_import) VALUES ($1, $2, $3, $4, $5) RETURNING id', [tid, pid, text, etwin, imp]))[0].id;
	const t1 = await thread('Ancien sujet ' + tag), t2 = await thread('Verrouillé ' + tag, 'locked');
	tids.push(t1, t2);
	const mine = await post(t1, ids[0], 'mon ancien message');
	const rolls = await post(t1, ids[0], 'un tirage {d6=4}');
	const theirs = await post(t1, ids[1], 'le message d\'un autre');
	const copied = await post(t1, ids[0], 'recopié là-bas', randomUUID(), 1);
	await post(t1, ids[1], 'réponse reliée', randomUUID());
	const locked = await post(t2, ids[0], 'dans un sujet verrouillé');
	const text = async id => (await q('SELECT text, edited_at FROM forum_posts WHERE id = $1', [id]))[0];

	let r = await call('forum_edit', { id: mine, text: 'mon ancien message, corrigé', title: 'Nouveau titre' });
	let p = await text(mine);
	ok(r.ok && p.text === 'mon ancien message, corrigé' && p.edited_at, 'son ancien message : modifié', { r, p });
	ok((await q('SELECT title FROM forum_threads WHERE id = $1', [t1]))[0].title === 'Ancien sujet ' + tag, 'le titre du sujet ne change pas');

	r = await call('forum_edit', { id: theirs, text: 'piraté' });
	ok(!r.ok && (await text(theirs)).text === 'le message d\'un autre', 'le message d\'un autre : refusé', r);
	r = await call('forum_edit', { id: rolls, text: 'sans tirage' });
	ok(!r.ok && (await text(rolls)).text === 'un tirage {d6=4}', 'un message avec des tirages : refusé', r);
	r = await call('forum_edit', { id: copied, text: 'changé' });
	ok(!r.ok && /recopié/.test(r.error) && (await text(copied)).text === 'recopié là-bas', 'un message recopié là-bas par un admin : refusé', r);
	r = await call('forum_edit', { id: locked, text: 'changé' });
	ok(!r.ok && (await text(locked)).text === 'dans un sujet verrouillé', 'un sujet verrouillé : refusé', r);

	// la page du sujet : le message ancien est bien rendu sans et (le bouton « modifier » s'appuie là-dessus)
	const th = await call('forum_thread', { id: t1 });
	const shown = th.posts?.find(x => x.id === mine);
	ok(shown && !shown.et && shown.text === 'mon ancien message, corrigé', 'page du sujet : le message corrigé, sans « et »', shown);
} finally {
	srv.kill();
	if (tids.length) { await q('DELETE FROM forum_posts WHERE thread_id = ANY($1)', [tids]); await q('DELETE FROM forum_threads WHERE id = ANY($1)', [tids]); }
	if (ids.length) { await q('DELETE FROM notifs WHERE player_id = ANY($1)', [ids]).catch(() => { }); await q('DELETE FROM wallet_history WHERE player_id = ANY($1)', [ids]); await q('DELETE FROM players WHERE id = ANY($1)', [ids]); }
	if (maint !== null) await q("INSERT INTO settings (k, v) VALUES ('maintenance', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [maint]);
	await db.end(); fake.close();
}
console.log(fails ? `${fails} RATÉ(S)` : 'tout est OK');
process.exit(fails ? 1 : 0);
