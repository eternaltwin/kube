// Page « Groupes » (groupes.html, lien de la barre du haut), comme la liste des groupes de Muxxu : tous les groupes, 15 par page,
// les plus récents d'abord, avec à côté « Chercher un groupe » et « Créer un groupe ». Au-dessus, pour le joueur connecté : ses
// invitations et ses groupes (r.max au plus ; le tag du principal devant le pseudo, ou aucun). Serveur : server/controllers/groupes.mjs.
import { siteChrome, net, api, siteReady, prefetch, sitePopup, go, setMainGroup } from '../site.js';
import { esc } from '../text.js';

const RANK = ['<span class="grank">Membre</span>', '<span class="grank adj">Adjoint</span>', '<span class="grank chef">Chef</span>'];
const rankHtml = g => g.admin ? '<span class="grank gadm">Admin</span>' : RANK[g.rank];
const tagHtml = g => `<span class="gtag" style="background:${esc(g.color)}">${esc(g.tag)}</span>`;
const link = g => `groupe?t=${encodeURIComponent(g.tag)}`;
const oops = e => sitePopup(`<p>${esc(e.message)}</p>`);
// « Hier à 19:00 », « mardi à 22:26 », sinon la date (comme sur Muxxu)
function when(t) {
	const d = new Date(t), now = new Date(), hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
	const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
	if (days <= 0) return `Aujourd'hui à ${hm}`;
	if (days === 1) return `Hier à ${hm}`;
	if (days < 7) return `${d.toLocaleDateString('fr-FR', { weekday: 'long' }).replace(/^./, c => c.toUpperCase())} à ${hm}`;
	return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

const q = new URLSearchParams(location.search);
let page = Math.max(1, +q.get('page') || 1), find = q.get('f') || '', creating = q.has('creer');
const args = () => ({ ...(page > 1 ? { page } : {}), ...(find ? { f: find } : {}) });
prefetch('groups', args());
await siteReady;
siteChrome({ active: 'groupes' });
const box = document.getElementById('content');
let color = null;

function nav(p, f, c = false) {
	page = p; find = f; creating = c;
	const s = new URLSearchParams(args());
	if (c) s.set('creer', '');
	history.replaceState(null, '', 'groupes' + (s.size ? '?' + s.toString().replace(/=$/, '').replace(/=&/g, '&') : ''));
	return show();
}

async function show() {
	let r;
	try { r = await api('groups', args()); }
	catch (e) { box.innerHTML = `<p class="text">${esc(e.message)}</p>`; return; }
	page = r.page;
	let html = '';
	const me = r.logged && !r.guest;
	if (me) {
		for (const g of r.invites) html += `<div class="ginvite"><img src="img/icons/message.gif" alt="">
			<span class="grow"><b>${esc(g.by || 'Un membre')}</b> vous invite dans le groupe ${tagHtml(g)} <a href="${link(g)}"><b>${esc(g.name)}</b></a> (${g.n} membre${g.n > 1 ? 's' : ''})</span>
			<a href="#" class="button" data-yes="${g.id}">Accepter</a> <a href="#" class="button" data-no="${g.id}">Refuser</a></div>`;
		// mes groupes : une carte chacun, avec l'image du groupe (sinon sa bannière, recadrée) ; le principal en premier, son tag s'affiche (ou est caché)
		if (r.mine.length) html += `<h2 class="zsec" style="margin-top:6px">${r.mine.length > 1 ? 'Mes groupes' : 'Mon groupe'}</h2>`;
		for (const [i, g] of r.mine.entries()) html += `<div class="gmine" style="--gc:${esc(g.color)}"><a class="gmimg" href="${link(g)}" style="background-image:url('${esc(g.logo || g.banner || `img/accueil/${g.id % 6 + 1}.jpg`)}')"></a>
				<div class="gmbody">${tagHtml(g)} <a class="gmname" href="${link(g)}">${esc(g.name)}</a>
					<div class="gmline">${rankHtml(g)}${g.title ? ` <i>« ${esc(g.title)} »</i>` : ''} · ${g.n} membre${g.n > 1 ? 's' : ''} sur ${g.slots} places
						${g.asks ? ` · <a class="gmasks" href="${link(g)}&o=membres">${g.asks} demande${g.asks > 1 ? 's' : ''} d'entrée à lire</a>` : ''}
						${r.news?.[g.id] ? ` · <a class="gmasks" href="${link(g)}&o=${r.news[g.id].forum ? 'forum' : 'journal'}">du nouveau</a>` : ''}</div>
					<label class="gmshow"><input type="checkbox" data-main="${g.id}"${!i && r.showTag ? ' checked' : ''}> ${r.mine.length > 1 ? 'Groupe principal : afficher' : 'Afficher'} le tag <b>${esc(g.tag)}</b> devant mon pseudo (au chat et dans le jeu)</label></div>
				<a class="button" href="${link(g)}">Voir le groupe</a></div>`;
		if (r.asked.length) html += `<p class="gcount">Demandes envoyées : ${r.asked.map(g => `${tagHtml(g)} <a href="${link(g)}">${esc(g.name)}</a> · <a href="#" data-no="${g.id}">retirer</a>`).join(' ; ')}</p>`;
	}
	// les autres groupes, sous un titre comme « Mon groupe » (qui n'apparaît que si l'on en a un)
	const form = creating && me && !r.create;
	if (!form) html += '<h2 class="zsec" style="margin-top:14px">Tous les groupes</h2>';   // le formulaire a son titre
	html += '<div class="glist"><div class="gleft">' + (form ? createForm(r) : listHtml(r)) + `</div>
		<div class="gside">
			<h2>Chercher un groupe</h2><p>Vous pouvez chercher un groupe directement ci-dessous (son nom ou son tag) :</p>
			<form id="gfind"><input name="f" class="field" maxlength="40" value="${esc(find)}"><a href="#" class="button" id="gfindgo">Chercher</a></form>
			<h2>Créer un groupe</h2>${!net.logged ? '<p>Connectez-vous pour créer votre propre groupe.</p>'
			: r.guest ? '<p>Créez votre compte (gratuit, votre partie est conservée) pour créer votre propre groupe.</p>'
				: r.create ? `<p>${esc(r.create)}</p>`
					: `<p>Cliquez ci-dessous si vous préférez créer votre propre groupe (${r.price} jetons, ${r.slots} places) :</p><a href="#" class="button gred2" id="gnew">Créer mon groupe !</a>`}
		</div></div>`;
	box.innerHTML = html;

	const on = (sel, fn) => box.querySelectorAll(sel).forEach(a => a.onclick = e => { e.preventDefault(); fn(a); });
	on('[data-yes]', a => api('group_join', { g: +a.dataset.yes }).then(show, oops));
	on('[data-no]', a => api('group_decline', { g: +a.dataset.no }).then(show, oops));
	on('[data-page]', a => nav(+a.dataset.page, find));
	on('#gall', () => nav(1, ''));
	on('#gnew', () => nav(1, find, true));
	on('#gback', () => nav(page, find));
	// une seule case cochée à la fois : cocher choisit le groupe principal, décocher cache le tag
	box.querySelectorAll('[data-main]').forEach(c => c.onchange = () => setMainGroup(c.checked ? +c.dataset.main : 0).catch(oops).then(show));
	const fform = document.getElementById('gfind');
	fform.onsubmit = e => { e.preventDefault(); nav(1, fform.f.value.trim()); };
	on('#gfindgo', () => fform.requestSubmit());
	box.querySelectorAll('.gswatches [data-c]').forEach(b => b.onclick = () => {
		color = b.dataset.c;
		box.querySelectorAll('.gswatches .gsw').forEach(x => x.classList.toggle('on', x === b));
	});
	const create = document.getElementById('gcreate');
	if (create) create.onclick = e => {
		e.preventDefault();
		const v = id => document.getElementById(id).value.trim();
		api('group_create', { name: v('gname'), tag: v('gtag').toUpperCase(), desc: v('gdesc'), color })
			.then(res => { go('groupe?t=' + encodeURIComponent(res.tag)); }, oops);
	};
}

// tous les groupes (ou ceux trouvés), une page
function listHtml(r) {
	const head = find ? `<p class="gfound">${r.total} groupe${r.total > 1 ? 's' : ''} pour « ${esc(find)} » · <a href="#" id="gall">tous les groupes</a></p>` : '';
	if (!r.groups.length) return head + `<p class="text">${find ? 'Aucun groupe ne correspond.' : 'Aucun groupe pour l\'instant : soyez le premier à en créer un !'}</p>`;
	return head + `<table class="nicetable glisttable"><thead><tr><th class="thbig">Nom du groupe</th><th class="thnormal">Chef(s)</th><th class="thsmall">Nº</th><th class="thmiddle">Date de création</th></tr></thead>
		<tbody>${r.groups.map(g => `<tr data-href="${link(g)}"><td class="title">${tagHtml(g)} <a href="${link(g)}">${esc(g.name)}</a></td>
			<td>${esc(g.chef)}</td><td>${g.n}</td><td class="date">${when(g.date)}</td></tr>`).join('')}</tbody></table>
		${r.pages > 1 ? `<div class="gpager">${r.page > 1 ? `<a href="#" data-page="${r.page - 1}" title="Page précédente">◀</a>` : '<span></span>'}
			<span>Page ${r.page} / ${r.pages}</span>${r.page < r.pages ? `<a href="#" data-page="${r.page + 1}" title="Page suivante">▶</a>` : '<span></span>'}</div>` : ''}`;
}
function createForm(r) {
	color ??= r.colors[0];
	return `<h2 class="zsec" style="margin-top:0">Créer mon groupe</h2>
		<table class="maininfo zoneinfo" style="margin-left:0">
		<tr><th>Nom</th><td><input class="field" id="gname" maxlength="40" placeholder="Les Bâtisseurs du Sud"></td></tr>
		<tr><th>Tag</th><td><input class="field" id="gtag" maxlength="5" style="width:70px;text-transform:uppercase" placeholder="BDS"> <span class="gnote">2 à 5 lettres ou chiffres, unique : il s'affiche devant le pseudo des membres</span></td></tr>
		<tr><th>Couleur</th><td><span class="gswatches">${r.colors.map(c => `<button type="button" class="gsw${c === color ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</span></td></tr>
		<tr><th>En une ligne</th><td><input class="field" id="gdesc" maxlength="200" placeholder="Ce que fait le groupe"></td></tr>
		<tr><th></th><td><a href="#" class="button" id="gcreate">Créer le groupe</a> <a href="#" class="button" id="gback">Annuler</a></td></tr></table>
		<p class="gnote">Créer un groupe coûte <b>${r.price} jetons</b> ; vous en serez le chef. Il a ${r.slots} places (vous compris) ; son chef peut en acheter d'autres
			dans « Gérer le groupe ».</p>`;
}

if (net.online) show();
else box.innerHTML = '<p class="text">Les groupes ne se voient qu\'en ligne.</p>';
