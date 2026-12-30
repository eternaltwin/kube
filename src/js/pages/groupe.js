// Page d'un groupe (groupe.html?t=TAG), à la façon des groupes de Muxxu : bannière et couleur du groupe, onglets Présentation
// (accueil et pages écrites par les membres, à gauche), Membres (rangs, titres, demandes d'entrée, invitations), Forum (membres
// seulement : le forum de Kube, js/forum-view.js, sous la bannière), Zones (droits donnés au groupe sur des zones louées), Journal (chefs, admins et adjoints) et Gérer
// le groupe (chef et admins du groupe).
// Serveur : server/controllers/groupes.mjs.
import { siteChrome, net, api, siteReady, prefetch, sitePopup, formatTools, bindFormatTools, userPage, go as visit, setGroupNews } from '../site.js';
import { ago } from '../notifs.js';
import { formatPost, SMILEY_BAR, smileySrc } from '../save.js';
import { esc, dateTime } from '../text.js';
import { forumPrefetch, mountForum } from '../forum-view.js';

const q = new URLSearchParams(location.search);
const tag = (q.get('t') || '').toUpperCase();
let tab = ['membres', 'forum', 'zones', 'journal', 'gerer'].includes(q.get('o')) ? q.get('o') : 'pres';
let pageId = +q.get('p') || 0;
let editing = null;   // 'home', 'new' ou l'id de la page en cours d'écriture
const CHEF = 2, ADJ = 1;
// images envoyées par le chef (server/controllers/groupes.mjs, IMAGES) : recadrées dans le navigateur ; size : longueur en base64 au plus
const IMAGES = { banners: { w: 880, h: 130, size: 260000, key: 'photo', url: 'banner' }, logos: { w: 128, h: 128, size: 78000, key: 'logo', url: 'logo' } };
const RANK = ['<span class="grank">Membre</span>', '<span class="grank adj">Adjoint</span>', '<span class="grank chef">Chef</span>'];
const rankHtml = m => m.admin ? '<span class="grank gadm">Admin</span>' : RANK[m.rank];
const level = m => m.rank === CHEF ? 3 : m.admin ? 2 : m.rank;   // 0 membre, 1 adjoint, 2 admin, 3 chef : on n'agit que sur un échelon plus bas (le serveur le vérifie)
const chefs = () => R.members.filter(m => m.rank === CHEF);   // un ou plusieurs
const ENTRY = ['Sur demande, validée par le chef ou un adjoint', 'Sur invitation seulement', 'Ouverte à tous'];
const day = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const longDay = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fmt = t => formatPost(t, false, true, true);
// zone de texte avec la mise en forme, les smileys et l'aperçu du forum
const editorHtml = (id, value = '') => `<textarea id="${id}" class="gtextarea" maxlength="8000">${esc(value)}</textarea>
	${formatTools(id, false, true)}<div class="smileybar">${SMILEY_BAR.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" data-for="${id}" alt="">`).join('')}</div>`;
function bindEditor(root, preview) {
	bindFormatTools(root, preview);
	root.querySelectorAll('.smileybar img').forEach(im => im.onclick = () => {
		const ta = document.getElementById(im.dataset.for), c = im.dataset.c, p = ta.selectionStart ?? ta.value.length;
		ta.value = ta.value.slice(0, p) + c + ta.value.slice(ta.selectionEnd ?? p);
		ta.focus();
		ta.setSelectionRange(p + c.length, p + c.length);
	});
}

const oops = e => sitePopup(`<p>${esc(e.message)}</p>`);
const avatar = a => a ? esc(a) : 'img/muxxu/basic/avatar.gif';

prefetch('group', { t: tag, ...(pageId ? { p: pageId } : {}) });
if (tab === 'forum') forumPrefetch(tag);
await siteReady;
siteChrome({ active: 'groupes' });
const box = document.getElementById('content');
let R = null, myPhotos = null;

async function load() {
	try { R = await api('group', { t: tag, ...(pageId ? { p: pageId } : {}) }); }
	catch (e) { box.innerHTML = `<p class="text">${esc(e.message)}</p><p><a href="groupes" class="button">Tous les groupes</a></p>`; return; }
	document.title = `Kube - ${R.group.name}`;
	if (tab === 'zones' && !R.zones) tab = 'pres';
	if (tab === 'gerer' && R.power < CHEF) tab = 'pres';
	if (tab === 'journal' && R.rank < ADJ) tab = 'pres';
	if (R.groupNews !== undefined) setGroupNews(R.groupNews, R.groupNewsIn);
	draw();
}
const forumOn = () => R.rank >= 0 || R.power >= CHEF;   // membres, et administrateurs (pouvoir du chef sans être membre)
const go = (t, p = pageId) => {
	tab = t; pageId = p; editing = null;
	const u = new URLSearchParams({ t: tag });
	if (t !== 'pres') u.set('o', t);
	if (t === 'pres' && p) u.set('p', p);
	history.replaceState(null, '', 'groupe?' + u);
	return load();
};

function draw() {
	const g = R.group, member = R.rank >= 0;
	const count = k => k !== tab && R.news?.[k] ? `<span class="gcnt">${R.news[k] > 99 ? '99+' : R.news[k]}</span>` : '';   // du nouveau dans l'onglet (pas celui ouvert)
	const tabs = [['pres', 'Présentation', 'home.gif'], ['membres', `Membres (${g.n}/${g.slots})`, 'membres.gif'],
		...(forumOn() ? [['forum', 'Forum' + count('forum'), 'forum.gif']] : []),
		...(R.zones ? [['zones', 'Zones', 'map.gif']] : []), ...(R.rank >= ADJ ? [['journal', 'Journal' + count('journal'), 'tuto.gif']] : []), ...(R.power >= CHEF ? [['gerer', 'Gérer le groupe', 'gerer.gif']] : [])];
	const y = scrollY, prevH = document.getElementById('gbody')?.offsetHeight || 0;   // la page ne bouge pas en changeant d'onglet (plus bas)
	box.innerHTML = `<div class="gwrap" style="--gc:${esc(g.color)};${themeVars(g.theme)}">
		<div class="gbanner${g.banner ? '' : ' gnob'}" style="${g.banner ? `background-image:url('${esc(g.banner)}')` : `background-image:url('img/accueil/${g.id % 6 + 1}.jpg')`}">
			<span class="gtagbig">${esc(g.tag)}</span>
			<div class="gb">${g.logo ? `<img class="glogo" src="${esc(g.logo)}" alt="">` : ''}<h1>${esc(g.name)}</h1><small>${g.desc ? esc(g.desc) + ' · ' : ''}créé le ${longDay(g.created)} · ${g.n} membre${g.n > 1 ? 's' : ''}</small></div></div>
		<div class="gtabs">${tabs.map(([k, l, i]) => `<a href="#" data-tab="${k}"${k === tab ? ' class="on"' : ''}><img src="img/icons/${i}" alt="">${l}</a>`).join('')}
			<a href="groupes" class="gback">Tous les groupes</a></div>
		<div id="gbody"></div></div>`;
	// onglet : le clic ne place pas le curseur de texte (navigation au curseur, F7), et la page redessinée n'en garde aucun
	box.querySelectorAll('[data-tab]').forEach(a => { a.onmousedown = e => e.preventDefault(); a.onclick = e => { e.preventDefault(); go(a.dataset.tab, 0); }; });
	document.getSelection()?.removeAllRanges();
	const body = document.getElementById('gbody');
	if (tab === 'forum' && !forumOn()) tab = 'pres';
	({ pres: presTab, membres: membersTab, forum: forumTab, zones: zonesTab, journal: journalTab, gerer: manageTab })[tab](body, g, member);
	// onglet plus court (ou forum qui se charge) : juste assez de place dessous pour rester où l'on était, au lieu de remonter
	// (la plus petite hauteur qui suffit, cherchée entre la sienne et celle de l'onglet d'avant : la page a une hauteur minimale)
	const fits = h => { body.style.minHeight = h + 'px'; return y + innerHeight <= document.documentElement.scrollHeight; };
	if (y && y + innerHeight > document.documentElement.scrollHeight && prevH > body.offsetHeight && fits(prevH)) {
		let lo = body.offsetHeight, hi = prevH;
		while (hi - lo > 2) { const mid = (lo + hi) >> 1; if (fits(mid)) hi = mid; else lo = mid; }
		fits(hi);
	}
	if (scrollY !== y) scrollTo(0, y);
}

// ------------------------------------------------------------------ Forum : celui de Kube (sujets, messages), privé au groupe
function forumTab(body, g) {
	body.innerHTML = '<div class="forum gforum"></div>';
	mountForum(body.firstChild, { tag: g.tag, power: R.power });
}

// ------------------------------------------------------------------ Présentation : accueil et pages
function presTab(body, g, member) {
	const pg = pageId && R.page;
	const canNew = (member || R.power >= CHEF) && (g.pages || R.power >= ADJ) && R.pages.length < R.max.pages;
	const canEdit = pg ? R.power >= ADJ || (member && pg.authorId === R.me) : R.power >= ADJ;
	body.innerHTML = `<div class="gcols">
		<div class="gpages"><a href="#" data-p="0"${!pg && editing !== 'new' ? ' class="on"' : ''}>Accueil</a>
			${R.pages.map(p => `<a href="#" data-p="${p.id}"${pg && pg.id === p.id ? ' class="on"' : ''}>${esc(p.title)}</a>`).join('')}
			${canNew ? `<a href="#" class="gadd${editing === 'new' ? ' on' : ''}" id="pnew">+ Écrire une page</a>` : ''}</div>
		<div class="gpage" id="gpage"></div></div>`;
	body.querySelectorAll('[data-p]').forEach(a => a.onclick = e => { e.preventDefault(); go('pres', +a.dataset.p); });
	const nw = document.getElementById('pnew');
	if (nw) nw.onclick = e => { e.preventDefault(); pageId = 0; editing = 'new'; draw(); };
	const box2 = document.getElementById('gpage');
	if (editing) return editor(box2, g);
	if (pageId && !pg) { box2.innerHTML = '<p>Cette page n\'existe plus.</p>'; return; }
	box2.innerHTML = `<h2>${pg ? esc(pg.title) : 'Présentation'}</h2>
		${pg ? `<p class="gby">par ${esc(pg.author || '?')} · ${longDay(pg.date)}</p>` : ''}
		<div class="gtext">${(pg ? pg.body : g.home) ? fmt(pg ? pg.body : g.home) : `<p><i>${pg ? 'Page vide.' : 'Le groupe n\'a pas encore écrit sa présentation.'}</i></p>`}</div>
		${canEdit ? `<p class="gedit"><a href="#" class="button" id="pedit">Modifier</a></p>` : ''}
		${!pg ? joinBox(g, member) : ''}`;
	const ed = document.getElementById('pedit');
	if (ed) ed.onclick = e => { e.preventDefault(); editing = pg ? pg.id : 'home'; draw(); };
	bindJoin();
}
function editor(el, g) {
	const pg = typeof editing === 'number' ? R.page : null, home = editing === 'home';
	el.innerHTML = `<h2>${home ? 'Modifier la présentation' : pg ? 'Modifier la page' : 'Nouvelle page'}</h2>
		${home ? '' : `<p><input class="field" id="ptitle" maxlength="40" placeholder="Titre de la page (ex. : Ma boutique)" value="${esc(pg ? pg.title : '')}" style="width:100%"></p>`}
		${editorHtml('pbody', home ? g.home : pg ? pg.body : '')}
		<p class="gedit"><a href="#" class="button" id="psave">Enregistrer</a> <a href="#" class="button" id="pcancel">Annuler</a>
			${pg ? '<a href="#" class="button gdanger" id="pdel">Effacer la page</a>' : ''}</p>`;
	bindEditor(el, fmt);
	document.getElementById('pcancel').onclick = e => { e.preventDefault(); editing = null; draw(); };
	document.getElementById('psave').onclick = e => {
		e.preventDefault();
		const text = document.getElementById('pbody').value;
		(home ? api('group_home', { g: g.id, body: text })
			: api('group_page_save', { g: g.id, p: pg ? pg.id : 0, title: document.getElementById('ptitle').value, body: text }))
			.then(r => go('pres', home ? 0 : r.p), oops);
	};
	const del = document.getElementById('pdel');
	if (del) del.onclick = e => {
		e.preventDefault();
		sitePopup(`<p>Effacer la page <b>${esc(pg.title)}</b> ? Elle disparaît pour tout le monde.</p>`,
			[['Effacer', () => { api('group_page_delete', { g: g.id, p: pg.id }).then(() => go('pres', 0), oops); }], ['Annuler', null]]);
	};
}
// en bas de la présentation : entrer dans le groupe (ou le quitter)
function joinBox(g, member) {
	if (!net.logged) return '';
	if (member) return `<p class="gleave"><a href="#" id="gleave">Quitter le groupe</a></p>`;
	if (R.guest) return '<div class="gjoin">Créez votre compte (gratuit, votre partie est conservée) pour rejoindre ce groupe.</div>';
	if (R.full) return `<div class="gjoin">${R.full > 1 ? `Vous faites déjà partie de ${R.full} groupes, le maximum. Quittez-en un pour rejoindre celui-ci.` : 'Vous faites déjà partie d\'un groupe : on n\'en a qu\'un. Quittez le vôtre pour rejoindre celui-ci.'}
		${R.asked ? `<p><a href="#" id="gno">${R.asked === 'invite' ? 'Refuser l\'invitation' : 'Retirer ma demande'}</a></p>` : ''}</div>`;
	if (R.asked === 'invite') return `<div class="gjoin"><b>Vous êtes invité dans ce groupe !</b>
		<p><a href="#" class="button" id="gyes">Accepter</a> <a href="#" class="button" id="gno">Refuser</a></p></div>`;
	if (R.asked === 'ask') return '<div class="gjoin"><b>Votre demande est envoyée.</b> Le chef ou un adjoint va la lire. <a href="#" id="gno">Retirer ma demande</a></div>';
	if (g.entry === 1) return '<div class="gjoin">On entre dans ce groupe <b>sur invitation</b> : demandez à son chef ou à un adjoint.</div>';
	if (g.entry === 2) return '<div class="gjoin"><b>Ce groupe est ouvert à tous.</b> <p><a href="#" class="button" id="gyes">Rejoindre le groupe</a></p></div>';
	return `<div class="gjoin"><b>Vous voulez rejoindre ce groupe ?</b> Votre demande sera lue par le chef ou un adjoint.
		<textarea id="gask" maxlength="200" placeholder="Quelques mots pour vous présenter (facultatif)"></textarea>
		<a href="#" class="button" id="gyes">Demander à rejoindre</a></div>`;
}
function bindJoin() {
	const g = R.group, on = (id, fn) => { const a = document.getElementById(id); if (a) a.onclick = e => { e.preventDefault(); fn(); }; };
	on('gyes', () => api('group_join', { g: g.id, text: document.getElementById('gask')?.value || '' }).then(r => {
		if (r.asked) sitePopup('<p>Demande envoyée : le chef ou un adjoint du groupe va la lire.</p>');
		load();
	}, oops));
	on('gno', () => api('group_decline', { g: g.id }).then(load, oops));
	on('gleave', () => sitePopup(`<p>Quitter le groupe <b>${esc(g.name)}</b> ?${R.rank !== CHEF ? '' : chefs().length > 1 ? '<br>Vous ne serez plus chef ; les autres chefs gardent le groupe.' : g.n === 1 ? '<br>Vous en êtes le seul membre : <b>le groupe sera dissous</b>.' : R.members[1]?.admin ? `<br><b>${esc(R.members[1].pseudo)}</b>, le plus ancien admin, en deviendra le chef.` : ''}</p>`,
		[['Quitter', () => { api('group_leave', { g: g.id, n: g.n }).then(r => { if (r.dissolved) visit('groupes'); else load(); }, oops); }], ['Annuler', null]]));
}

// ------------------------------------------------------------------ Membres
function membersTab(body, g, member) {
	const P = R.power, L = net.me?.admin ? 3 : level(R);   // administrateur du site : comme le chef
	const acts = m => {
		const out = [], below = level(m) < L, self = m.id === R.me, set = (v, adm, l) => `<a href="#" data-rank="${m.id}" data-v="${v}" data-adm="${adm}">${l}</a>`;
		if (P >= CHEF && m.rank < CHEF && (below || self)) {
			if (m.admin) out.push(set(1, 0, self ? 'ne plus être admin' : 'rendre adjoint'));
			else out.push(set(1, 1, 'nommer admin'), m.rank ? set(0, 0, 'rendre membre') : set(1, 0, 'nommer adjoint'));
		}
		if (R.rank === CHEF && m.rank < CHEF) out.unshift(`<a href="#" data-chef="${m.id}">nommer chef</a>`);
		if (P >= ADJ && (below || self)) out.push(`<a href="#" data-title="${m.id}">titre</a>`);
		if (P >= ADJ && below && !self) out.push(`<a href="#" data-kick="${m.id}" class="gred">exclure</a>`);
		return out.join(' · ');
	};
	const asks = (R.asks || []).filter(a => !a.invite), invites = (R.asks || []).filter(a => a.invite);
	body.innerHTML = `<table class="table gtable gmembers"><tr><th>Nom</th><th>Titre</th><th>Rang</th><th>Entré le</th>${P >= ADJ ? '<th></th>' : ''}</tr>
		${asks.map(a => `<tr class="gask"><td class="gname"><img class="av" src="${avatar(a.avatar)}" alt=""><a href="${userPage(a.pseudo, a.id)}">${esc(a.pseudo)}</a></td>
			<td colspan="2" class="gl">${a.text ? `<i>« ${esc(a.text)} »</i>` : '<i>demande à entrer</i>'}</td><td>${day(a.date)}</td>
			<td><a href="#" class="button" data-ok="${a.id}">Accepter</a> <a href="#" data-ko="${a.id}" class="gred">refuser</a></td></tr>`).join('')}
		${R.members.map(m => `<tr${m.id === R.me ? ' class="me"' : ''}><td class="gname"><img class="av" src="${avatar(m.avatar)}" alt=""><a href="${userPage(m.pseudo, m.id)}"><b>${esc(m.pseudo)}</b></a></td>
			<td class="gtitre">${esc(m.title)}</td><td>${rankHtml(m)}</td><td>${day(m.date)}</td>${P >= ADJ ? `<td class="gacts">${acts(m)}</td>` : ''}</tr>`).join('')}
		${P >= ADJ ? `<tr><td class="gl"><input id="ginv" maxlength="20" placeholder="Pseudo du joueur" style="width:130px" autocomplete="off"></td>
			<td colspan="3" class="gl"><small>Inviter un joueur : il doit accepter.</small></td><td><a href="#" class="button" id="ginvite">Inviter</a></td></tr>` : ''}</table>
		${invites.length ? `<p class="gcount">Invitations en attente : ${invites.map(a => `<b>${esc(a.pseudo)}</b>${a.by ? ` (par ${esc(a.by)})` : ''} · <a href="#" data-ko="${a.id}">annuler</a>`).join(' ; ')}</p>` : ''}
		<p class="gcount">${g.n} membre${g.n > 1 ? 's' : ''} sur ${g.slots} places${g.n >= g.slots ? ' : le groupe est complet' : ''}.${P >= CHEF && g.slots < R.max.slots ? ' Le chef et les admins achètent d\'autres places dans « Gérer le groupe ».' : ''}</p>
		${P >= ADJ ? '<p class="gnote">Le chef et les admins nomment les adjoints et d\'autres admins, et gèrent tout le groupe ; seul un chef retire ou exclut un admin, nomme un autre chef, passe la main et dissout le groupe (à plusieurs chefs : avec l\'accord de tous). Les adjoints aussi invitent, acceptent les demandes, excluent les membres et donnent les titres (25 caractères).</p>' : ''}
		${member ? '<p class="gleave"><a href="#" id="gleave">Quitter le groupe</a></p>' : ''}`;
	const one = (sel, fn) => body.querySelectorAll(sel).forEach(a => a.onclick = e => { e.preventDefault(); fn(a); });
	one('[data-ok]', a => api('group_decide', { g: g.id, pid: +a.dataset.ok, yes: 1 }).then(load, oops));
	one('[data-ko]', a => api('group_decide', { g: g.id, pid: +a.dataset.ko, yes: 0 }).then(load, oops));
	one('[data-rank]', a => {
		const m = R.members.find(x => x.id === +a.dataset.rank), adm = +a.dataset.adm;
		const send = () => { api('group_member', { g: g.id, pid: m.id, rank: +a.dataset.v, admin: adm }).then(load, oops); };
		if (adm) sitePopup(`<p>Nommer <b>${esc(m.pseudo)}</b> admin du groupe ?</p><p>Un admin a les pouvoirs du chef (réglages, images, pages, places, membres, forum), sauf dissoudre le groupe et passer la main. Seul le chef peut ensuite le retirer.</p>`,
			[['Nommer admin', send], ['Annuler', null]]);
		else if (m.id === R.me) sitePopup('<p>Ne plus être admin de ce groupe ? Vous resterez adjoint.</p>', [['Ne plus être admin', send], ['Annuler', null]]);
		else send();
	});
	one('[data-chef]', a => {
		const m = R.members.find(x => x.id === +a.dataset.chef);
		sitePopup(`<p>Nommer <b>${esc(m.pseudo)}</b> chef du groupe, comme vous ?</p><p><b>Vous ne pourrez pas le lui retirer</b>, ni l'exclure : il quitte sa place seulement s'il le veut. Dissoudre le groupe demandera l'accord de tous les chefs.</p>`,
			[['Nommer chef', () => { api('group_chef', { g: g.id, pid: m.id }).then(load, oops); }], ['Annuler', null]]);
	});
	one('[data-kick]', a => {
		const m = R.members.find(x => x.id === +a.dataset.kick);
		sitePopup(`<p>Exclure <b>${esc(m.pseudo)}</b> du groupe ?</p>`, [['Exclure', () => { api('group_member', { g: g.id, pid: m.id, kick: 1 }).then(load, oops); }], ['Annuler', null]]);
	});
	one('[data-title]', a => {
		const m = R.members.find(x => x.id === +a.dataset.title);
		sitePopup(`<p>Titre de <b>${esc(m.pseudo)}</b> dans le groupe :</p><p><input class="field" id="gtitle" maxlength="25" value="${esc(m.title)}" placeholder="Banquier, Chef de chantier…"></p>`,
			[['Enregistrer', () => { api('group_member', { g: g.id, pid: m.id, title: document.getElementById('gtitle').value }).then(load, oops); }], ['Annuler', null]]);
		document.getElementById('gtitle')?.focus();
	});
	const inv = document.getElementById('ginvite');
	if (inv) {
		const send = () => api('group_invite', { g: g.id, pseudo: document.getElementById('ginv').value })
			.then(r => { sitePopup(r.joined ? `<p><b>${esc(r.joined)}</b> avait demandé à entrer : le voici membre du groupe.</p>` : `<p>Invitation envoyée à <b>${esc(r.invited)}</b>.</p>`); load(); }, oops);
		inv.onclick = e => { e.preventDefault(); send(); };
		document.getElementById('ginv').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
	}
	bindJoin();
}

