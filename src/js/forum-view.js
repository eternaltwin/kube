// Forum de Kube, refait d'après les pages Muxxu archivées (muxxu.com/forum/14124, /forum/thread/…) : liste des sujets
// (table.nicetable) et sujets (ul.msg). En ligne sur le serveur, sinon dans ce navigateur. Monté par la page Forum (pages/forums.js)
// et, pour le forum privé d'un groupe (server/controllers/groupe-forum.mjs), dans l'onglet Forum de la page du groupe (pages/groupe.js) :
// même rendu, seules les données et les adresses changent.
import { isRegistered, loadWallet, sitePopup, formatTools, bindFormatTools, net, api, userPage, prefetch, go, landAt, current } from './site.js';
import { loadState, SMILEY_BAR, smileySrc, formatPost, previewPost, hasRolls, MDLINK_RE } from './save.js';
import { esc, fmtPts, pagesNav } from './text.js';
import { pseudoComplete } from './pseudos.js';

// paramètres de l'adresse : forums?t=sujet&p=page&new ; dans un groupe groupe?t=TAG&o=forum&s=sujet&fp=page&fnew
const params = G => G ? { TP: 's', PP: 'fp', NP: 'fnew' } : { TP: 't', PP: 'p', NP: 'new' };
// requêtes de la page lancées tout de suite (avant siteReady)
export function forumPrefetch(G = null) {
	const q = new URLSearchParams(location.search), { TP, PP, NP } = params(G), page = +q.get(PP) > 1 ? { page: +q.get(PP) } : {};
	if (q.has(NP)) return;
	if (G) prefetch(q.has(TP) ? 'group_topic' : 'group_forum', q.has(TP) ? { t: G, s: +q.get(TP) } : { t: G, ...page });
	else if (q.has(TP)) prefetch('forum_thread', { id: +q.get(TP) });
	else prefetch('forum_list', page);
}

