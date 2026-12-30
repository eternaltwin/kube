// Forum de Kube relié à celui d'Eternaltwin (KUBE_ETWIN_FORUM : clé de la section Kube de son forum, server/config.mjs).
// La page Forum du site garde son apparence (avatars, points, étoiles, smileys, tirages...) mais montre la section Kube du forum
// d'Eternaltwin, et les joueurs y écrivent par Kube, en leur nom :
//   - lecture : la section et ses sujets sont recopiés dans forum_threads / forum_posts (etwin_id : identifiant là-bas). La liste
//     est relue au plus toutes les FRESH_LIST secondes quand quelqu'un ouvre le forum, et toutes les EVERY secondes en arrière-plan
//     (pour les mentions) ; un sujet ouvert est relu en entier s'il a plus de FRESH_THREAD secondes (messages modifiés là-bas).
//     Les sujets sans etwin_id sont les anciens du forum du site : leurs messages restent figés ici, et la première réponse
//     crée la suite du sujet là-bas (etContinue, etwin_import = 2).
//   - écriture : nouveau sujet, réponse et modification partent chez Eternaltwin avec le jeton d'accès du joueur (permission
//     « forum:write », demandée à la connexion : controllers/etwin.mjs), puis sont recopiés ici tout de suite.
// Eternaltwin ne rend aux jeux que la mise en page (HTML) d'un message, pas son texte : Kube garde donc le texte de ce qu'il a
// écrit (forum_posts.text, avec etwin_rev : la version qu'il reproduit, etwin_src = 1). Un message écrit ou modifié directement
// sur eternaltwin.org est repris de sa mise en page (fromHtml, etwin_src = 0) : ses tirages ({d6=4}...) ne comptent pas (le
// serveur ne les a pas faits) et ses récompenses sont seulement celles que son auteur a débloquées (rewardCodes).
// Un auteur sans joueur Kube (compte Eternaltwin qui n'a jamais joué) : son nom Eternaltwin (etwin_author), sans fiche ni points.
// Ancienne façon, qui n'a plus de bouton dans le panneau admin : les anciens sujets du site recopiés en entier là-bas par un admin
// (importStart ; importUndo l'annule), avec son compte et une ligne « **Pseudo**, le <date> (ancien forum de Kube) : » en tête de
// chaque message (Eternaltwin ne permet ni d'écrire au nom d'un autre ni de choisir la date). Ici, ils gardent leur auteur, leur
// date et leur épingle (etwin_import = 1).
import { etwinCfg } from '../config.mjs';
import { Db } from '../core/db.mjs';
import { str, isObj, ts } from '../core/values.mjs';
import { rewardCodes, unrollGames, MDLINK_RE } from './jeux.mjs';
import { notifyMentions } from './notifs.mjs';

const FRESH_LIST = 20, FRESH_THREAD = 10, EVERY = 120;   // secondes
const WAIT = 500;                  // une page attend la lecture chez Eternaltwin au plus WAIT ms (sinon : la copie gardée)
const NOTIFY_AGE = 24 * 3600e3;    // mentions d'un message écrit là-bas : seulement s'il a moins d'un jour (pas l'historique)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const uuid = v => (s => UUID_RE.test(s) ? s : null)(str(v).toLowerCase());
const iso = v => (s => ISO_RE.test(s) ? s : new Date().toISOString())(str(v));
const AT = "(CAST(? AS TIMESTAMPTZ) AT TIME ZONE 'utc')";   // date Eternaltwin (ISO) -> colonne TIMESTAMP en UTC

// configuration (null : forum du site seul)
export const etForum = () => { const E = etwinCfg(); return E?.forum ? E : null; };
export const etSectionUrl = E => `${E.uri}forum/sections/${E.forum}`;
export const etThreadUrl = (E, id) => `${E.uri}forum/threads/${id}`;
export const etUserUrl = (E, id) => `${E.uri}users/${id}`;