// ------------------------------------------------------------------ Zones ouvertes au groupe
function zonesTab(body) {
	const ok = v => v ? '✔' : '–';
	body.innerHTML = (R.zones.length ? `<table class="table gtable"><tr><th>Zone</th><th>Locataire</th><th>Poser</th><th>Prendre</th><th>Dormir</th><th>Gérer</th></tr>
		${R.zones.map(z => `<tr><td class="gl">${z.name ? `<b>${esc(z.name)}</b> ` : ''}[${z.zx}][${z.zy}]</td><td>${esc(z.owner)}</td><td>${ok(z.put)}</td><td>${ok(z.take)}</td><td>${ok(z.sleep)}</td><td>${z.manage ? `<a href="louer?zx=${z.zx}&zy=${z.zy}" class="gman" title="Gérer cette zone : sa page de location">✔ Gérer</a>` : ok(false)}</td></tr>`).join('')}</table>`
		: '<p class="text">Aucune zone n\'est encore ouverte au groupe.</p>')
		+ `<p class="gnote">Le locataire d'une zone l'ouvre au groupe depuis sa page de location (dans le jeu : la zone, puis « Gérer »), ligne de son groupe, sous les joueurs.
		Tous les membres reçoivent alors ces droits, même ceux qui entreront plus tard ; la ligne d'un joueur passe avant celle de son groupe.</p>`;
}