// root : l'élément (classe forum) ; group : { tag, power } pour le forum d'un groupe (power : 2 chef, 1 adjoint, qui épinglent et effacent).
// Dans un groupe, on passe d'un sujet à l'autre sans recharger la page (pushState), le retour arrière du navigateur compris
export function mountForum(root, group = null) {
	const G = group ? group.tag : null, { TP, PP, NP } = params(G);
	let q = new URLSearchParams(location.search);
	const base = G ? `groupe?t=${encodeURIComponent(G)}&o=forum` : 'forums', at = extra => base + (G ? '&' : '?') + extra;
	const KEY = 'kube.mainforum';
	const me = isRegistered() && !loadWallet().guest ? loadWallet().pseudo : null;   // les visiteurs lisent sans écrire
	// forum relié à celui d'Eternaltwin (KUBE_ETWIN_FORUM, server/game/etforum.mjs) : les sujets sont ceux de la section Kube de son
	// forum, montrés ici comme les autres, et on y écrit d'ici (au nom de son compte Eternaltwin). etwin : adresse de la section là-bas
	const etwin = net.online && !G ? net.forumEt : null;
	const writer = me;
	// lien vers le même forum (ou le même sujet) sur eternaltwin.org. Les anciens sujets du site (archive) s'affichent comme avant,
	// sans étiquette (le cadenas seulement s'ils sont fermés) ; on y répond comme ailleurs, la suite s'écrit sur Eternaltwin
	const etLine = url => url ? `<li class="fetwin">Forum partagé avec Eternaltwin · <a href="${esc(url)}" target="_blank" rel="noopener">voir sur eternaltwin.org</a></li>` : '';
	// refus d'Eternaltwin (code etwin_login) : se reconnecter par Eternaltwin en acceptant l'écriture sur le forum, puis revenir ici
	const writeError = (err, back) => err.code === 'etwin_login'
		? sitePopup(`<p>${esc(err.message)}</p>`, [['Se reconnecter', () => { location.href = 'auth/etwin?back=' + encodeURIComponent(back); }], ['Annuler', null]])
		: sitePopup(`<p>${esc(err.message)}</p>`);
	// à la place des boutons d'écriture : il faut un vrai compte pour poster
	const guestNote = () => `<li class="veryright forumguest">${isRegistered() && loadWallet().guest
		? 'Vous jouez en visiteur : <a href="./#inscription">créez votre compte</a> (gratuit, votre partie est conservée) pour écrire sur le forum.'
		: '<a href="./#connexion">Connectez-vous</a> ou <a href="./#inscription">créez un compte</a> pour écrire sur le forum.'}</li>`;

	function load() {
		let f = null;
		try { f = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
		if (!f) {
			f = { nextId: 2, threads: [{ id: 1, sticky: true, title: 'Règles générales du forum', author: 'Modération', date: Date.now(), posts: [{
				author: 'Modération', date: Date.now(),
				text: RULES_TEXT }] }] };
			save(f);
		}
		// la FAQ est un message du forum, comme les autres sujets épinglés
		let faq = f.threads.find(t => t.faq);
		if (!faq) {
			faq = { id: f.nextId++, sticky: true, faq: true, title: 'FAQ du jeu', author: 'Modération', date: Date.now(), posts: [{ author: 'Modération', date: Date.now(), text: '' }] };
			f.threads.push(faq);
		}
		// la FAQ suit le jeu : on la remet à jour quand son texte change
		if (faq.v !== FAQ_V) { faq.v = FAQ_V; faq.posts[0].text = FAQ; save(f); }
		return f;
	}

	const RULES_TEXT = 'Bienvenue sur le forum de Kube !\n\nPrésentez vos constructions, posez vos questions, partagez vos trouvailles (kubes rares, téléporteurs, dolmens...).\nRestez courtois, pas de flood, et un sujet par question. Bon jeu :)';
	const FAQ_V = 5;
	const FAQ = `Bienvenue ! Voici les réponses aux questions qu'on nous pose le plus souvent.

	## Énergie
	**Je ne peux plus prendre ni poser de kubes ?**
	Votre énergie permet //125 kubes pris ou posés par jour//. Elle revient au maximum à minuit, ou tout de suite avec une **Eau Minérale Vital** (Boutique).

	## Coffres et mégakubes
	**Comment ouvrir un Coffre ?**
	Cliquez dessus avec la main : il se change en kube Sombre, Or, Ressort, Forum, Rubix ou Caisse.
	**Qu'est-ce qu'un mégakube ?**
	27 kubes identiques posés en cube de //3 × 3 × 3// se transforment : Or → Lumière, Améthyste → Brouillard, pierres précieuses → Ombre, Ombre ou Lumière → Téléports, Ressorts → 3 **Super Ressorts** (ils sautent deux fois plus haut). Et 27 Téléports vous **exilent** sur une zone louée 100 jours !

	## Explorer
	**À quoi servent les dolmens ?**
	Touchez un dolmen : les //5 × 5 zones// autour apparaissent sur votre carte.
	**Comment marchent les téléporteurs ?**
	Marchez sur un kube Téléport : vous partez vers le Téléport libre le mieux aligné avec votre regard.
	**Je me suis noyé !**
	On ne nage qu'une certaine distance (la jauge devient bleue). Le **Maillot de Bain Bekatlon** double cette distance, les **Palmes Kubéa** vous font nager plus vite.

	## Zones
	**Comment louer une zone ?**
	Une zone non habitée se loue si elle touche une zone publique ou une zone déjà louée. Le bouton **Louer** est dans le panneau, à droite du jeu.
	**Et les kubes béton ?**
	Ils ne se prennent que dans une zone louée. On ne les pose que //collés à un autre kube béton//, même dans sa zone : les ponts partent du béton des zones de départ.
	**Le forum de ma zone ?**
	Posez un **kube Forum** dans la zone, puis cliquez dessus dans le jeu.

	Pour tout le reste, l'aide du jeu est ici : aide :)`;
	function save(f) { try { localStorage.setItem(KEY, JSON.stringify(f)); } catch (e) { } }

	// « Kubiste, il y a 1 h 13 min » / « Hier à 16:01 » / « 05 juin »
	function when(t) {
		const d = Date.now() - t, dt = new Date(t), now = new Date();
		const hm = dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
		if (d < 60000) return "à l'instant";
		if (d < 3600000) return `il y a ${Math.floor(d / 60000)} min`;
		if (dt.toDateString() === now.toDateString()) return `il y a ${Math.floor(d / 3600000)} h ${Math.floor(d / 60000) % 60} min`;
		const y = new Date(now); y.setDate(now.getDate() - 1);
		if (dt.toDateString() === y.toDateString()) return `Hier à ${hm}`;
		if (d < 6 * 86400000) return `${dt.toLocaleDateString('fr-FR', { weekday: 'long' })} à ${hm}`;
		return dt.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: dt.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
	}
	const longDate = t => {
		const d = new Date(t);
		return d.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'short' }) + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
	};

	// en-tête : le bandeau du forum de Kube ; dans un groupe, sous sa bannière et ses onglets, juste le titre du sujet
	// forum d'un groupe : le même fil que le forum de Kube, « Forum du groupe » (lien vers la liste des sujets) › le sujet
	const head = extra => G ? `<div class="headforum gfcrumb"><ul class="titlesforum">${extra ? `<li><a href="${base}">Forum du groupe</a></li>
		<li class="last">${extra}</li>` : '<li class="last">Forum du groupe</li>'}</ul><span class="gfpriv">Privé : seuls les membres du groupe le lisent</span></div>` : `<div class="headforum">
		<ul class="titlesforum">
			<li class="rootforum"><a href="forums">Forums</a></li>
			<li class="${extra ? '' : 'last'}"><a href="forums"><img src="favicon.ico" alt="" width="16" height="16"> Kube</a></li>
			${extra ? `<li class="last">${extra}</li>` : ''}
		</ul>
		<img src="img/muxxu/forum.jpg" class="gameforum" alt="">
	</div>`;

	const smileyBar = id => formatTools(id, true) + `<div class="smileybar">${SMILEY_BAR
		.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" data-for="${id}" alt="">`).join('')}</div>`;
	// mentions : pseudos connus du sujet (aperçu)
	// before : texte du message qu'on modifie
	const bindSmileys = (mentions, before = '') => bindFormatTools(root, (v, again) => { findMentions(v, mentions, again); return dress(previewPost(v, true, true, true, before), mentions); }, 'forum', before) || root.querySelectorAll('.smileybar img').forEach(im => im.onclick = () => {
		const t = document.getElementById(im.dataset.for);
		const p = t.selectionStart ?? t.value.length;
		t.value = t.value.slice(0, p) + im.dataset.c + t.value.slice(p);
		t.focus();
	});
	// ce que le forum ajoute à la mise en forme d'un message, publié ou en aperçu : « ici : aide » mène à l'aide, et
	// @pseudo dans un message : lien vers la page du joueur (seulement les joueurs qui existent : mentions vient du serveur), en
	// jaune pour soi ; le reste du HTML (balises, attributs) n'est pas touché, ni le texte d'un lien (une adresse avec un @)
	const mentionIds = {};   // pseudo exact -> numéro du joueur (forum_thread), pour les liens vers les fiches
	const MENTION_RE = /(^|[^\p{L}\p{N}_@-])@([A-Za-z0-9À-ÖØ-öø-ÿ_-]{3,20})/gu;
	const dress = (html, known) => {
		let inLink = false;
		return html.split(/(<[^>]*>)/).map((s, i) => {
			if (i % 2) { if (/^<a[\s>]/i.test(s)) inLink = true; else if (/^<\/a>/i.test(s)) inLink = false; return s; }
			return inLink ? s : s.replace(/ici : aide\b/g, 'ici : <a href="aide">aide</a>').replace(MENTION_RE, (m, b, n) => {
				const p = known?.[n.toLowerCase()];
				return p ? `${b}<a class="mention${p === me ? ' me' : ''}" href="${userPage(p, mentionIds[p])}">@${esc(p)}</a>` : m;
			});
		}).join('');
	};
	// aperçu : les @pseudo pas encore vus dans le sujet sont cherchés sur le serveur après une courte pause, puis l'aperçu est refait
	const looked = new Set();
	let lookT = 0;
	function findMentions(text, known, again) {
		if (!known || !net.logged || !me) return;
		known[me.toLowerCase()] = me;
		clearTimeout(lookT);
		const names = [...new Set([...text.replace(MDLINK_RE, ' ').matchAll(MENTION_RE)].map(m => m[2].toLowerCase()))].slice(0, 10).filter(n => !known[n] && !looked.has(n));
		if (names.length) lookT = setTimeout(() => {
			names.forEach(n => looked.add(n));
			Promise.all(names.map(n => api('player_search', { q: n }).then(r => {
				const p = r.pseudos.find(x => x.toLowerCase() === n);
				if (p) known[n] = p;
				return !!p;
			}, () => { looked.delete(n); return false; }))).then(found => { if (found.includes(true)) again(); });
		}, 400);
	}

	// ------------------------------------------------------------------ données : serveur en ligne, navigateur en solo
	const isAdmin = net.online && !!loadWallet().admin;
	const RULES = { id: -1, sticky: true, title: 'Règles générales du forum', author: 'Modération', mod: true, posts: [{ id: 0, author: 'Modération', mod: true, date: 0, text: RULES_TEXT }] };
	const FAQ_T = { id: -2, sticky: true, faq: true, title: 'FAQ du jeu', author: 'Modération', mod: true, posts: [{ id: 0, author: 'Modération', mod: true, date: 0, text: FAQ }] };
	// message (ou sujet) de la modération : règles, FAQ, et messages écrits par un admin avec « Écrire en tant que Modération »
	// (en solo, les règles enregistrées dans le navigateur n'ont pas le drapeau : on les reconnaît à leur auteur)
	const isMod = p => !!p.mod || (!net.online && p.author === 'Modération');
	// case des admins sous la zone de texte : le message part au nom de « Modération » (étoile dorée, ni pseudo ni points)
	const modBox = () => isAdmin && !etwin && !G ? `<tr><th></th><td><label class="fasmod"><input type="checkbox" id="fmod"><img src="img/muxxu/forum/mode.gif" alt=""> Écrire en tant que Modération</label></td></tr>` : '';
	const modChecked = () => !!document.getElementById('fmod')?.checked;
	// forum d'un groupe : sujets épinglés (pinned) en tête, sans cadenas ; on y répond comme ailleurs
	const groupData = {
		faqId: 0,
		async list(page) {
			const r = await api('group_forum', { t: G, ...(page > 1 ? { page } : {}) });
			group.power = r.power;
			return { page: r.page, pages: r.pages, unread: 0, rows: r.threads };
		},
		async get(id) {
			try { const r = await api('group_topic', { t: G, s: id }); group.power = r.power; return { ...r.thread, posts: r.posts }; } catch (e) { return null; }
		},
		reply: (id, text) => api('group_post', { t: G, s: id, text }),
		create: (title, text, mod, poll) => api('group_topic_new', { t: G, title, text, ...(poll ? { poll } : {}) }).then(r => r.id),
		vote: (id, choices) => api('group_vote', { t: G, s: id, choices }).then(r => r.poll),
		del: (id, post) => api('group_post_delete', { t: G, id: post.id }),
		edit: (id, post, text, title) => api('group_post_edit', { t: G, id: post.id, text, title }),
		pin: (id, on) => api('group_topic_pin', { t: G, s: id, on: on ? 1 : 0 }),
		lock: (id, on) => api('group_topic_lock', { t: G, s: id, on: on ? 1 : 0 }),
	};
	const leader = () => !!group && group.power >= 1;   // chef ou adjoint du groupe (ou administrateur)
	const data = G ? groupData : net.online ? {
		faqId: -2,
		// une page de la liste (LIST_PAGE sujets, découpés par le serveur) ; les règles en tête de la première
		async list(page) {
			const r = await api('forum_list', page > 1 ? { page } : {}), pg = r.page || 1;
			return { page: pg, pages: r.pages || 1, unread: r.unreadThreads ?? r.threads.filter(t => t.unread).length, etwin: r.etwin || null,
				rows: pg > 1 ? r.threads : [{ ...RULES, replies: 0, last: { author: 'Modération', date: 0 } }, ...r.threads] };
		},
		async get(id) {
			if (id === -1) return RULES;
			if (id === -2) return FAQ_T;
			try { const r = await api('forum_thread', { id }); Object.assign(mentionIds, r.mentionIds); return { ...r.thread, posts: r.posts, mentions: r.mentions }; } catch (e) { return null; }
		},
		reply: (id, text, mod) => api('forum_reply', { id, text, ...(mod ? { mod: 1 } : {}) }),
		create: (title, text, mod, poll) => api('forum_new', { title, text, ...(mod ? { mod: 1 } : {}), ...(poll ? { poll } : {}) }).then(r => r.id),
		vote: (id, choices) => api('forum_vote', { id, choices }).then(r => r.poll),
		del: (id, post) => api('forum_delete', { id: post.id }),
		edit: (id, post, text, title) => api('forum_edit', { id: post.id, text, title }),
	} : {
		get faqId() { return load().threads.find(t => t.faq).id; },
		async list(page) {
			const all = load().threads.filter(t => !t.faq).map(t => ({ id: t.id, title: t.title, author: t.author, sticky: t.sticky, replies: t.posts.length - 1,
				last: { author: t.posts.at(-1).author, date: t.posts.at(-1).date } }))
				.sort((a, b) => (b.sticky - a.sticky) || (b.last.date - a.last.date));
			const pages = Math.max(1, Math.ceil(all.length / LIST_PAGE)), pg = Math.min(Math.max(1, page || 1), pages);
			return { page: pg, pages, unread: 0, rows: all.slice((pg - 1) * LIST_PAGE, pg * LIST_PAGE) };
		},
		async get(id) { const t = load().threads.find(x => x.id === id); return t && { ...t, posts: t.posts.map((p, i) => ({ ...p, id: i })) }; },
		async reply(id, text) { const f = load(); f.threads.find(x => x.id === id).posts.push({ author: me, date: Date.now(), text }); save(f); },
		async create(title, text) {
			const f = load(), id = f.nextId++;
			f.threads.push({ id, title, author: me, date: Date.now(), posts: [{ author: me, date: Date.now(), text }] });
			save(f);
			return id;
		},
		async edit(id, post, text, title) {
			const f = load(), t = f.threads.find(x => x.id === id), p = t.posts[post.id];
			p.text = text; p.edited = Date.now();
			if (title && post.id === 0) t.title = title;
			save(f);
		},
		async del(id, post) {
			const f = load(), t = f.threads.find(x => x.id === id);
			t.posts.splice(post.id, 1);
			if (!t.posts.length) f.threads = f.threads.filter(x => x.id !== id);
			save(f);
		},
	};

	// liste des sujets : LIST_PAGE par page (comme le serveur, FORUM_PAGE de server/controllers/forum.mjs et api/index.php),
	// les épinglés puis les plus récemment actifs ; « N sujets avec du nouveau » compte toutes les pages
	const LIST_PAGE = 30;
	async function list(page = 1) {
		let r;
		try { r = await data.list(page); } catch (e) { root.innerHTML = head() + `<p class="text">${esc(e.message)}</p>`; return; }
		const { rows, unread, page: pg, pages } = r;
		{ const u = new URL(location.href); if (pg > 1) u.searchParams.set(PP, pg); else u.searchParams.delete(PP); history.replaceState(null, '', u.pathname + u.search); }
		const nav = pagesNav(pg, pages, p => p > 1 ? at(`${PP}=${p}`) : base);
		root.innerHTML = head() + `
		<ul class="menuforum">
			${writer ? `<li class="veryright"><a href="${at(NP)}" class="buttongreen"><img src="img/muxxu/basic/fwrite.gif" alt=""> Nouveau sujet</a></li>` : guestNote()}
			${etLine(r.etwin)}
			${unread ? `<li class="freadall">${unread} sujet${unread > 1 ? 's' : ''} avec du nouveau · <a href="#" id="readall">Tout marquer comme lu</a></li>` : ''}
		</ul><div class="clear"></div>
		${nav}
		<table class="nicetable">
			<thead><tr><th class="forummainth"><span>Sujet</span></th><th class="forummesth"><span>Rép.</span></th>
				<th class="forumauthorth"><span>Auteur</span></th><th class="forumdateth"><span>Dernier message</span></th></tr></thead>
			<tbody>
			${rows.map(t => `<tr class="${t.sticky || t.pinned ? 'sticky' : t.unread === undefined ? 'treaded_false' : t.unread ? 'treaded_false unread' : 'treaded_true'}" data-t="${t.id}"${t.unread ? ' data-new="1"' : ''}>
					<td class="title">${t.sticky || t.closed ? '<img src="img/icons/locked.gif" alt=""> ' : ''}<a class="title" href="${at(TP + '=' + t.id)}${t.unread ? '#new' : ''}"> ${esc(t.title)}</a></td>
					<td class="msgcount">${t.replies}${t.unread ? ` <span class="fnew" title="${t.unread} message${t.unread > 1 ? 's' : ''} que vous n'avez pas encore lu${t.unread > 1 ? 's' : ''}">+${t.unread}</span>` : ''}</td>
					<td class="user">${isMod(t) || t.ext ? esc(t.author) : `<a href="${userPage(t.author, t.pid)}">${esc(t.author)}</a>`}</td>
					<td class="date">${esc(t.last.author)}${t.last.date ? ', ' + when(t.last.date) : ''}</td></tr>`).join('')}
			</tbody>
		</table>
		${nav}`;
		root.querySelectorAll('a.fpg').forEach(a => a.onclick = e => { e.preventDefault(); list(+a.dataset.p).then(() => window.scrollTo(0, 0)); });
		root.querySelectorAll('tr[data-t]').forEach(tr => tr.onclick = e => { if (!e.target.closest('a')) goTo(at(TP + '=' + tr.dataset.t) + (tr.dataset.new ? '#new' : '')); });
		const ra = document.getElementById('readall');
		if (ra) ra.onclick = e => { e.preventDefault(); api('forum_read_all').then(() => list(pg), err => sitePopup(`<p>${esc(err.message)}</p>`)); };
	}

	// un sujet
	// pages d'un sujet : 20 messages par page (liens : pagesNav de text.js)
	const PER_PAGE = 20;
	// page la plus loin lue de chaque sujet (dans ce navigateur, pour ce compte) : en revenant sur un sujet, on y retourne.
	// { sujet: [page, id du dernier message de cette page, 1 si cette page était la fin du sujet, date] } ; 300 sujets au plus
	const PAGES_KEY = 'kube.forum.pages.' + (G ? 'g.' : '') + (me || '');
	const readPages = () => { try { return JSON.parse(localStorage.getItem(PAGES_KEY)) || {}; } catch (e) { return {}; } };
	function notePage(id, pg, lastId, end) {
		const all = readPages();
		if (all[id] && all[id][0] > pg) return;   // seulement la page la plus loin (revenir en arrière ne compte pas)
		all[id] = [pg, lastId, end ? 1 : 0, Date.now()];
		const ids = Object.keys(all);
		if (ids.length > 300) ids.sort((a, b) => all[a][3] - all[b][3]).slice(0, ids.length - 300).forEach(k => delete all[k]);
		try { localStorage.setItem(PAGES_KEY, JSON.stringify(all)); } catch (e) { }
	}
	const pager = (id, pg, n) => pagesNav(pg, n, p => at(`${TP}=${id}&${PP}=${p}`));
	// page : numéro voulu (1 = première), 0 = celle du premier message nouveau (arrivée par #new), -1 = la dernière
	async function thread(id, page = +q.get(PP) || 0) {
		const t = await data.get(id);
		if (!t) { root.innerHTML = head() + '<p class="text">Ce sujet n\'existe pas (ou plus).</p>'; return; }
		const s = loadState();
		const second = p => p.points !== undefined ? fmtPts(p.points) : '';   // points de récompenses (1 point pour 10 jetons d'une récompense obtenue), staff compris
		// staff : étoile devant le pseudo, comme sur Muxxu (img/design/forum/) : dorée pour la modération (mode.gif, celle des
		// modérateurs de Muxxu), rouge pour un admin (admin.gif)
		const star = p => isMod(p) ? '<img class="staff" src="img/muxxu/forum/mode.gif" alt="moderator" title="Modération"> '
			: p.admin ? '<img class="staff" src="img/muxxu/forum/admin.gif" alt="admin" title="Admin"> ' : '';
		// pseudo : lien vers sa page ; « Modération » n'a pas de page (un admin voit au survol qui a écrit le message)
		// compte Eternaltwin qui n'a jamais joué à Kube (ext) : son profil là-bas
		const who = p => isMod(p) ? `<a class="user"${p.by ? ` title="Écrit par ${esc(p.by)}"` : ''}>${esc(p.author)}</a>`
			: p.ext ? (typeof p.ext === 'string' ? `<a class="user" href="${esc(p.ext)}" target="_blank" rel="noopener" title="Compte Eternaltwin">${esc(p.author)}</a>` : `<a class="user">${esc(p.author)}</a>`)
			: `<a class="user" href="${userPage(p.author, p.pid)}">${esc(p.author)}</a>`;
		const builtin = net.online ? id < 0 : !!(t.faq || (t.sticky && isMod(t)));
		const mine = p => !p.ext && !isMod(p) && p.author === me;
		// message du forum d'Eternaltwin (et) : ne s'efface pas d'ici ; son auteur peut le modifier tant que personne n'a répondu (last).
		// Ancien forum (forum relié) : ses messages ne s'effacent plus (sauf par l'admin), mais se modifient encore
		const canDel = p => !builtin && !p.et && ((mine(p) && !hasRolls(p.text) && !etwin) || isAdmin || (leader() && !hasRolls(p.text))) && (!t.sticky || isAdmin);
		const canEdit = p => p.et ? mine(p) && p.last && !p.imported && !hasRolls(p.text) && !t.closed
			: !builtin && ((mine(p) && !hasRolls(p.text)) || isAdmin) && (!t.sticky || isAdmin) && (!t.closed || (isAdmin && t.archive));
		const canReply = writer && !builtin && !t.closed && (!!etwin || !t.sticky || isAdmin);
		// messages des autres pas encore lus (en ligne : readUpTo vient du serveur, qui note le sujet comme lu)
		const isNew = p => t.readUpTo !== undefined && p.id > t.readUpTo && p.author !== me && !p.mine;
		const firstNew = t.posts.findIndex(isNew);
		const nPages = Math.max(1, Math.ceil(t.posts.length / PER_PAGE));
		// arrivé par une notification de mention (?m=message) : la page de ce message
		const target = page === 0 && q.has('m') ? t.posts.findIndex(p => p.id === +q.get('m')) : -1;
		// retour sur un sujet déjà lu (ni page demandée, ni mention) : la page la plus loin lue ; s'il avait lu jusqu'au bout, la page
		// du premier message arrivé depuis (la suivante quand sa dernière page était pleine)
		const back = page === 0 && target < 0 && !builtin ? readPages()[id] : null;
		const after = back && back[2] ? t.posts.findIndex(p => p.id > back[1]) : -1;
		const backPg = back ? Math.min(after >= 0 ? Math.floor(after / PER_PAGE) + 1 : back[0], nPages) : 0;
		const pg = page > 0 ? Math.min(page, nPages) : page < 0 ? nPages : target >= 0 ? Math.floor(target / PER_PAGE) + 1
			: backPg || (location.hash === '#new' && firstNew > 0 ? Math.floor(firstNew / PER_PAGE) + 1 : 1);
		const from = (pg - 1) * PER_PAGE, shown = t.posts.slice(from, from + PER_PAGE);
		if (!builtin && shown.length) notePage(id, pg, shown[shown.length - 1].id, from + shown.length >= t.posts.length);
		{ const u = new URL(location.href); u.searchParams.delete('m'); if (pg > 1) u.searchParams.set(PP, pg); else u.searchParams.delete(PP); history.replaceState(null, '', u.pathname + u.search + u.hash); }
		root.innerHTML = head(esc(t.title)) + `
		<ul class="menuforum">
			${G ? '' : `<li class="veryright"><a href="${base}" class="buttongreen">« Sujets</a></li>`}
			${G && leader() ? `<li class="nright"><a href="#" class="buttongreen" id="fpin">${t.pinned ? 'Détacher' : 'Épingler'}</a></li>
				<li class="nright"><a href="#" class="buttongreen" id="flock">${t.closed ? 'Déverrouiller' : 'Verrouiller'}</a></li>` : ''}
			${G && t.closed ? '<li class="nright fclosed"><img src="img/icons/locked.gif" alt=""> Sujet verrouillé</li>' : ''}
			${canReply ? `<li class="nright"><a href="#reply" class="buttongreen"><img src="img/muxxu/basic/fwrite.gif" alt=""> Répondre</a></li>` : (!me && !builtin && !t.sticky && !t.closed ? guestNote() : '')}
			${etLine(t.etwin)}
		</ul><div class="clear"></div>
		${t.poll ? `<div class="fpoll" id="fpoll"></div>` : ''}
		${pager(id, pg, nPages)}
		<ul class="msg">${shown.map((p, j) => { const i = from + j; return `${i === firstNew && i > 0 ? '<li class="fnewsep" id="new"><span>Nouveaux messages</span></li>' : ''}<li class="${i % 2 ? 'even' : ''}${isNew(p) ? ' newpost' : ''}${i === target ? ' ftarget' : ''}" id="fp${i}"><div class="msgcont"><div class="separator">
			<div class="header">
				<div class="avatar40"><div class="corneravatar40"></div><img src="${isMod(p) ? 'favicon.ico' : p.avatar ? esc(p.avatar) : 'img/muxxu/basic/avatar.gif'}" alt=""></div>
				<div class="writername"><div class="links"><p>${star(p)}${who(p)}</p></div>
					<p class="second">${second(p)}</p></div>
				<p class="date">${p.date ? longDate(p.date) : ''}${canDel(p) || canEdit(p) ? `<br><span class="postacts">${[canEdit(p) && `<a href="#" data-edit="${i}">modifier</a>`, canDel(p) && `<a href="#" data-del="${i}">effacer</a>`].filter(Boolean).join(' · ')}</span>` : ''}</p>
			</div>
			<div class="contentforum" id="post${i}">${dress(formatPost(p.text, !p.nogames, true, true), t.mentions)}${p.edited ? `<p class="editnote">Message modifié le ${longDate(p.edited)}</p>` : ''}</div>
			<div class="clear"></div>
		</div></div></li>`; }).join('')}</ul>
		${pager(id, pg, nPages)}
		${canReply ? `<a id="reply"></a><table class="maininfo forumreply"><tr><th>Votre réponse</th><td><textarea id="ftext" maxlength="2000"></textarea>${smileyBar('ftext')}</td></tr>
			${modBox()}<tr><th></th><td><a href="#" class="buttongreen" id="fsend">Envoyer</a></td></tr></table>` : ''}`;
		bindSmileys(t.mentions);
		pseudoComplete(document.getElementById('ftext'), 'mention');   // @ puis Tab : complète le pseudo
		if (target >= 0) landAt(() => document.getElementById('fp' + target)?.scrollIntoView({ block: 'center' }));
		root.querySelectorAll('a.fpg').forEach(a => a.onclick = e => { e.preventDefault(); thread(id, +a.dataset.p).then(() => window.scrollTo(0, 0)); });
		// arrivé depuis la liste par un sujet non lu : on va au premier nouveau message (sur sa page), le trait « Nouveaux messages »
		// au milieu de l'écran (2026-12-12 : collé en haut, on ne voyait plus du tout le message d'avant)
		if (location.hash === '#new') {
			history.replaceState(null, '', location.pathname + location.search);
			if (firstNew > 0 && document.getElementById('new')) landAt(() => document.getElementById('new').scrollIntoView({ block: 'center' }));
		}
		root.querySelectorAll('[data-del]').forEach(a => a.onclick = e => {
			e.preventDefault();
			sitePopup('<p>Effacer ce message ?</p>', [['Effacer', () => {
				data.del(id, t.posts[+a.dataset.del]).then(() => data.get(id)).then(t2 => { if (!t2) goTo(base); else thread(id, pg); },
					err => sitePopup(`<p>${esc(err.message)}</p>`));
			}], ['Annuler', null]]);
		});
		// modifier un message : le texte (et, pour le premier, le titre du sujet) remplace le message sur place
		root.querySelectorAll('[data-edit]').forEach(a => a.onclick = e => {
			e.preventDefault();
			const i = +a.dataset.edit, p = t.posts[i], box = document.getElementById('post' + i);
			if (box.querySelector('textarea')) return;
			box.innerHTML = `${i === 0 && !p.et && !etwin ? `<p><input class="field" id="etitle${i}" maxlength="60" style="width:400px" value="${esc(t.title)}"></p>` : ''}
				<textarea id="etext${i}" maxlength="2000" style="width:100%;height:120px">${esc(p.text)}</textarea>${smileyBar('etext' + i)}
				<p><a href="#" class="buttongreen" data-save style="display:inline-block;width:84px;min-width:0;padding:0;background-size:auto;vertical-align:middle">Enregistrer</a> <a href="#" data-cancel style="margin-left:12px">Annuler</a></p>`;
			bindSmileys(t.mentions, p.text);
			pseudoComplete(document.getElementById('etext' + i), 'mention');
			box.querySelector('[data-cancel]').onclick = ev => { ev.preventDefault(); thread(id, pg); };
			box.querySelector('[data-save]').onclick = ev => {
				ev.preventDefault();
				const text = document.getElementById('etext' + i).value.trim(), ti = document.getElementById('etitle' + i);
				if (!text) return;
				data.edit(id, p, text, ti ? ti.value.trim() : '').then(() => thread(id, pg), err => writeError(err, at(TP + '=' + id)));
			};
		});
		if (t.poll) showPoll(id, t.poll);
		const pin = document.getElementById('fpin');
		if (pin) pin.onclick = e => { e.preventDefault(); data.pin(id, !t.pinned).then(() => thread(id, pg), err => sitePopup(`<p>${esc(err.message)}</p>`)); };
		const lock = document.getElementById('flock');
		if (lock) lock.onclick = e => { e.preventDefault(); data.lock(id, !t.closed).then(() => thread(id, pg), err => sitePopup(`<p>${esc(err.message)}</p>`)); };
		const send = document.getElementById('fsend');
		let busy = false;
		if (send) send.onclick = e => {
			e.preventDefault();
			const text = document.getElementById('ftext').value.trim();
			if (!text || busy) return;
			busy = true;
			data.reply(id, text, modChecked()).then(() => thread(id, -1)).then(() => window.scrollTo(0, document.body.scrollHeight),
				err => { busy = false; writeError(err, at(TP + '=' + id)); });
		};
	}

	// sondage au-dessus du sujet : le formulaire de vote tant que le joueur n'a pas voté (ou qu'il change son vote), sinon les résultats
	const POLL_MAX = 10;
	function pollLeft(end) {
		const m = Math.round((end - Date.now()) / 60000);
		if (m < 60) return `${Math.max(1, m)} min`;
		if (m < 48 * 60) return `${Math.round(m / 60)} h`;
		return `${Math.round(m / 1440)} jours`;
	}
	function showPoll(id, poll, editing = false) {
		const box = document.getElementById('fpoll');
		const canVote = !!me && !poll.ended && (!poll.mine.length || editing);
		const status = poll.ended ? 'sondage terminé' : poll.ends ? `se termine dans ${pollLeft(poll.ends)}` : 'sans date de fin';
		const foot = `${poll.voters} votant${poll.voters > 1 ? 's' : ''} · ${status}`;
		let body;
		if (canVote) {
			const type = poll.multi ? 'checkbox' : 'radio';
			body = poll.options.map((o, i) => `<label><input type="${type}" name="fpv" value="${i}"${poll.mine.includes(i) ? ' checked' : ''}>${esc(o)}</label>`).join('')
				+ (poll.final ? '<p class="fphidden">Vote définitif : les résultats s\'affichent après votre vote.</p>' : '')
				+ `<div class="fpfoot"><a href="#" class="buttongreen" id="fpvote">Voter</a><span>${foot}${poll.multi ? ' · plusieurs réponses possibles' : ''}</span>`
				+ `${editing ? '<a href="#" id="fpcancel">annuler</a>' : ''}</div>`;
		} else if (poll.counts) {
			body = poll.options.map((o, i) => {
				const n = poll.counts[i], pc = poll.voters ? Math.round(n * 100 / poll.voters) : 0, mine = poll.mine.includes(i);
				return `<div class="fbar${mine ? ' me' : ''}"><i style="width:${pc}%"></i><span><b>${esc(o)}${mine ? ' ✔ votre vote' : ''}</b><span>${pc} % · ${n}</span></span></div>`;
			}).join('') + `<div class="fpfoot"><span>${foot}</span>${me && poll.mine.length && !poll.ended && !poll.final ? '<a href="#" id="fpchange">changer mon vote</a>' : ''}</div>`;
		} else body = `<p class="fphidden">Les résultats s'afficheront à la fin du sondage.</p><div class="fpfoot"><span>${foot}</span></div>`;
		box.innerHTML = `<h3>Sondage : ${esc(poll.question)}</h3>${body}`
			+ (!me && !poll.ended ? '<p class="fphidden">Connectez-vous pour voter.</p>' : '');
		const vote = document.getElementById('fpvote');
		if (vote) vote.onclick = e => {
			e.preventDefault();
			const choices = [...box.querySelectorAll('input[name=fpv]:checked')].map(c => +c.value);
			if (!choices.length) { sitePopup('<p>Choisissez une réponse.</p>'); return; }
			data.vote(id, choices).then(p => showPoll(id, p), err => sitePopup(`<p>${esc(err.message)}</p>`));
		};
		const change = document.getElementById('fpchange');
		if (change) change.onclick = e => { e.preventDefault(); showPoll(id, poll, true); };
		const cancel = document.getElementById('fpcancel');
		if (cancel) cancel.onclick = e => { e.preventDefault(); showPoll(id, poll); };
	}
	const pollForm = () => `<tr class="fpollnew"><th>Sondage</th><td>
		<label><input type="checkbox" id="fpon"> Ajouter un sondage</label>
		<div id="fpbox" hidden>
			<input class="field" id="fpq" maxlength="120" placeholder="Question">
			<div id="fpopts">${[1, 2, 3].map(i => `<input class="field" maxlength="80" placeholder="Réponse ${i}">`).join('')}</div>
			<a href="#" id="fpadd">+ ajouter une réponse</a> <small>(${POLL_MAX} au plus)</small>
			<p class="fpopts"><label><input type="checkbox" id="fpmulti"> Plusieurs choix possibles</label>
				<label>Fin : <select id="fpdays"><option value="7">dans 7 jours</option><option value="1">dans 1 jour</option><option value="30">dans 30 jours</option><option value="0">jamais</option></select></label>
				<label><input type="checkbox" id="fphide"> Résultats après avoir voté</label></p>
		</div></td></tr>`;
	function pollRead() {
		if (!document.getElementById('fpon')?.checked) return null;
		return {
			question: document.getElementById('fpq').value.trim(),
			options: [...document.querySelectorAll('#fpopts input')].map(i => i.value.trim()).filter(Boolean),
			multi: document.getElementById('fpmulti').checked, hide: document.getElementById('fphide').checked, days: +document.getElementById('fpdays').value,
		};
	}

	// nouveau sujet (sondage : en ligne seulement, forum de Kube et forums des groupes)
	function newThread() {
		if (!writer) { list(); return; }
		root.innerHTML = head('Nouveau sujet') + `
		<table class="maininfo forumreply"><tr><th>Titre</th><td><input class="field" id="ftitle" maxlength="60" style="width:400px"></td></tr>
			<tr><th>Message</th><td><textarea id="ftext" maxlength="2000"></textarea>${smileyBar('ftext')}</td></tr>
			${net.online ? pollForm() : ''}
			${modBox()}<tr><th></th><td><a href="#" class="buttongreen" id="fsend">Envoyer</a> <a href="${base}" style="margin-left:100px">Annuler</a></td></tr></table>`;
		bindSmileys(G ? undefined : {});
		pseudoComplete(document.getElementById('ftext'), 'mention');
		const on = document.getElementById('fpon');
		if (on) {
			on.onchange = () => { document.getElementById('fpbox').hidden = !on.checked; if (on.checked) document.getElementById('fpq').focus(); };
			document.getElementById('fpadd').onclick = e => {
				e.preventDefault();
				const opts = document.getElementById('fpopts'), n = opts.children.length;
				if (n >= POLL_MAX) return;
				opts.insertAdjacentHTML('beforeend', `<input class="field" maxlength="80" placeholder="Réponse ${n + 1}">`);
				opts.lastElementChild.focus();
				if (n + 1 >= POLL_MAX) e.target.hidden = true;
			};
		}
		let busy = false;
		document.getElementById('fsend').onclick = e => {
			e.preventDefault();
			const title = document.getElementById('ftitle').value.trim(), text = document.getElementById('ftext').value.trim(), poll = pollRead();
			if (!title || !text) { sitePopup('<p>Il faut un titre et un message.</p>'); return; }
			if (poll && !poll.question) { sitePopup('<p>Il faut une question pour le sondage.</p>'); return; }
			if (poll && poll.options.length < 2) { sitePopup('<p>Il faut au moins deux réponses pour le sondage.</p>'); return; }
			if (busy) return;
			busy = true;
			data.create(title, text, modChecked(), poll).then(id => goTo(at(TP + '=' + id)), err => { busy = false; writeError(err, base); });
		};
	}

	const show = () => Promise.resolve(q.has(TP) ? thread(+q.get(TP)) : q.has(NP) ? newThread() : list(+q.get(PP) || 1));
	// aller à une adresse du forum : forum de Kube, page suivante (nav.js) ; groupe, sur place (et en haut du forum s'il est plus haut)
	function goTo(url) {
		if (!G) { go(url); return; }
		history.pushState(null, '', url);
		q = new URLSearchParams(location.search);
		show().then(() => { if (root.getBoundingClientRect().top < 0) root.scrollIntoView(); });
	}
	if (G) {
		// liens vers le forum du groupe (sujets, Nouveau sujet, « Forum du groupe ») : sur place
		root.addEventListener('click', e => {
			const a = e.target.closest('a[href]'), h = a && a.getAttribute('href');
			if (e.defaultPrevented || !h || !h.startsWith(base) || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
			e.preventDefault();
			goTo(h);
		});
		current.onpop = () => {
			q = new URLSearchParams(location.search);
			if (root.isConnected && q.get('o') === 'forum') show(); else go(location.href);
		};
	}
	show();
}
