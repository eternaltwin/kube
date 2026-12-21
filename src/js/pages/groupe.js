// Page d'un groupe (groupe.html?t=TAG), à la façon des groupes de Muxxu : bannière et couleur du groupe, onglets Présentation
// (accueil et pages écrites par les membres, à gauche), Membres (rangs, titres, demandes d'entrée, invitations), Forum (membres
// seulement : le forum de Kube, js/forum-view.js, sous la bannière), Zones (droits donnés au groupe sur des zones louées) et Gérer
// le groupe (chef).
// Serveur : server/controllers/groupes.mjs.
import { siteChrome, net, api, siteReady, prefetch, sitePopup, formatTools, bindFormatTools, userPage } from '../site.js';
import { formatPost, SMILEY_BAR, smileySrc } from '../save.js';
import { esc } from '../text.js';
import { forumPrefetch, mountForum } from '../forum-view.js';

const q = new URLSearchParams(location.search);
const tag = (q.get('t') || '').toUpperCase();
let tab = ['membres', 'forum', 'zones', 'gerer'].includes(q.get('o')) ? q.get('o') : 'pres';
let pageId = +q.get('p') || 0;
let editing = null;   // 'home', 'new' ou l'id de la page en cours d'écriture
const CHEF = 2, ADJ = 1;
// images envoyées par le chef (server/controllers/groupes.mjs, IMAGES) : recadrées dans le navigateur ; size : longueur en base64 au plus
const IMAGES = { banners: { w: 880, h: 130, size: 260000, key: 'photo', url: 'banner' }, logos: { w: 128, h: 128, size: 78000, key: 'logo', url: 'logo' } };
const RANK = ['<span class="grank">Membre</span>', '<span class="grank adj">Adjoint</span>', '<span class="grank chef">Chef</span>'];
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
	const tabs = [['pres', 'Présentation', 'home.gif'], ['membres', `Membres (${g.n}/${g.slots})`, 'membres.gif'],
		...(forumOn() ? [['forum', 'Forum', 'forum.gif']] : []),
		...(R.zones ? [['zones', 'Zones', 'map.gif']] : []), ...(R.power >= CHEF ? [['gerer', 'Gérer le groupe', 'gerer.gif']] : [])];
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
	({ pres: presTab, membres: membersTab, forum: forumTab, zones: zonesTab, gerer: manageTab })[tab](body, g, member);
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
	if (R.other) return `<div class="gjoin">Vous faites déjà partie d'un groupe : on n'en a qu'un. Quittez le vôtre pour rejoindre celui-ci.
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
	on('gleave', () => sitePopup(`<p>Quitter le groupe <b>${esc(g.name)}</b> ?${R.rank === CHEF && g.n === 1 ? '<br>Vous en êtes le seul membre : <b>le groupe sera dissous</b>.' : ''}</p>`,
		[['Quitter', () => { api('group_leave', { g: g.id }).then(r => { if (r.dissolved) location.href = 'groupes'; else load(); }, oops); }], ['Annuler', null]]));
}

// ------------------------------------------------------------------ Membres
function membersTab(body, g, member) {
	const P = R.power;
	const acts = m => {
		const out = [];
		if (P >= CHEF && m.rank < CHEF) out.push(`<a href="#" data-rank="${m.id}" data-v="${m.rank ? 0 : 1}">${m.rank ? 'rendre membre' : 'nommer adjoint'}</a>`);
		if (P >= ADJ && (m.rank < P || m.id === R.me)) out.push(`<a href="#" data-title="${m.id}">titre</a>`);
		if (P >= ADJ && m.rank < P && m.id !== R.me) out.push(`<a href="#" data-kick="${m.id}" class="gred">exclure</a>`);
		return out.join(' · ');
	};
	const asks = (R.asks || []).filter(a => !a.invite), invites = (R.asks || []).filter(a => a.invite);
	body.innerHTML = `<table class="table gtable gmembers"><tr><th>Nom</th><th>Titre</th><th>Rang</th><th>Entré le</th>${P >= ADJ ? '<th></th>' : ''}</tr>
		${asks.map(a => `<tr class="gask"><td class="gname"><img class="av" src="${avatar(a.avatar)}" alt=""><a href="${userPage(a.pseudo, a.id)}">${esc(a.pseudo)}</a></td>
			<td colspan="2" class="gl">${a.text ? `<i>« ${esc(a.text)} »</i>` : '<i>demande à entrer</i>'}</td><td>${day(a.date)}</td>
			<td><a href="#" class="button" data-ok="${a.id}">Accepter</a> <a href="#" data-ko="${a.id}" class="gred">refuser</a></td></tr>`).join('')}
		${R.members.map(m => `<tr${m.id === R.me ? ' class="me"' : ''}><td class="gname"><img class="av" src="${avatar(m.avatar)}" alt=""><a href="${userPage(m.pseudo, m.id)}"><b>${esc(m.pseudo)}</b></a></td>
			<td class="gtitre">${esc(m.title)}</td><td>${RANK[m.rank]}</td><td>${day(m.date)}</td>${P >= ADJ ? `<td class="gacts">${acts(m)}</td>` : ''}</tr>`).join('')}
		${P >= ADJ ? `<tr><td class="gl"><input id="ginv" maxlength="20" placeholder="Pseudo du joueur" style="width:130px" autocomplete="off"></td>
			<td colspan="3" class="gl"><small>Inviter un joueur : il doit accepter.</small></td><td><a href="#" class="button" id="ginvite">Inviter</a></td></tr>` : ''}</table>
		${invites.length ? `<p class="gcount">Invitations en attente : ${invites.map(a => `<b>${esc(a.pseudo)}</b>${a.by ? ` (par ${esc(a.by)})` : ''} · <a href="#" data-ko="${a.id}">annuler</a>`).join(' ; ')}</p>` : ''}
		<p class="gcount">${g.n} membre${g.n > 1 ? 's' : ''} sur ${g.slots} places${g.n >= g.slots ? ' : le groupe est complet' : ''}.${P >= CHEF && g.slots < R.max.slots ? ' Le chef achète d\'autres places dans « Gérer le groupe ».' : ''}</p>
		${P >= ADJ ? '<p class="gnote">Le chef nomme les adjoints. Le chef et les adjoints invitent, acceptent les demandes, excluent les membres et donnent les titres (25 caractères).</p>' : ''}
		${member ? '<p class="gleave"><a href="#" id="gleave">Quitter le groupe</a></p>' : ''}`;
	const one = (sel, fn) => body.querySelectorAll(sel).forEach(a => a.onclick = e => { e.preventDefault(); fn(a); });
	one('[data-ok]', a => api('group_decide', { g: g.id, pid: +a.dataset.ok, yes: 1 }).then(load, oops));
	one('[data-ko]', a => api('group_decide', { g: g.id, pid: +a.dataset.ko, yes: 0 }).then(load, oops));
	one('[data-rank]', a => api('group_member', { g: g.id, pid: +a.dataset.rank, rank: +a.dataset.v }).then(load, oops));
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

// ------------------------------------------------------------------ Gérer le groupe (chef)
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
function manageTab(body, g) {
	let color = g.color, theme = THEMES[g.theme] ? g.theme : 'lavande';
	const pick = { photo: g.photo, logo: g.logoPhoto };
	const others = R.members.filter(m => m.id !== R.me);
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
		${R.rank === CHEF ? `<h2 class="zsec">Passer la main</h2>${others.length ? `<p class="gcount">Le membre choisi devient le chef du groupe ; vous restez adjoint.</p>
			<p class="gedit"><select id="spass">${others.map(m => `<option value="${m.id}">${esc(m.pseudo)}</option>`).join('')}</select> <a href="#" class="button" id="spassgo">Passer la main</a></p>`
			: '<p class="gcount">Vous êtes le seul membre.</p>'}` : ''}
		<h2 class="zsec">Dissoudre le groupe</h2>
		<p class="gcount">Le groupe disparaît, avec ses pages ; ses membres perdent son tag et les droits qu'il avait sur des zones.</p>
		<p class="gedit"><a href="#" class="button gdanger" id="sdrop">Dissoudre le groupe</a></p>`;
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
				if (r.tag !== tag) { location.href = 'groupe?o=gerer&t=' + encodeURIComponent(r.tag); return; }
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
		sitePopup(`<p><b>${esc(who)}</b> deviendra le chef du groupe, et vous un adjoint. Continuer ?</p>`,
			[['Passer la main', () => { api('group_pass', { g: g.id, pid: +sel.value }).then(() => go('membres', 0), oops); }], ['Annuler', null]]);
	};
	document.getElementById('sdrop').onclick = e => {
		e.preventDefault();
		sitePopup(`<p>Dissoudre <b>${esc(g.name)}</b> ? C'est définitif.</p><p>Écrivez le tag du groupe pour confirmer :
			<input class="field" id="sconfirm" maxlength="5" style="width:70px;text-transform:uppercase"></p>`,
			[['Dissoudre', () => { api('group_dissolve', { g: g.id, confirm: document.getElementById('sconfirm').value }).then(() => { location.href = 'groupes'; }, oops); }], ['Annuler', null]]);
	};
}

if (!tag) location.replace('groupes');
else if (net.online) load();
else box.innerHTML = '<p class="text">Les groupes ne se voient qu\'en ligne.</p>';