// ------------------------------------------------------------------ Journal : ce qui s'est passé dans le groupe (chefs, admins et adjoints)
const player = (n, id) => `<a href="${userPage(n, id)}">${esc(n)}</a>`;
function journalLine(it) {
	const who = it.actor ? player(it.actor, it.actorId) : '', him = it.target ? player(it.target, it.targetId) : '';
	const text = esc(it.text || ''), was = esc(it.was || ''), link = o => it.ref ? `<a href="groupe?t=${encodeURIComponent(tag)}&${o}=${it.ref}">${text}</a>` : `« ${text} »`;
	const topic = link('o=forum&s'), page = link('p'), of = it.target ? ` de ${him}` : '', dot = c => `<i class="gdot" style="background:${esc(c)}"></i>`;
	const entry = ['sur demande', 'sur invitation', 'ouverte à tous'], z = `<b>[${it.zx}][${it.zy}]</b>${it.zone ? ' ' + esc(it.zone) : ''}`;
	switch (it.kind) {
		case 'topic': return ['forum.gif', `${who} a ouvert le sujet ${topic}`];
		case 'msg': return ['forum.gif', `${who} a répondu dans le sujet ${topic}`];
		case 'page': return ['home.gif', `${who} a écrit la page ${page}`];
		case 'join': return ['membres.gif', `${who} est entré dans le groupe${him ? ` (accepté par ${him})` : ''}`];
		case 'leave': return ['membres.gif', `${who} a quitté le groupe`];
		case 'kick': return ['membres.gif', `${him} a été exclu du groupe par ${who}`];
		case 'chef': return ['membres.gif', `${him} est maintenant chef du groupe${who ? ` (nommé par ${who})` : ''}`];
		case 'chefend': return ['membres.gif', `${who} n'est plus chef du groupe`];
		// administration du groupe
		case 'create': return ['membres.gif', `${who} a créé le groupe « ${text} »`];
		case 'invite': return ['membres.gif', `${who} a invité ${him}`];
		case 'uninvite': return ['membres.gif', `${who} a annulé l'invitation de ${him}`];
		case 'askno': return ['membres.gif', `${who} a refusé la demande de ${him}`];
		case 'rank': return ['membres.gif', it.targetId === it.actorId ? `${who} passe de ${was} à ${text}` : `${who} a changé le rang de ${him} : ${was} → <b>${text}</b>`];
		case 'title': return ['membres.gif', `${who} a ${it.targetId === it.actorId ? text ? `pris le titre « ${text} »` : 'retiré son titre' : text ? `donné le titre « ${text} » à ${him}` : `retiré le titre de ${him}`}${was ? ` (avant : « ${was} »)` : ''}`];
		case 'diss': return ['gerer.gif', `${who} ${text ? 'demande la dissolution du groupe' : 'est d\'accord pour dissoudre le groupe'}`];
		case 'dissback': return ['gerer.gif', `${who} n'est plus d'accord pour dissoudre le groupe`];
		case 'dissno': return ['gerer.gif', `${who} a refusé la dissolution du groupe`];
		case 'name': return ['gerer.gif', `${who} a changé le nom du groupe : « ${was} » → <b>« ${text} »</b>`];
		case 'tag': return ['gerer.gif', `${who} a changé le tag du groupe : [${was}] → <b>[${text}]</b>`];
		case 'desc': return ['gerer.gif', text ? `${who} a changé la description du groupe` : `${who} a retiré la description du groupe`];
		case 'color': return ['gerer.gif', `${who} a changé la couleur du groupe : ${dot(it.was)} → ${dot(it.text)}`];
		case 'theme': return ['gerer.gif', `${who} a changé les couleurs de la page : ${was} → <b>${text}</b>`];
		case 'entry': return ['gerer.gif', `${who} a changé l'entrée dans le groupe : ${entry[it.was] || ''} → <b>${entry[it.text] || ''}</b>`];
		case 'pages': return ['gerer.gif', `${who} ${it.text === '1' ? 'permet aux' : 'ne permet plus aux'} membres d'écrire des pages`];
		case 'banner': return ['gerer.gif', `${who} a ${text ? 'changé' : 'retiré'} la bannière du groupe`];
		case 'logo': return ['gerer.gif', `${who} a ${text ? 'changé' : 'retiré'} l'image du groupe`];
		case 'slot': return ['gerer.gif', `${who} a acheté une place : le groupe en a maintenant ${text}`];
		case 'home': return ['home.gif', `${who} a modifié la présentation du groupe`];
		case 'pageedit': return ['home.gif', `${who} a modifié la page ${page}${was ? ` (avant : « ${was} »)` : ''}`];
		case 'pagedel': return ['home.gif', `${who} a effacé la page « ${text} »${of}`];
		case 'pin': return ['forum.gif', `${who} a épinglé le sujet ${topic}`];
		case 'unpin': return ['forum.gif', `${who} n'épingle plus le sujet ${topic}`];
		case 'lock': return ['locked.gif', `${who} a verrouillé le sujet ${topic}`];
		case 'unlock': return ['forum.gif', `${who} a rouvert le sujet ${topic}`];
		case 'postedit': return ['forum.gif', `${who} a modifié un message${of} dans le sujet ${topic}`];
		case 'postdel': return ['forum.gif', `${who} a effacé un message${of} dans le sujet ${topic}`];
		case 'topicdel': return ['forum.gif', `${who} a effacé le sujet « ${text} »${of}`];
		case 'zone': return ['map.gif', `La zone ${z}, louée par ${esc(it.owner)}, est ouverte au groupe`];
		case 'prolong': return ['map.gif', `${who} a prolongé la location de la zone ${z} jusqu'au ${longDay(it.until)}`];
		case 'zoneend': return ['map.gif', `La location de la zone ${z} (${esc(it.owner)}) se termine le ${dateTime(it.until)}`];
	}
	return ['tuto.gif', ''];
}
async function journalTab(body, g, member, page = 1) {
	body.innerHTML = '<p class="text">Chargement…</p>';
	let r;
	try { r = await api('group_journal', { g: g.id, page }); } catch (e) { body.innerHTML = `<p class="text">${esc(e.message)}</p>`; return; }
	if (tab !== 'journal' || !body.isConnected) return;   // un autre onglet entre-temps
	body.innerHTML = (r.list.length ? `<ul class="gjournal">${r.list.map(it => { const [im, t] = journalLine(it); return `<li${it.new ? ' class="new"' : ''}><img src="img/icons/${im}" alt=""><span>${t}</span><small title="${dateTime(it.date)}">${ago(it.date)}</small></li>`; }).join('')}</ul>`
		: '<p class="text">Rien pour le moment.</p>')
		+ (page > 1 || r.more ? `<div class="gpager">${page > 1 ? '<a href="#" data-jp="-1" title="Plus récent">◀</a>' : '<span></span>'}<span>Page ${page}</span>${r.more ? '<a href="#" data-jp="1" title="Plus ancien">▶</a>' : '<span></span>'}</div>` : '')
		+ '<p class="gnote">Lu par les chefs, admins et adjoints du groupe seulement, gardé 60 jours. Les zones : celles où le groupe a des droits. L\'icône sur « Groupes » se coupe dans les réglages des notifications (la cloche).</p>';
	body.querySelectorAll('[data-jp]').forEach(a => a.onclick = e => { e.preventDefault(); journalTab(body, g, member, page + +a.dataset.jp); });
}

