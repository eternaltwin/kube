// Essai : titres des joueurs (server/game/titres.mjs). Choix refusé sans la récompense, accepté avec elle ou avec le succès de l'ancien
// Kube de Twinoid ; affiché sur la fiche, les forums et les commentaires de photos, jamais avec un message « Modération » ; retiré avec les
// stats de Twinoid dont il venait. Base de TEST : crée des comptes et les efface.
// usage (Docker) : docker compose exec app node tools/test/titres_test.mjs [http://localhost:8080/kube/]
import crypto from 'node:crypto';
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra).slice(0, 300))); if (!cond) fails++; };
const q = async (sql, a = []) => (await db.query(sql, a)).rows;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
async function call(p, a, b = {}) {
	const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: 'KUBESESS=' + p.cookie }, body: JSON.stringify(b) });
	return { status: r.status, ...await r.json().catch(() => ({})) };
}
const made = [];
async function player(extra = {}) {
	const pseudo = 'Tit' + Math.random().toString(36).slice(2, 8), cookie = crypto.randomBytes(32).toString('base64url');
	const id = (await q("INSERT INTO players (pseudo, pass_hash, items, is_admin, is_guest) VALUES ($1, '!', '{}', $2, $3) RETURNING id", [pseudo, extra.admin ? 1 : 0, extra.guest ? 1 : 0]))[0].id;
	await q("INSERT INTO sessions (id, data, expires) VALUES ($1, $2, now() + interval '1 day')", [sha(cookie), JSON.stringify({ pid: id, sv: 0 })]);
	made.push(id);
	return { id, pseudo, cookie };
}
let t = 0, gid = 0, photo = 0;
try {
	const A = await player(), M = await player({ admin: true }), V = await player({ guest: true });
	let r = await call(A, 'title_set', { k: 'architecte' });
	ok(r.status === 400, 'pas débloqué : refusé', r);
	r = await call(A, 'title_set', { k: 'roi' });
	ok(r.status === 400, 'titre inconnu : refusé', r);
	r = await call(V, 'title_set', { k: '' });
	ok(r.status === 403, 'visiteur : refusé', r);
	await q("UPDATE players SET rewards_paid = '[\"edits:500000\",\"found:60\",\"discovered:2500\"]' WHERE id = $1", [A.id]);
	r = await call(A, 'rewards');
	ok(r.title === '' && r.titles.map(x => x.k).join() === 'globekubeur,kubes,architecte', 'seuls les titres débloqués sont proposés, aucun choisi', r.titles);
	r = await call(A, 'title_set', { k: 'architecte' });
	ok(r.ok && r.title === 'architecte', 'débloqué : accepté', r);
	r = await call(A, 'title_set', { icon: 'chests:20' });
	ok(r.status === 400, 'icône d\'une récompense pas gagnée : refusée', r);
	r = await call(A, 'title_set', { icon: 'found:60' });
	ok(r.ok && r.title === 'architecte' && r.titleIcon === 'found:60', 'icône gagnée : acceptée, le titre reste', r);
	r = await call(M, 'player_page', { id: A.id });
	ok(r.player?.title === 'Architecte' && r.player.titleIcon === 'found:60', 'affichés sur la fiche', r.player);

	t = (await q("INSERT INTO forum_threads (title, player_id) VALUES ('t', $1) RETURNING id", [A.id]))[0].id;
	await q("UPDATE players SET rewards_paid = '[\"waters:100\"]', title_key = 'buveur' WHERE id = $1", [M.id]);
	await q("INSERT INTO forum_posts (thread_id, player_id, text, as_mod) VALUES ($1, $2, 'a', 0), ($1, $3, 'b', 1), ($1, $3, 'c', 0)", [t, A.id, M.id]);
	r = await call(A, 'forum_thread', { id: t });
	ok(r.posts?.[0].title === 'Architecte' && r.posts[0].titleIcon === 'found:60' && r.posts[2].title === 'Buveur' && !r.posts[2].titleIcon, 'forum : titre de chaque auteur', r.posts);
	ok(r.posts?.[1].mod && !('title' in r.posts[1]), 'message « Modération » : pas de titre', r.posts?.[1]);

	photo = (await q("INSERT INTO photos (player_id, w, h, zx, zy, title) VALUES ($1, 10, 10, 5, 5, 't') RETURNING id", [M.id]))[0].id;
	r = await call(A, 'photo_comment', { id: photo, text: 'joli' });
	ok(r.photo?.comments[0].title === 'Architecte', 'commentaire de photo', r);
	await q("INSERT INTO zone_posts (zx, zy, player_id, text) VALUES (777777, 777777, $1, 'z')", [A.id]);
	r = await call(M, 'zforum', { zx: 777777, zy: 777777 });
	ok(r.posts?.[0].title === 'Architecte', 'forum de zone', r);
	const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
	gid = (await q('INSERT INTO groupes (tag, name) VALUES ($1, $1) RETURNING id', [tag]))[0].id;
	await q('INSERT INTO groupe_membres (groupe_id, player_id, rank) VALUES ($1, $2, 2)', [gid, A.id]);
	const s = await call(A, 'group_topic_new', { t: tag, title: 'x', text: 'y' });
	r = await call(A, 'group_topic', { t: tag, s: s.id });
	ok(r.posts?.[0].title === 'Architecte', 'forum de groupe', [s, r]);

	r = await call(A, 'title_set', { k: '' });
	ok(r.ok && r.title === '' && !('title' in (await call(M, 'player_page', { id: A.id })).player), 'aucun titre : plus rien d\'affiché', r);

	// --- paliers et onglet de l'admin
	const B = await player(), own = async p => (await call(p, 'rewards')).titles.map(x => x.k);
	await q('UPDATE players SET chests_total = 19 WHERE id = $1', [B.id]);
	ok(!(await own(B)).includes('fouineur'), 'sous le palier : pas gagné');
	await q('UPDATE players SET chests_total = 20 WHERE id = $1', [B.id]);
	ok((await own(B)).includes('fouineur'), 'palier atteint : gagné, sans attendre de récompense');
	ok((await call(A, 'admin_titles')).error && (await call(A, 'admin_titles_set', { list: [] })).error, 'réglage réservé à l\'admin');
	const old = (await q("SELECT v FROM settings WHERE k = 'titles'"))[0]?.v;
	try {
		let L = await call(M, 'admin_titles');
		ok(L.list?.length > 40 && L.list.every(t => t.name.length <= 25 && L.stats[t.stat]) && new Set(L.list.map(t => t.k)).size === L.list.length && L.list.every(t => t.k.length <= 16), 'liste d\'origine', L.list?.length);
		const save = list => call(M, 'admin_titles_set', { list });
		for (const [bad, what] of [[{ name: 'x', stat: 'chests', n: 1 }, 'trop court'], [{ name: 'a'.repeat(26), stat: 'chests', n: 1 }, 'trop long'], [{ name: 'Test', stat: 'constructor', n: 1 }, 'compteur inconnu'], [{ name: 'Test', stat: 'chests', n: 0 }, 'palier 0'], [{ name: 'Test', stat: 'chests', n: 1.5 }, 'palier à virgule'], [{ name: 'FOUINEUR', stat: 'chests', n: 1 }, 'déjà dans la liste']])
			ok(!!(await save([...L.list, bad])).error, 'titre refusé : ' + what);
		await call(B, 'title_set', { k: 'fouineur' });
		L = await save([{ k: '', name: 'Roi <b>', stat: 'chests', n: 5 }, ...L.list.map(t => t.k === 'fouineur' ? { ...t, name: 'Fouine', n: 400 } : t)]);
		const roi = L.list?.[0];
		ok(L.ok && roi.k && L.list.find(t => t.k === 'fouineur').used === 1 && L.list.find(t => t.k === 'buveur').gain, 'titre créé, un autre renommé, succès de Twinoid gardés', L.error);
		ok((await call(M, 'player_page', { id: B.id })).player.title === 'Fouine', 'renommé chez celui qui le porte');
		ok((await call(B, 'title_set', { k: roi.k })).title === roi.k, 'nouveau titre : palier déjà atteint, on le choisit');
		await q('UPDATE players SET titles_won = $2 WHERE id = $1', [B.id, JSON.stringify(['fouineur'])]);
		ok((await own(B)).includes('fouineur') && !(await own(A)).includes('fouineur'), 'gagné avant que le palier monte : gardé');
		await save(L.list.filter(t => t.k !== roi.k));
		ok(!('title' in (await call(M, 'player_page', { id: B.id })).player) && !(await own(B)).includes(roi.k), 'supprimé : ne s\'affiche plus');
		// gagnés à la sauvegarde ou au message, notés pour toujours
		await call(B, 'forum_reply', { id: t, text: 'bonjour' });
		const won = JSON.parse((await q('SELECT titles_won FROM players WHERE id = $1', [B.id]))[0].titles_won);
		ok(won.includes('fouineur'), 'titres notés', won);
	} finally {
		if (old === undefined) await call(M, 'admin_titles_set', { list: (await call(M, 'admin_titles')).defaults }); else await q("UPDATE settings SET v = $1 WHERE k = 'titles'", [old]);
	}

	// --- succès de l'ancien Kube de Twinoid
	await q('UPDATE players SET twinoid = $2 WHERE id = $1', [A.id, JSON.stringify({ id: '1', stats: { zones: 30000 }, gains: ['zones_3'] })]);
	r = await call(A, 'title_set', { k: 'cartographe' });
	ok(r.ok && r.title === 'cartographe', 'débloqué par Twinoid : accepté', r);
	await call(A, 'twinoid_remove');
	r = await call(A, 'rewards');
	ok(r.title === '' && !r.titles.some(x => x.k === 'cartographe'), 'stats de Twinoid retirées : titre retiré', r.title);
	await call(A, 'title_set', { k: 'kubes' });
	await call(A, 'twinoid_remove');
	ok((await call(A, 'rewards')).title === 'kubes', 'titre du portage : gardé');
} finally {
	await q('DELETE FROM forum_threads WHERE id = $1', [t]); await q('DELETE FROM forum_posts WHERE thread_id = $1', [t]);
	await q('DELETE FROM photos WHERE id = $1', [photo]); await q('DELETE FROM groupes WHERE id = $1', [gid]);
	await q('DELETE FROM groupe_membres WHERE groupe_id = $1', [gid]); await q('DELETE FROM groupe_sujets WHERE groupe_id = $1', [gid]);
	for (const x of ['photo_comments', 'zone_posts', 'groupe_messages', 'notifs', 'wallet_history', 'forum_reads']) await q(`DELETE FROM ${x} WHERE player_id = ANY($1)`, [made]);
	await q('DELETE FROM sessions WHERE data ~ $1', [`"pid":(${made.join('|')}),`]);
	await q('DELETE FROM players WHERE id = ANY($1)', [made]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