// ------------------------------------------------------------------ API du forum d'Eternaltwin
export class EtError extends Error {
	constructor(status, msg) { super(msg || `réponse ${status}`); this.status = status; }
}
// db : connexion à la base de celui qui appelle, rendue pendant l'attente ;
// sa requête suivante en reprend une. Jamais dans une transaction
async function call(E, db, method, path, { token = null, body } = {}) {
	await db.release();
	let res;
	try {
		res = await fetch(E.api + 'api/v1/forum/' + path, {
			method, signal: AbortSignal.timeout(8000), redirect: 'error',
			headers: { Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
	} catch (e) { throw new EtError(0, 'Eternaltwin ne répond pas'); }
	let j = null;
	try { j = await res.json(); } catch (e) { }
	if (!res.ok) throw new EtError(res.status, str(j?.error));
	if (!isObj(j)) throw new EtError(502, 'réponse illisible');
	return j;
}
const items = l => Array.isArray(l?.items) ? l.items.filter(isObj) : [];

// ------------------------------------------------------------------ texte : Kube -> Marktwin (envoi), HTML d'Eternaltwin -> Kube
// Marktwin (langage des messages d'Eternaltwin) : **gras**, _italique_, ~~barré~~, __souligné__, ||spoiler||, [quote]...[/quote],
// :icône:, \ pour écrire un caractère tel quel. Seul eternaltwin.org s'en sert pour montrer les messages écrits par Kube : Kube
// garde son propre texte.
export function toMarktwin(text) {
	return blocks(String(text ?? '').replace(/\r/g, '').split('\n'), 0);
}
function blocks(lines, deep) {
	const out = [];
	for (let i = 0; i < lines.length;) {
		// citation : lignes « > texte » qui se suivent (« > » seul continue la citation), trois l'une dans l'autre au plus
		if (deep < 3 && /^> /.test(lines[i])) {
			const q = [];
			while (i < lines.length && (/^> /.test(lines[i]) || /^>$/.test(lines[i]))) q.push(lines[i++].replace(/^> ?/, ''));
			out.push('[quote]' + blocks(q, deep + 1) + '[/quote]');
			continue;
		}
		out.push(inline(lines[i++]));
	}
	return out.join('\n');
}
function inline(s) {
	const title = /^## (.+)$/.exec(s);
	if (title) s = title[1];
	// adresses mises de côté (« // » et « _ » y sont fréquents), comme dans l'affichage de Kube (formatPost)
	const urls = [], links = [];
	// [texte](adresse) : la même écriture en Marktwin, où l'adresse s'arrête à la première parenthèse fermante, sans échappement
	s = s.replace(/[\u0001\u0002]/g, '').replace(MDLINK_RE, (m, label, url) =>
		`\u0002${links.push(`[${inline(label)}](${url.replace(/^https?/i, p => p.toLowerCase()).replace(/\)/g, '%29')})`) - 1}\u0002`);
	s = s.replace(/(https?:\/\/|www\.)[^\s<>"{}|]+/gi, m => `\u0001${urls.push(m) - 1}\u0001`);
	s = s.replace(/\\/g, '\\\\').replace(/[`[]/g, '\\$&').replace(/@\{/g, '\\@{')
		.replace(/:(?=[a-z0-9_-]+:)/g, '\\:')                 // « :mot: » serait une icône d'Eternaltwin (:lol: de Kube compris)
		.replace(/(^|[^_])_(?!_)/g, '$1\\_')                  // un « _ » seul commencerait un italique (« __ » : souligné, pareil)
		.replace(/(^|[^:])\/\/([\s\S]+?)\/\//g, '$1_$2_');    // //italique// de Kube
	s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => urls[i].replace(/[\\_`[]/g, '\\$&')).replace(/\u0002(\d+)\u0002/g, (m, i) => links[i]);
	return title ? `**${s}**` : s;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const unent = s => s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (m, e) => {
	if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
	const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
	return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : '';
});
const attrOf = (a, k) => unent((new RegExp(`(?:^|\\s)${k}\\s*=\\s*"([^"]*)"`, 'i').exec(a) || [])[1] ?? '');
// icônes d'Eternaltwin (:hordes-smile:...) qui ont leur smiley dans Kube ; les autres restent écrites « :clé: »
const ICONS = { 'hordes-smile': ':)', 'hordes-sad': ':(', 'hordes-blink': ';)', 'hordes-wink': ';)', 'hordes-surprise': ':o', 'hordes-lol': ':D',
	'hordes-hmm': ':?', 'hordes-grr': ':mad:', 'hordes-hangry': ':evil:', 'hordes-horreur': ':surprised:', 'hordes-iloveu': ':love:', 'hordes-calim': ':calim:' };
const VOID = new Set(['br', 'hr', 'img', 'input', 'wbr', 'source', 'col', 'area', 'meta', 'link']);
const wrap = m => inner => inner.trim() ? m + inner + m : inner;
// élément ouvert -> { block : sur ses propres lignes, f : son contenu (texte Kube) -> texte Kube }
function element(tag, a) {
	const cls = ' ' + attrOf(a, 'class') + ' ';
	if (tag === 'strong' || tag === 'b') return { f: wrap('**') };
	if (tag === 'em' || tag === 'i') return { f: wrap('//') };
	if (tag === 'u' || tag === 'ins') return { f: wrap('__') };
	if (tag === 's' || tag === 'del' || tag === 'strike' || cls.includes(' strikethrough ')) return { f: wrap('~~') };
	if (cls.includes(' mkt-spoiler ')) return { f: wrap('||') };
	if (cls.includes(' mkt-icon ')) { const k = /\smkt-icon-([a-z0-9_-]+)\s/.exec(cls); return { f: () => k ? ICONS[k[1]] ?? `:${k[1]}:` : '' }; }
	if (cls.includes(' mkt-user ')) return { f: inner => (t => t ? (t[0] === '@' ? t : '@' + t) : '')(inner.trim()) };
	if (cls.includes(' mkt-quoteauthor ')) return { f: inner => inner.trim() ? `${inner.trim()} a écrit :\n` : '' };
	if (cls.includes(' mkt-rpauthor ')) return { f: inner => inner.trim() ? `${inner.trim()} : ` : '' };
	if (tag === 'a') {
		const href = attrOf(a, 'href');
		return { f: inner => { const t = inner.trim(); if (!/^https?:\/\/\S+$/i.test(href)) return t;
			if (!t || t === href) return href;
			// [texte](adresse) quand Kube sait l'écrire, sinon « texte (adresse) »
			const url = href.replace(/["<>{}|]/g, encodeURIComponent), md = u => `[${t.replace(/\s*\n\s*/g, ' ')}](${u})`;
			return [md(url), md(url.replace(/\(/g, '%28').replace(/\)/g, '%29'))].find(s => s.replace(MDLINK_RE, '') === '') ?? `${t} (${href})`; } };
	}
	if (tag === 'blockquote') return { block: true, f: inner => inner.trim().split('\n').map(l => l ? '> ' + l : '>').join('\n') };
	if (tag === 'li') return { block: true, f: inner => '• ' + inner.trim() };
	if (['p', 'div', 'ul', 'ol', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'details', 'summary', 'table', 'tr'].includes(tag)) return { block: true, f: inner => inner };
	return { f: inner => inner };
}
// mise en page d'un message (HTML d'Eternaltwin) -> texte de Kube, montré ensuite comme les autres (formatPost)
export function fromHtml(html) {
	const root = { out: '' }, stack = [root];
	let pre = 0;
	const put = s => { stack[stack.length - 1].out += s; };
	const line = () => { const t = stack[stack.length - 1]; if (t.out && !t.out.endsWith('\n')) t.out += '\n'; };
	const close = () => {
		const el = stack.pop();
		if (el.tag === 'pre') pre--;
		const s = el.f(el.out);
		if (el.block) { line(); put(s); line(); } else put(s);
	};
	for (const m of String(html ?? '').matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"]|"[^"]*")*)>|<!--[\s\S]*?-->|([^<]+)|</g)) {
		if (m[0].startsWith('<!--')) continue;
		if (m[2] === undefined) { let t = unent(m[4] ?? '<'); if (!pre) t = t.replace(/\r?\n/g, ''); put(t); continue; }
		const tag = m[2].toLowerCase();
		if (tag === 'br') { put('\n'); continue; }
		if (!m[1]) {
			if (VOID.has(tag)) { if (tag === 'img') put(attrOf(m[3], 'alt')); continue; }
			stack.push({ out: '', tag, ...element(tag, m[3]) });
			if (tag === 'pre') pre++;
			continue;
		}
		let i = stack.length - 1;
		while (i > 0 && stack[i].tag !== tag) i--;
		if (i > 0) while (stack.length > i) close();
	}
	while (stack.length > 1) close();
	return root.out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// en-tête d'un ancien message recopié (importBody), retiré quand le message est repris de sa mise en page
const IMPORT_HEAD_RE = /^\*\*[^\n]*\*\*, le [^\n]* \(ancien forum de Kube\) :\n?/;

// ------------------------------------------------------------------ copie de la section et des sujets
// auteur d'un message : { user : identifiant Eternaltwin, name : son nom, mod : écrit au nom de la modération (rôle) ou par une
// application }
function actorOf(a) {
	if (!isObj(a)) return { user: null, name: '?', mod: false };
	if (a.type === 'RoleForumActor' || a.type === 'ClientForumActor') return { user: null, name: null, mod: true };
	return { user: uuid(a.user?.id), name: str(a.user?.display_name?.current?.value).slice(0, 64) || '?', mod: false };
}
// joueurs Kube d'après leur compte Eternaltwin, le temps d'une copie
const playersOf = db => {
	const seen = new Map();
	return async id => {
		if (!id) return null;
		if (!seen.has(id)) seen.set(id, await db.one('SELECT id, rewards_paid FROM players WHERE etwin_id = ?', [id]));
		return seen.get(id);
	};
};

// ancien sujet d'ici relié à un sujet de là-bas (etwin_import : 1 recopié, 2 continué là-bas, etContinue) : il garde ici son titre,
// son épingle et sa date (celle de son dernier message, recalculée par syncThread)
const KEEP = `title = CASE WHEN forum_threads.etwin_import <> 0 THEN forum_threads.title ELSE EXCLUDED.title END,
	sticky = CASE WHEN forum_threads.etwin_import <> 0 THEN GREATEST(forum_threads.sticky, EXCLUDED.sticky) ELSE EXCLUDED.sticky END,
	last_post_at = CASE WHEN forum_threads.etwin_import <> 0 THEN forum_threads.last_post_at ELSE EXCLUDED.last_post_at END`;

// sujets disparus de la section (effacés ou déplacés là-bas) : cachés ici. Un ancien sujet d'ici continué là-bas redevient une
// archive : ses anciens messages restent, ceux écrits là-bas sont cachés comme eux.
async function threadsGone(db, etIds) {
	if (!etIds.length) return;
	await db.q(`UPDATE forum_posts SET hidden = 1 WHERE etwin_id IS NOT NULL
		AND thread_id IN (SELECT id FROM forum_threads WHERE etwin_import = 2 AND etwin_id = ANY(CAST(? AS TEXT[])))`, [etIds]);
	await db.q(`UPDATE forum_threads SET etwin_id = NULL, etwin_import = 0, etwin_posts = NULL, etwin_last = NULL,
		last_post_at = COALESCE((SELECT MAX(f.created_at) FROM forum_posts f WHERE f.thread_id = forum_threads.id AND f.hidden = 0), last_post_at)
		WHERE etwin_import = 2 AND etwin_id = ANY(CAST(? AS TEXT[]))`, [etIds]);
	await db.q('UPDATE forum_threads SET hidden = 1 WHERE etwin_id = ANY(CAST(? AS TEXT[]))', [etIds]);
}
// sujet vu dans la liste de la section : copié (titre, épinglé, fermé, date du dernier message) ; vrai s'il faut relire ses messages
async function threadMeta(db, t) {
	const id = uuid(t.id);
	if (!id) return null;
	const title = str(t.title).slice(0, 80) || '?', last = uuid(t.last_post?.id), n = Number(t.posts?.count) || 0;
	const at = iso(t.last_post?.ctime ?? t.ctime);
	const row = await db.one(`INSERT INTO forum_threads (etwin_id, title, sticky, locked, hidden, created_at, last_post_at)
		VALUES (?, ?, ?, ?, 0, ${AT}, ${AT})
		ON CONFLICT (etwin_id) DO UPDATE SET ${KEEP}, locked = EXCLUDED.locked, hidden = 0
		RETURNING id, etwin_posts, etwin_last`, [id, title, t.is_pinned ? 1 : 0, t.is_locked ? 1 : 0, iso(t.ctime), at]);
	return { id, changed: row.etwin_posts !== n || (row.etwin_last ?? null) !== last };
}

// un message lu chez Eternaltwin -> sa copie. own : écrit par Kube à l'instant ({ pid, text } : son texte, tirages compris).
// Rend { id (copie), fresh (nouvelle copie ou texte changé), text, pid }
async function storePost(db, threadId, post, who, own = null) {
	const pid = uuid(post.id);
	if (!pid) return null;
	const a = actorOf(post.author);
	const author = own ? { id: own.pid } : await who(a.user);
	const rev = post.revisions?.last ?? items(post.revisions).at(-1);
	const revId = uuid(rev?.id), html = rev?.content?.html;
	const row = await db.one('SELECT id, etwin_rev, player_id, text, etwin_import FROM forum_posts WHERE etwin_id = ?', [pid]);
	const playerId = a.mod ? null : author?.id ?? null;
	if (row && !own && row.etwin_rev === revId) {   // déjà à jour ; l'auteur a pu jouer à Kube depuis
		if (row.player_id === null && playerId !== null && !Number(row.etwin_import)) await db.q('UPDATE forum_posts SET player_id = ? WHERE id = ?', [playerId, row.id]);
		return { id: row.id, fresh: false };
	}
	// ancien message recopié, modifié là-bas depuis : son auteur et sa date d'ici restent (là-bas, c'est l'admin qui l'a recopié)
	if (row && !own && Number(row.etwin_import)) {
		const hide = typeof html !== 'string' ? 1 : 0;
		const orig = row.player_id === null ? null : await db.one('SELECT rewards_paid FROM players WHERE id = ?', [row.player_id]);
		const t = hide ? row.text : rewardCodes(fromHtml(html).replace(IMPORT_HEAD_RE, ''), orig);
		const at = rev?.time ? iso(rev.time) : new Date().toISOString();
		await db.q(`UPDATE forum_posts SET text = ?, hidden = ?, etwin_rev = ?, etwin_src = 0, edited_at = ${AT} WHERE id = ?`, [t, hide, revId, at, row.id]);
		return { id: row.id, fresh: row.text !== t, text: t, pid: row.player_id, hidden: hide, at };
	}
	// effacé par la modération (contenu retiré) : la copie est cachée
	const hidden = typeof html !== 'string' ? 1 : 0;
	const text = own ? own.text : hidden ? (row?.text ?? '') : rewardCodes(fromHtml(html), a.mod ? null : author);
	const edited = Number(post.revisions?.count) > 1 && rev?.time ? iso(rev.time) : null;
	const vals = [text, hidden, a.mod ? 1 : 0, playerId, a.user, a.mod ? null : a.name, revId, own ? 1 : 0];
	const set = 'text = ?, hidden = ?, as_mod = ?, player_id = ?, etwin_user = ?, etwin_author = ?, etwin_rev = ?, etwin_src = ?';
	if (row) {
		await db.q(`UPDATE forum_posts SET ${set}, thread_id = ?, edited_at = ${edited ? AT : 'edited_at'} WHERE id = ?`, [...vals, threadId, ...(edited ? [edited] : []), row.id]);
		return { id: row.id, fresh: row.text !== text, text, pid: playerId, hidden, at: edited };
	}
	const ins = await db.one(`INSERT INTO forum_posts (thread_id, etwin_id, created_at, edited_at, text, hidden, as_mod, player_id, etwin_user, etwin_author, etwin_rev, etwin_src)
		VALUES (?, ?, ${AT}, ${edited ? AT : 'NULL'}, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (etwin_id) DO UPDATE SET ${set}
		RETURNING id`, [threadId, pid, iso(post.ctime), ...(edited ? [edited] : []), ...vals, ...vals]);
	return { id: ins.id, fresh: true, text, pid: playerId, hidden, at: iso(post.ctime) };
}

// relit un sujet entier chez Eternaltwin et met sa copie à jour ; rend l'identifiant de la copie (null : sujet disparu)
async function syncThread(E, db, etId) {
	if (await db.val('SELECT 1 FROM forum_threads WHERE etwin_pending = ?', [etId])) return null;   // ancien sujet en cours de recopie
	const all = [];
	let meta = null;
	for (let offset = 0; offset < 5000;) {
		let t;
		try { t = await call(E, db, 'GET', `threads/${etId}?offset=${offset}&limit=100`); } catch (e) {
			if (e.status === 404) { await threadsGone(db, [etId]); return null; }
			throw e;
		}
		meta = t;
		const got = items(t.posts);
		all.push(...got);
		offset += got.length;
		if (!got.length || offset >= (Number(t.posts?.count) || 0)) break;
	}
	// sujet d'une autre section (déplacé là-bas) : plus ici
	if (meta.section && E.forum !== meta.section.key && E.forum !== meta.section.id) {
		await threadsGone(db, [etId]);
		return null;
	}
	const who = playersOf(db);
	const first = actorOf(all[0]?.author), firstPlayer = first.mod ? null : await who(first.user);
	const lastPost = all.at(-1);
	const tid = (await db.one(`INSERT INTO forum_threads (etwin_id, title, sticky, locked, hidden, created_at, last_post_at, player_id, etwin_author, etwin_posts, etwin_last)
		VALUES (?, ?, ?, ?, 0, ${AT}, ${AT}, ?, ?, ?, ?)
		ON CONFLICT (etwin_id) DO UPDATE SET ${KEEP}, locked = EXCLUDED.locked, hidden = 0,
			player_id = CASE WHEN forum_threads.etwin_import <> 0 THEN forum_threads.player_id ELSE EXCLUDED.player_id END,
			etwin_author = CASE WHEN forum_threads.etwin_import <> 0 THEN forum_threads.etwin_author ELSE EXCLUDED.etwin_author END,
			etwin_posts = EXCLUDED.etwin_posts, etwin_last = EXCLUDED.etwin_last
		RETURNING id`, [etId, str(meta.title).slice(0, 80) || '?', meta.is_pinned ? 1 : 0, meta.is_locked ? 1 : 0, iso(meta.ctime),
		iso(lastPost?.ctime ?? meta.ctime), firstPlayer?.id ?? null, first.mod ? null : first.name, Number(meta.posts?.count) || all.length, uuid(lastPost?.id)])).id;
	const kept = [];
	for (const p of all) {
		const r = await storePost(db, tid, p, who);
		if (!r) continue;
		kept.push(uuid(p.id));
		// mentions (@pseudo) d'un message écrit ou modifié là-bas depuis peu : les joueurs mentionnés sont prévenus
		if (r.fresh && !r.hidden && Date.now() - Date.parse(r.at) < NOTIFY_AGE) await notifyMentions({ db }, r.id, r.pid, r.text);
	}
	// messages qui n'existent plus là-bas
	await db.q(`UPDATE forum_posts SET hidden = 1 WHERE thread_id = ? AND etwin_id IS NOT NULL AND hidden = 0 AND NOT (etwin_id = ANY(CAST(? AS TEXT[])))`, [tid, kept]);
	await db.q('UPDATE forum_threads SET hidden = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM forum_posts WHERE thread_id = ? AND hidden = 0)', [tid, tid]);
	// ancien sujet recopié : date de son dernier message d'ici (les anciens gardent la leur, les nouveaux ont celle d'Eternaltwin)
	await db.q(`UPDATE forum_threads SET last_post_at = COALESCE((SELECT MAX(created_at) FROM forum_posts WHERE thread_id = ? AND hidden = 0), last_post_at)
		WHERE id = ? AND etwin_import <> 0`, [tid, tid]);
	threadAt.set(etId, Date.now());
	return tid;
}

// la section entière : sujets nouveaux ou changés relus, sujets disparus cachés
async function syncSection(E, db) {
	const seen = [], changed = [];
	// anciens sujets à moitié recopiés (recopie coupée par un redémarrage, à reprendre) : déjà créés là-bas, mais pas encore reliés
	// ici. Copiés à part, ils feraient un sujet en double qui empêcherait ensuite de relier l'ancien.
	const pending = new Set((await db.all('SELECT etwin_pending FROM forum_threads WHERE etwin_pending IS NOT NULL')).map(r => uuid(r.etwin_pending)));
	let complete = false;
	for (let offset = 0; offset < 1000;) {
		const s = await call(E, db, 'GET', `sections/${E.forum}?offset=${offset}&limit=50`);
		const got = items(s.threads);
		for (const t of got) {
			if (pending.has(uuid(t.id))) continue;
			const r = await threadMeta(db, t);
			if (!r) continue;
			seen.push(r.id);
			if (r.changed) changed.push(r.id);
		}
		offset += got.length;
		if (!got.length || offset >= (Number(s.threads?.count) || 0)) { complete = true; break; }
	}
	if (complete) await threadsGone(db, (await db.all('SELECT etwin_id FROM forum_threads WHERE etwin_id IS NOT NULL AND hidden = 0 AND NOT (etwin_id = ANY(CAST(? AS TEXT[])))', [seen])).map(r => r.etwin_id));
	for (const id of changed) await syncThread(E, db, id);
}

// une seule copie à la fois ; les pages attendent au plus WAIT ms (Eternaltwin lent ou absent : la copie gardée)
let listAt = 0, listJob = null;
const threadAt = new Map(), threadJobs = new Map();
const withDb = async f => { const db = new Db(); try { return await f(db); } finally { await db.release(); } };
const upTo = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms).unref?.())]);
function refreshSection(force = false) {
	const E = etForum();
	if (!E || importing()) return Promise.resolve();   // pendant la recopie des anciens sujets : pas de relecture
	if (listJob) return listJob;
	if (!force && Date.now() - listAt < FRESH_LIST * 1000) return Promise.resolve();
	listJob = withDb(db => syncSection(E, db)).then(() => { listAt = Date.now(); },
		e => { listAt = Date.now() - (FRESH_LIST - 10) * 1000; console.error('Kube forum Eternaltwin :', e.message); })   // nouvel essai dans 10 s
		.finally(() => { listJob = null; });
	return listJob;
}
function refreshThread(etId) {
	const E = etForum();
	if (!E || !etId || importing()) return Promise.resolve();
	if (threadJobs.has(etId)) return threadJobs.get(etId);
	if (Date.now() - (threadAt.get(etId) ?? 0) < FRESH_THREAD * 1000) return Promise.resolve();
	const job = withDb(db => syncThread(E, db, etId)).catch(e => { console.error('Kube forum Eternaltwin :', e.message); })
		.finally(() => { threadJobs.delete(etId); if (threadAt.size > 2000) threadAt.clear(); });
	threadJobs.set(etId, job);
	return job;
}
// avant de montrer la liste / un sujet (controllers/forum.mjs)
export const freshList = () => upTo(refreshSection(), WAIT);
export const freshThread = etId => upTo(refreshThread(etId), WAIT);

// en arrière-plan (server/maintenance.mjs) : les mentions arrivent même si personne n'ouvre le forum
let timer = null;
export function startEtForum() {
	if (timer || !etForum()) return;
	timer = setInterval(() => refreshSection(true), EVERY * 1000);
	timer.unref();
	setTimeout(() => refreshSection(true), 5000).unref();
}
export function stopEtForum() { clearInterval(timer); timer = null; }

// ------------------------------------------------------------------ écriture, au nom du joueur
// erreurs d'Eternaltwin -> message pour le joueur (code etwin_login : il doit se reconnecter par Eternaltwin, en acceptant
// l'écriture sur le forum)
export async function etWriteError(E, db, me, e) {
	if (e.status === 401) {
		await db.q('UPDATE players SET etwin_token = NULL WHERE id = ? AND etwin_token = ?', [me.id, me.etwin_token]);
		return { msg: 'Eternaltwin ne reconnaît plus votre connexion : reconnectez-vous pour écrire sur le forum.', code: 'etwin_login', status: 403 };
	}
	if (e.status === 403) {
		// permission refusée : jeton sans « forum:write » (à la connexion, le joueur ne l'a pas accordée), ou joueur réduit au
		// silence / sujet fermé là-bas
		let scoped = true;
		await db.release();
		try {
			const res = await fetch(E.api + 'api/v1/auth/self', { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { Authorization: 'Bearer ' + me.etwin_token, Accept: 'application/json' } });
			if (res.ok) scoped = (await res.json())?.scopes?.forum_write === true;
		} catch (x) { }
		return scoped ? { msg: 'Eternaltwin refuse ce message : le sujet est peut-être fermé, ou votre compte ne peut plus écrire sur le forum.', status: 403 }
			: { msg: 'Pour écrire sur le forum, reconnectez-vous par Eternaltwin en acceptant l\'écriture sur le forum.', code: 'etwin_login', status: 403 };
	}
	if (e.status === 404) return { msg: 'Ce sujet n\'existe plus sur le forum d\'Eternaltwin.', status: 404 };
	if (e.status === 409) return { msg: 'Ce message a changé entre-temps : rechargez la page.', status: 409 };
	if (e.status === 400) return { msg: 'Eternaltwin n\'a pas accepté ce message (titre de 2 à 64 caractères, message trop long ?).', status: 400 };
	return { msg: 'Le forum d\'Eternaltwin ne répond pas : réessayez dans un instant.', status: 503 };
}

// dernière version d'un message rendu par Eternaltwin (ForumPost : ses versions par pages, la dernière n'y est pas forcément)
async function lastRevision(E, db, post) {
	const list = items(post.revisions), count = Number(post.revisions?.count) || list.length;
	const offset = Number(post.revisions?.offset) || 0;
	if (offset + list.length >= count && list.length) return list.at(-1);
	const p = await call(E, db, 'GET', `posts/${uuid(post.id)}?offset=${Math.max(0, count - 1)}&limit=1`);
	return items(p.revisions).at(-1) ?? null;
}
const shortPost = (post, rev) => ({ ...post, revisions: { count: Number(post.revisions?.count) || 1, last: rev } });

// nouveau sujet : rend l'identifiant de sa copie et celui de son premier message
export async function etNewThread(E, db, me, title, text) {
	const t = await call(E, db, 'POST', `sections/${E.forum}`, { token: me.etwin_token, body: { title, body: toMarktwin(text) } });
	const etId = uuid(t.id), first = items(t.posts)[0];
	if (!etId || !first) throw new EtError(502, 'réponse illisible');
	const tid = (await db.one(`INSERT INTO forum_threads (etwin_id, title, player_id, sticky, locked, created_at, last_post_at, etwin_posts, etwin_last)
		VALUES (?, ?, ?, 0, 0, ${AT}, ${AT}, 1, ?)
		ON CONFLICT (etwin_id) DO UPDATE SET player_id = EXCLUDED.player_id RETURNING id`, [etId, str(t.title).slice(0, 80) || title, me.id, iso(t.ctime), iso(first.ctime), uuid(first.id)])).id;
	const r = await storePost(db, tid, first, null, { pid: me.id, text });
	return { tid, postId: r.id };
}
// réponse dans un sujet (etId : son identifiant là-bas) : rend l'identifiant de la copie du message
export async function etReply(E, db, me, tid, etId, text) {
	const post = await call(E, db, 'POST', `threads/${etId}`, { token: me.etwin_token, body: { body: toMarktwin(text) } });
	const r = await storePost(db, tid, shortPost(post, await lastRevision(E, db, post)), null, { pid: me.id, text });
	await db.q(`UPDATE forum_threads SET last_post_at = ${AT}, etwin_posts = COALESCE(etwin_posts, 0) + 1, etwin_last = ? WHERE id = ?`, [iso(post.ctime), uuid(post.id), tid]);
	return r.id;
}
// première réponse dans un ancien sujet d'ici (sans etwin_id) : le sujet est créé là-bas, avec cette réponse pour premier message, et
// l'ancien sujet y est relié (etwin_import = 2). Ses anciens messages restent ici seulement, figés ; la suite s'écrit là-bas.
// Rend l'identifiant de la copie du message.
export async function etContinue(E, db, me, t, text) {
	const r = await call(E, db, 'POST', `sections/${E.forum}`, { token: me.etwin_token, body: { title: etTitle(t.title), body: toMarktwin(text) } });
	const etId = uuid(r.id), first = items(r.posts)[0];
	if (!etId || !first) throw new EtError(502, 'réponse illisible');
	// copie faite entre-temps par une relecture de la section : ses messages passent dans l'ancien sujet, puis elle est effacée
	for (const d of await db.all('SELECT id FROM forum_threads WHERE etwin_id = ? AND id <> ?', [etId, t.id])) {
		await db.q('UPDATE forum_posts SET thread_id = ? WHERE thread_id = ?', [t.id, d.id]);
		await db.q('DELETE FROM forum_reads WHERE thread_id = ?', [d.id]);
		await db.q('DELETE FROM forum_threads WHERE id = ?', [d.id]);
	}
	await db.q(`UPDATE forum_threads SET etwin_id = ?, etwin_import = 2, etwin_pending = NULL, etwin_posts = 1, etwin_last = ?, last_post_at = ${AT} WHERE id = ?`,
		[etId, uuid(first.id), iso(first.ctime), t.id]);
	const p = await storePost(db, t.id, first, null, { pid: me.id, text });
	return p.id;
}
// modification d'un message (etId, rev : son identifiant et sa dernière version connue là-bas)
export async function etEdit(E, db, me, tid, etId, rev, text) {
	const post = await call(E, db, 'PATCH', `posts/${etId}`, { token: me.etwin_token, body: { last_revision_id: rev, content: toMarktwin(text), comment: null } });
	await storePost(db, tid, shortPost(post, await lastRevision(E, db, post)), null, { pid: me.id, text });
}

// ------------------------------------------------------------------ recopie des anciens sujets (panneau admin)
// Chaque ancien sujet (forum_threads sans etwin_id) est recréé dans la section, avec le compte de l'admin qui lance la recopie,
// un message toutes les PACE ms. Le sujet reste une archive jusqu'à la fin de ses messages (etwin_pending : reprise après une
// panne ou un redémarrage, en relançant), puis devient un sujet d'Eternaltwin comme les autres. La copie de la section n'est pas
// relue pendant ce temps (les sujets à moitié recopiés n'y entrent pas).
const PACE = 1500;
let imp = null;   // { debut, fin, sujets, messages, total, totalMessages, erreur, log }
const importing = () => !!(imp && !imp.fin);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// titre accepté par Eternaltwin : 2 à 64 caractères, sans blanc au début ni à la fin
function etTitle(t) {
	t = String(t ?? '').replace(/\s+/g, ' ').trim() || 'Sans titre';
	if (t.length > 64) t = t.slice(0, 63).trimEnd() + '…';
	return t.length < 2 ? t + '…' : t;
}
// message recopié : « **Pseudo**, le 12 mars 2026 à 14:05 (ancien forum de Kube) : » puis son texte
export function importBody(p) {
	const when = new Date(ts(p.created_at)).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
	const head = `**${inline(Number(p.as_mod) === 1 ? 'Modération' : p.pseudo)}**, le ${when} (ancien forum de Kube) :`;
	return p.text ? head + '\n' + toMarktwin(p.text) : head;
}

async function importRun(E, db, me) {
	if (listJob) await listJob;   // une relecture commencée juste avant : finie d'abord
	const threads = await db.all('SELECT id, title, etwin_pending FROM forum_threads WHERE etwin_id IS NULL AND hidden = 0 ORDER BY id');
	imp.total = threads.length;
	imp.totalMessages = Number(await db.val(`SELECT COUNT(*) FROM forum_posts f JOIN forum_threads t ON t.id = f.thread_id
		WHERE t.etwin_id IS NULL AND t.hidden = 0 AND f.hidden = 0 AND f.etwin_id IS NULL`));
	const token = me.etwin_token;
	for (const t of threads) {
		const list = await db.all(`SELECT f.id, f.text, f.created_at, f.as_mod, f.etwin_id, COALESCE(p.pseudo, f.etwin_author, '?') AS pseudo
			FROM forum_posts f LEFT JOIN players p ON p.id = f.player_id WHERE f.thread_id = ? AND f.hidden = 0 ORDER BY f.id`, [t.id]);
		if (!list.length) continue;
		let etId = uuid(t.etwin_pending);
		for (const p of list) {
			if (p.etwin_id) continue;   // déjà recopié (reprise)
			let post, rev;
			if (!etId) {
				const r = await call(E, db, 'POST', `sections/${E.forum}`, { token, body: { title: etTitle(t.title), body: importBody(p) } });
				etId = uuid(r.id);
				post = items(r.posts)[0];
				if (!etId || !post) throw new EtError(502, 'réponse illisible');
				await db.q('UPDATE forum_threads SET etwin_pending = ? WHERE id = ?', [etId, t.id]);
				rev = post.revisions?.last;
			} else {
				post = await call(E, db, 'POST', `threads/${etId}`, { token, body: { body: importBody(p) } });
				rev = await lastRevision(E, db, post);
			}
			await db.q('UPDATE forum_posts SET etwin_id = ?, etwin_rev = ?, etwin_src = 1, etwin_import = 1 WHERE id = ?', [uuid(post.id), uuid(rev?.id), p.id]);
			imp.messages++;
			await db.release();
			await sleep(PACE);
		}
		// copie en double du même sujet, faite par une relecture de la section (versions d'avant la garde ci-dessus) : ses messages
		// éventuels (réponses écrites là-bas entre-temps) passent dans l'ancien sujet, puis elle est effacée
		for (const d of await db.all('SELECT id FROM forum_threads WHERE etwin_id = ? AND id <> ?', [etId, t.id])) {
			await db.q('UPDATE forum_posts SET thread_id = ? WHERE thread_id = ?', [t.id, d.id]);
			await db.q('DELETE FROM forum_reads WHERE thread_id = ?', [d.id]);
			await db.q('DELETE FROM forum_threads WHERE id = ?', [d.id]);
		}
		// sujet fini : relié (plus une archive) ; relu à la prochaine relecture (etwin_posts NULL)
		await db.q('UPDATE forum_threads SET etwin_id = ?, etwin_pending = NULL, etwin_import = 1, etwin_posts = NULL WHERE id = ?', [etId, t.id]);
		imp.sujets++;
		imp.log.push(`« ${t.title} » recopié (${list.length} message${list.length > 1 ? 's' : ''})`);
	}
}

// ------------------------------------------------------------------ annulation de la recopie (panneau admin)
// Les sujets recopiés (etwin_import, ou à moitié : etwin_pending) redeviennent des archives d'ici, comme avant la recopie : auteurs,
// dates et tirages d'origine, messages figés (une réponse en crée la suite là-bas : etContinue). Les réponses écrites depuis
// dans ces sujets restent (sous le nom de leur auteur) ; celles écrites sur eternaltwin.org gardent leurs tirages en simple
// texte (unrollGames : ils n'ont pas été faits par le serveur).
// À faire APRÈS avoir supprimé ces sujets sur eternaltwin.org (le propriétaire de l'application Kube y modère ses sections) : un
// sujet encore là-bas serait recopié de nouveau ici par la relecture de la section, l'annulation le refuse donc.
export async function importUndo(db) {
	const E = etForum();
	if (!E) throw new Error('Le forum n\'est pas relié à celui d\'Eternaltwin (KUBE_ETWIN_FORUM).');
	if (importing()) throw new Error('La recopie est en cours : attendez qu\'elle soit finie ou arrêtée.');
	const list = await db.all('SELECT id, title, COALESCE(etwin_id, etwin_pending) AS et FROM forum_threads WHERE etwin_import = 1 OR etwin_pending IS NOT NULL ORDER BY id');
	if (!list.length) throw new Error('Aucun sujet recopié : rien à annuler.');
	const still = [];
	for (const t of list) {
		const et = uuid(t.et);
		if (!et) continue;
		try { await call(E, db, 'GET', `threads/${et}?offset=0&limit=1`); still.push(t.title); } catch (e) { if (e.status !== 404) throw e; }
	}
	if (still.length) throw new Error(`Supprimez d'abord ${still.length > 1 ? 'ces sujets' : 'ce sujet'} sur eternaltwin.org, puis recommencez : ${still.map(t => `« ${t} »`).join(', ')}.`);
	const ids = list.map(t => t.id);
	for (const p of await db.all('SELECT id, text FROM forum_posts WHERE thread_id = ANY(CAST(? AS INT[])) AND etwin_id IS NOT NULL AND etwin_src = 0', [ids]))
		await db.q('UPDATE forum_posts SET text = ? WHERE id = ?', [unrollGames(p.text), p.id]);
	await db.q('UPDATE forum_posts SET etwin_id = NULL, etwin_rev = NULL, etwin_src = 0, etwin_import = 0 WHERE thread_id = ANY(CAST(? AS INT[]))', [ids]);
	await db.q(`UPDATE forum_threads SET etwin_id = NULL, etwin_pending = NULL, etwin_import = 0, etwin_posts = NULL, etwin_last = NULL, locked = 0,
		hidden = CASE WHEN EXISTS (SELECT 1 FROM forum_posts f WHERE f.thread_id = forum_threads.id AND f.hidden = 0) THEN 0 ELSE 1 END,
		last_post_at = COALESCE((SELECT MAX(f.created_at) FROM forum_posts f WHERE f.thread_id = forum_threads.id AND f.hidden = 0), last_post_at)
		WHERE id = ANY(CAST(? AS INT[]))`, [ids]);
	if (imp?.fin) imp = null;   // ancienne recopie : plus rien à en montrer
	return { sujets: ids.length, titres: list.map(t => t.title) };
}

// lancée depuis le panneau admin (me : l'admin, avec son jeton d'accès : la recopie se fait à son nom)
export function importStart(me) {
	const E = etForum();
	if (!E) throw new Error('Le forum n\'est pas relié à celui d\'Eternaltwin (KUBE_ETWIN_FORUM).');
	if (importing()) throw new Error('La recopie est déjà en cours.');
	if (!me.etwin_id || !me.etwin_token) throw new Error('Reconnectez-vous par Eternaltwin en acceptant l\'écriture sur le forum : la recopie se fait avec votre compte.');
	imp = { debut: Date.now(), fin: null, sujets: 0, messages: 0, total: 0, totalMessages: 0, erreur: null, log: [] };
	const job = imp;
	withDb(db => importRun(E, db, me)).catch(async e => {
		job.erreur = !(e instanceof EtError) ? e.message
			: e.status === 401 || e.status === 403 ? 'Eternaltwin refuse : reconnectez-vous par Eternaltwin en acceptant l\'écriture sur le forum, puis relancez.'
			: e.status === 0 || e.status >= 500 ? 'Eternaltwin ne répond pas : relancez plus tard (la recopie reprend où elle s\'est arrêtée).'
			: `Eternaltwin a refusé un message (${e.message}) : relancez pour réessayer.`;
		console.error('Kube recopie du forum :', e.message);
	}).finally(() => { job.fin = Date.now(); refreshSection(true); });
}
// état pour le panneau admin : sujets et messages qui restent à recopier, recopie en cours ou dernière
export async function importState(db) {
	const E = etForum();
	if (!E) return { on: false };
	const r = await db.one(`SELECT COUNT(DISTINCT t.id) AS sujets, COUNT(f.id) AS messages FROM forum_threads t
		JOIN forum_posts f ON f.thread_id = t.id AND f.hidden = 0 AND f.etwin_id IS NULL WHERE t.etwin_id IS NULL AND t.hidden = 0`);
	const recopies = Number(await db.val('SELECT COUNT(*) FROM forum_threads WHERE etwin_import = 1 OR etwin_pending IS NOT NULL'));
	return { on: true, section: etSectionUrl(E), reste: { sujets: Number(r.sujets), messages: Number(r.messages) }, recopies, pace: PACE,
		job: imp && { ...imp, log: imp.log.slice(-15) } };
}