// ------------------------------------------------------------------ Gérer le groupe (chef et admins)
const SHOWN = 3;   // photos proposées directement sous « Envoyer une image… » (les autres : « Toutes mes photos »)
// une image du groupe (kind : banners ou logos) : l'envoyer (recadrée, enregistrée tout de suite), ou choisir une de ses photos,
// ou aucune ; pick[clé] : -1 l'image envoyée, 0 aucune, sinon la photo (enregistré avec le reste)
const imageRow = (kind, title, note) => `<tr><th>${title}</th><td><p class="gedit" style="margin:0 0 4px"><a href="#" class="button" data-up="${kind}">Envoyer une image…</a>
	<span class="gnote">${note}, recadrée en ${IMAGES[kind].w} x ${IMAGES[kind].h}</span><input type="file" data-file="${kind}" accept="image/*" hidden></p>
	<div class="zphotos${kind === 'logos' ? ' zsquare' : ''}" data-photos="${kind}"><small>Chargement de vos photos…</small></div></td></tr>`;
function bindImage(body, g, kind, pick) {
	const im = IMAGES[kind], pbox = body.querySelector(`[data-photos="${kind}"]`), cur = () => pick[im.key];
	myPhotos ??= api('photo_list').then(r => r.photos.filter(p => !p.held), () => []);
	// ses 3 dernières photos (et celle choisie, si plus ancienne) ; toutes les autres dans une fenêtre, à la demande
	const upload = cur() === -1;   // l'image envoyée reste proposée tant que la page n'est pas rechargée
	myPhotos.then(list => {
		const btn = (id, inner, title = '') => `<button type="button" data-ph="${id}" class="${id === cur() ? 'on' : ''}" title="${esc(title)}">${inner}</button>`;
		const photo = p => btn(p.id, `<img src="${p.thumb}" alt="" loading="lazy">`, p.title);
		const draw = () => {
			const recent = list.slice(0, SHOWN), c = cur();
			const older = c > 0 && !recent.some(p => p.id === c) ? list.find(p => p.id === c) || { id: c, thumb: `uploads/photos/${c}_t.jpg`, title: '' } : null;
			pbox.innerHTML = btn(0, 'Aucune') + (upload ? btn(-1, `<img src="${esc(g[im.url])}" alt="">`, 'Image envoyée') : '')
				+ (older ? photo(older) : '') + recent.map(photo).join('')
				+ (list.length > SHOWN ? `<button type="button" class="zpall" data-all>Toutes mes photos<small>${list.length}</small></button>` : '');
		};
		const choose = id => { pick[im.key] = id; draw(); };
		draw();
		pbox.onclick = e => {
			if (e.target.closest('[data-all]')) {
				const ov = sitePopup(`<p><b>Toutes mes photos</b> <small>(${list.length}, les plus récentes d'abord)</small></p>
					<div class="zphotos zpopall${kind === 'logos' ? ' zsquare' : ''}">${list.map(photo).join('')}</div>`, [['Fermer', null]]);
				ov.querySelector('.zpopall').onclick = ev => { const b = ev.target.closest('[data-ph]'); if (b) { choose(+b.dataset.ph); ov.remove(); } };
				return;
			}
			const b = e.target.closest('[data-ph]');
			if (b) choose(+b.dataset.ph);
		};
	});
	// image envoyée : recadrée (sans déformer) en w x h dans le navigateur, puis enregistrée tout de suite
	const file = body.querySelector(`[data-file="${kind}"]`);
	body.querySelector(`[data-up="${kind}"]`).onclick = e => { e.preventDefault(); file.click(); };
	file.onchange = () => {
		const f = file.files[0];
		if (!f) return;
		const img = new Image();
		img.onload = () => {
			const c = document.createElement('canvas'), k = Math.max(im.w / img.width, im.h / img.height), w = im.w / k, h = im.h / k;
			c.width = im.w; c.height = im.h;
			const cx = c.getContext('2d');
			cx.imageSmoothingQuality = 'high';
			cx.drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, im.w, im.h);
			URL.revokeObjectURL(img.src);
			let q = 0.86, data = c.toDataURL('image/jpeg', q);
			while (data.length > im.size && q > 0.5) data = c.toDataURL('image/jpeg', q -= 0.08);
			api('group_image', { g: g.id, kind, img: data }).then(load, oops);
		};
		img.onerror = () => sitePopup('<p>Cette image ne peut pas être lue.</p>');
		img.src = URL.createObjectURL(f);
	};
}
// Couleurs de la page, choisies par le chef (les mêmes clés : GROUP_THEMES, server/controllers/groupes.mjs) : le violet d'origine et
// d'autres teintes de même clarté (texte toujours lisible). [nom, fond des onglets et du menu, bord, traits, cadre de la page, « Écrire »]
const THEMES = {
	lavande: ['Lavande', '#9693bf', '#454a6b', '#7d7aa8', '#c9c6ef', '#8481b0'], ciel: ['Ciel', '#93adbf', '#455b6b', '#7a95a8', '#c6deef', '#819cb0'],
	lagon: ['Lagon', '#93bfbf', '#456b6b', '#7aa8a8', '#c6efef', '#81b0b0'], menthe: ['Menthe', '#93bfa5', '#456b55', '#7aa88d', '#c6efd7', '#81b095'],
	mousse: ['Mousse', '#a5bf93', '#556b45', '#8da87a', '#d7efc6', '#95b081'], sable: ['Sable', '#bfb293', '#6b6045', '#a89a7a', '#efe3c6', '#b0a281'],
	brique: ['Brique', '#bf9c93', '#6b4d45', '#a8837a', '#efcec6', '#b08a81'], rose: ['Rose', '#bf93a5', '#6b4555', '#a87a8d', '#efc6d7', '#b08195'],
	prune: ['Prune', '#b893bf', '#65456b', '#a07aa8', '#e8c6ef', '#a881b0'], ardoise: ['Ardoise', '#a1a8b1', '#51575f', '#899099', '#d3d9e2', '#9097a1'],
	charbon: ['Charbon', '#a9a9a9', '#585858', '#919191', '#dbdbdb', '#989898'],
};
const themeVars = k => { const t = THEMES[k] || THEMES.lavande; return `--gp:${t[1]};--gpd:${t[2]};--gpl:${t[3]};--gpx:${t[4]};--gpa:${t[5]}`; };
// dissolution à plusieurs chefs : qui a validé (R.diss), et ce que ce chef peut faire
function dissHtml() {
	const ok = new Set(R.diss), mine = ok.has(R.me), missing = chefs().filter(m => !ok.has(m.id)), btn = (id, l, c = '') => `<a href="#" class="button${c}" id="${id}">${l}</a>`;
	return `<h2 class="zsec">Dissoudre le groupe</h2>
		<p class="gcount">Le groupe disparaît, avec ses pages ; ses membres perdent son tag et les droits qu'il avait sur des zones. <b>Tous ses chefs doivent valider</b> ; un refus annule la demande.</p>
		${ok.size ? `<p class="gcount"><b>Dissolution demandée :</b> ${chefs().map(m => `${esc(m.pseudo)} ${ok.has(m.id) ? '<b>✔ d\'accord</b>' : '<i>en attente</i>'}`).join(' · ')}</p>` : ''}
		<p class="gedit">${mine && missing.length ? '' : btn('sdok', !ok.size ? 'Demander la dissolution' : missing.length ? 'Valider la dissolution' : 'Dissoudre le groupe', ' gdanger')}
			${mine ? btn('sdback', 'Retirer mon accord') : ok.size ? btn('sdno', 'Refuser') : ''}</p>`;
}
function manageTab(body, g) {
	let color = g.color, theme = THEMES[g.theme] ? g.theme : 'lavande';
	const pick = { photo: g.photo, logo: g.logoPhoto };
	const others = R.members.filter(m => m.rank < CHEF), many = chefs().length > 1, chef = R.rank === CHEF;
	body.innerHTML = `<table class="maininfo zoneinfo" style="margin-left:0">
		<tr><th>Nom</th><td><input class="field" id="sname" maxlength="40" value="${esc(g.name)}"></td></tr>
		<tr><th>Tag</th><td><input class="field" id="stag" maxlength="5" style="width:70px;text-transform:uppercase" value="${esc(g.tag)}"> <span class="gnote">2 à 5 lettres ou chiffres</span></td></tr>
		<tr><th>En une ligne</th><td><input class="field" id="sdesc" maxlength="200" value="${esc(g.desc)}"></td></tr>
		<tr><th>Couleur</th><td><span class="gswatches">${R.colors.map(c => `<button type="button" class="gsw${c === color ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</span>
			<span class="gnote">bandeau, onglet ouvert et titres du groupe</span></td></tr>
		<tr><th>Couleurs de la page</th><td><span class="gthemes">${Object.entries(THEMES).map(([k, t]) => `<button type="button" class="gth${k === theme ? ' on' : ''}" data-t="${k}" title="${t[0]}"
			style="background:linear-gradient(${t[1]} 50%, ${t[4]} 50%);border-color:${t[2]}"></button>`).join('')}</span>
			<span class="gnote">onglets, menu des pages et cadre</span></td></tr>
		${imageRow('banners', 'Bannière', 'en haut de la page du groupe')}
		${imageRow('logos', 'Image du groupe', 'sur la page Groupes et la bannière')}
		<tr><th>Entrée</th><td>${ENTRY.map((l, i) => `<label><input type="radio" name="sentry" value="${i}"${g.entry === i ? ' checked' : ''}> ${l}</label>`).join('<br>')}</td></tr>
		<tr><th>Pages</th><td><label><input type="checkbox" id="spages"${g.pages ? ' checked' : ''}> Chaque membre peut écrire ses pages (${R.max.mine} au plus) ; sinon, le chef et les adjoints seulement</label></td></tr>
		<tr><th></th><td style="padding-top:14px"><a href="#" class="button" id="ssave">Enregistrer</a></td></tr></table>
		<h2 class="zsec">Places</h2>
		<p class="gcount">Le groupe a <b>${g.slots} places</b> (${g.n} prise${g.n > 1 ? 's' : ''}), ${R.max.slots} au plus.${g.slots < R.max.slots ? ` Une place de plus coûte <b>${R.slotPrice} jetons</b>, payés par vous.` : ''}</p>
		${g.slots < R.max.slots ? `<p class="gedit"><a href="#" class="button" id="sslot">Acheter une place (${R.slotPrice} jetons)</a></p>` : ''}
		${chef ? `<h2 class="zsec">${many ? 'Ma place de chef' : 'Passer la main'}</h2>${many ? `<p class="gcount">Le groupe a ${chefs().length} chefs. Vous pouvez quitter votre place${others.length ? ', ou la céder à un membre qui n\'est pas chef' : ''} ; vous devenez adjoint.</p>`
			: `<p class="gcount">${others.length ? 'Le membre choisi devient le chef du groupe ; vous restez adjoint. Pour être plusieurs chefs : « nommer chef », onglet Membres.' : 'Vous êtes le seul membre.'}</p>`}
			${many || others.length ? `<p class="gedit">${others.length ? `<select id="spass">${others.map(m => `<option value="${m.id}">${esc(m.pseudo)}</option>`).join('')}</select> <a href="#" class="button" id="spassgo">${many ? 'Céder ma place' : 'Passer la main'}</a> ` : ''}${many ? '<a href="#" class="button" id="squit">Quitter ma place</a>' : ''}</p>` : ''}` : ''}
		${chef && many ? dissHtml() : ''}
		${(chef && !many) || net.me?.admin ? `<h2 class="zsec">Dissoudre le groupe${many ? ' (administrateur du site)' : ''}</h2>
		<p class="gcount">Le groupe disparaît, avec ses pages ; ses membres perdent son tag et les droits qu'il avait sur des zones.</p>
		<p class="gedit"><a href="#" class="button gdanger" id="sdrop">Dissoudre le groupe</a></p>` : ''}`;
	body.querySelectorAll('.gswatches [data-c]').forEach(b => b.onclick = () => {
		color = b.dataset.c;
		body.querySelectorAll('.gswatches .gsw').forEach(x => x.classList.toggle('on', x === b));
		body.closest('.gwrap').style.setProperty('--gc', color);   // aperçu tout de suite
	});
	body.querySelectorAll('.gthemes [data-t]').forEach(b => b.onclick = () => {
		theme = b.dataset.t;
		body.querySelectorAll('.gthemes .gth').forEach(x => x.classList.toggle('on', x === b));
		const w = body.closest('.gwrap');
		for (const kv of themeVars(theme).split(';')) { const [k, v] = kv.split(':'); w.style.setProperty(k, v); }   // aperçu tout de suite
	});
	bindImage(body, g, 'banners', pick);
	bindImage(body, g, 'logos', pick);
	document.getElementById('ssave').onclick = e => {
		e.preventDefault();
		const v = id => document.getElementById(id).value.trim();
		api('group_set', { g: g.id, name: v('sname'), tag: v('stag').toUpperCase(), desc: v('sdesc'), color, theme, photo: pick.photo, logo: pick.logo,
			entry: +(body.querySelector('[name=sentry]:checked')?.value || 0), pages: document.getElementById('spages').checked ? 1 : 0 })
			.then(r => {
				if (r.tag !== tag) { visit('groupe?o=gerer&t=' + encodeURIComponent(r.tag)); return; }
				sitePopup('<p>Groupe enregistré.</p>'); load();
			}, oops);
	};
	const slot = document.getElementById('sslot');
	if (slot) slot.onclick = e => {
		e.preventDefault();
		sitePopup(`<p>Acheter une place de plus pour <b>${esc(g.name)}</b> (${g.slots + 1} places) pour <b>${R.slotPrice} jetons</b> ?</p>`,
			[['Acheter', () => { api('group_slot', { g: g.id }).then(() => location.reload(), oops); }], ['Annuler', null]]);
	};
	const pass = document.getElementById('spassgo');
	if (pass) pass.onclick = e => {
		e.preventDefault();
		const sel = document.getElementById('spass'), who = sel.options[sel.selectedIndex].text;
		sitePopup(`<p><b>${esc(who)}</b> deviendra chef du groupe${many ? ' à votre place' : ''}, et vous un adjoint. Continuer ?</p>`,
			[[many ? 'Céder ma place' : 'Passer la main', () => { api('group_pass', { g: g.id, pid: +sel.value }).then(() => go('membres', 0), oops); }], ['Annuler', null]]);
	};
	const on = (id, fn) => { const a = document.getElementById(id); if (a) a.onclick = e => { e.preventDefault(); fn(); }; };
	on('squit', () => sitePopup('<p>Quitter votre place de chef ? Vous deviendrez adjoint ; seul un autre chef pourra vous la rendre.</p>',
		[['Quitter ma place', () => { api('group_chef_quit', { g: g.id }).then(() => go('membres', 0), oops); }], ['Annuler', null]]));
	const vote = v => api('group_dissolve_vote', { g: g.id, v, confirm: document.getElementById('sconfirm')?.value }).then(r => { if (r.dissolved) visit('groupes'); else load(); }, e => { oops(e); load(); });
	on('sdok', () => sitePopup(`<p>${chefs().some(m => m.id !== R.me && !R.diss.includes(m.id)) ? `Dissoudre <b>${esc(g.name)}</b> ? Le groupe disparaîtra dès que tous ses chefs auront validé.`
		: `Tous les autres chefs ont validé : <b>${esc(g.name)}</b> sera dissous <b>tout de suite</b>. C'est définitif.`}</p><p>Écrivez le tag du groupe pour confirmer :
		<input class="field" id="sconfirm" maxlength="5" style="width:70px;text-transform:uppercase"></p>`, [['Valider', () => { vote(1); }], ['Annuler', null]]));
	on('sdback', () => vote(0));
	on('sdno', () => sitePopup('<p>Refuser la dissolution ? La demande sera annulée pour tous les chefs.</p>', [['Refuser', () => { vote(-1); }], ['Annuler', null]]));
	const drop = document.getElementById('sdrop');   // pas pour un admin du groupe
	if (drop) drop.onclick = e => {
		e.preventDefault();
		sitePopup(`<p>Dissoudre <b>${esc(g.name)}</b> ? C'est définitif.</p><p>Écrivez le tag du groupe pour confirmer :
			<input class="field" id="sconfirm" maxlength="5" style="width:70px;text-transform:uppercase"></p>`,
			[['Dissoudre', () => { api('group_dissolve', { g: g.id, confirm: document.getElementById('sconfirm').value }).then(() => { visit('groupes'); }, oops); }], ['Annuler', null]]);
	};
}

if (!tag) location.replace('groupes');
else if (net.online) load();
else box.innerHTML = '<p class="text">Les groupes ne se voient qu\'en ligne.</p>';
