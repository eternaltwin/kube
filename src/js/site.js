// Habillage commun : barre Muxxu, bannière Kube, menu et pied de page.
// Structure HTML relevée sur les pages d'origine archivées (web.archive.org, kube.muxxu.com 2010-2012).
import { loadWallet, saveWallet, loadState, defaultState, rentalsMap, pushState, flushDirty, isDirty, dayStarted, GAMES, REWARDS, REWARD_RE, formatPost } from './save.js';
import { net, api as call, prefetch } from './net.js';
import { esc } from './text.js';
import { notifChrome, notifClose, notifEarly } from './notifs.js';
import { pagePlaced, shown } from './reveal.js';
import { go, inSite, landAt, navStart, onLeave, every, page as current, scoped } from './nav.js';
export { net, prefetch, go, landAt, onLeave, every, current };
export const api = (...args) => scoped(call(...args));

// ------------------------------------------------------------------ connexion au serveur, avant toute page
// siteReady : compte et sauvegarde à jour. Chaque page lance d'abord ses propres requêtes (prefetch), puis
// attend siteReady avant de lire le compte : les deux allers-retours au serveur se font en même temps.
export async function refreshAccount() {
	return applyAccount(await call('me'));
}
// compte reçu du serveur (réponse de « me », ou de « play » qui le renvoie aussi) : porte-monnaie et sauvegarde locale
export function applyAccount(r) {
	net.online = true;
	net.logged = !!r.logged;
	net.me = r.logged ? r.player : null;
	net.guestBack = r.logged ? null : r.guestBack || null;   // pseudo de la partie de visiteur que ce navigateur peut reprendre
	net.etwin = !!r.etwin;   // connexion avec Eternaltwin (les comptes se créent seulement par elle)
	net.etwinChoice = r.logged ? null : r.etwinChoice || null;   // retour d'Eternaltwin sans joueur Kube : nouveau, ou ancien compte ?
	net.announce = r.announce || null;   // annonce générale de l'admin
	net.forumEt = r.forumEt || null;   // forum relié à celui d'Eternaltwin : adresse de la section Kube là-bas
	if (r.maintenanceOn !== undefined) net.maintenanceOn = !!r.maintenanceOn;
	if (r.nf) net.nf = r.nf;   // notifications (enveloppe)
	// admins : photos retenues à modérer (pastille jaune du lien Admin, mise à jour si la barre est déjà là)
	net.modPhotos = r.logged && r.player.admin ? r.modPhotos || 0 : 0;
	net.groupAsks = r.logged ? r.groupAsks || 0 : 0;   // demandes d'entrée dans son groupe (chef, adjoint)
	net.group = r.logged ? r.group || null : null;   // son groupe { tag, name, color } : Ma page ; le lien « Groupes » y mène (réglage kube.groupDirect)
	const al = document.querySelector('ul.mxlogged li.adminlink a');
	if (al) { al.querySelector('.modcount')?.remove(); al.insertAdjacentHTML('beforeend', modBadge()); }
	if (!r.logged) { saveWallet({ tokens: 0, pseudo: '', registered: false, history: [] }); return r; }
	saveWallet({ tokens: r.player.tokens, pseudo: r.player.pseudo, registered: true, bonusDay: r.player.bonusDay, bonus5Next: r.player.bonus5Next || 0,
		history: r.history, admin: r.player.admin, guest: r.player.guest, id: r.player.id, avatar: r.player.avatar });
	// sauvegarde du serveur (ou partie neuve pour un nouveau compte) ; objets et locations viennent du serveur
	const st = r.state || defaultState();
	st.items = r.items || st.items;
	st.rentals = rentalsMap(r.rentals);
	st.dtcFrom = r.dtcFrom ?? null;   // le serveur fait foi (Dématérialisateur pas encore suivi d'un nouveau départ)
	try { localStorage.setItem('kube.player', JSON.stringify(st)); } catch (e) { }
	return r;
}
async function account() {
	// police du menu chargée en même temps : sinon ses mots n'apparaissent qu'un instant après la barre
	const font = document.fonts?.load('1em kubefont').catch(() => { });
	try { if (loadWallet().id) await flushDirty(); await refreshAccount(); } catch (e) { net.online = !e.offline; }
	await font;
}
export let siteReady = scoped(account());
// la dernière sauvegarde part au serveur quand on quitte la page (seulement s'il en reste une à envoyer : le serveur la traite avant
// de répondre à la page suivante, qui l'attendrait pour rien)
addEventListener('pagehide', () => { if (net.logged && isDirty()) pushState({ keepalive: true }); });

export async function logout() {
	try { await pushState(); await call('logout'); } catch (e) { }
	saveWallet({ tokens: 0, pseudo: '', registered: false, history: [] });
	location.href = './';
}

const LOGGED_MENU = [
	['play', 'Jouer', 'img/icons/play.gif'],
	['carte', 'Carte', 'img/icons/map.gif'],
	['boutique', 'Boutique', 'img/icons/shop.gif'],
	['mapage', 'Ma page', 'img/icons/home.gif'],
	['aide', 'Aide', 'img/icons/help.gif'],
	['forums', 'Forum', 'img/icons/forum.gif'],
];
const GUEST_MENU = [
	['./', 'Bienvenue', 'img/icons/home.gif'],
	['aide', 'Aide', 'img/icons/help.gif'],
	['forums', 'Forum', 'img/icons/forum.gif'],
];


export function isRegistered() { return !!loadWallet().registered; }

// enveloppe le contenu de <div id="page"> dans la mise en page Muxxu/Kube
// lien « Groupes » : directement la page de son groupe si le réglage est coché (page Réglages) et qu'il en a un, sinon la liste
export const groupsHref = (n = net) => { try { if (n.group && localStorage.getItem('kube.groupDirect') === '1') return 'groupe?t=' + encodeURIComponent(n.group.tag); } catch (e) { } return 'groupes'; };
// n : ce que le serveur a dit du compte (net), ou ce qu'on en avait gardé (earlyChrome)
function chromeHtml(here, w, n) {
	const menu = w.registered ? LOGGED_MENU : GUEST_MENU;
	return `
	<div class="mxtopmenu"><div class="mxtopmenucontent">
		<a href="./" class="mxminilogo" title="Muxxu"><img src="img/pixel.gif" alt="Muxxu"></a>
		<ul class="mxdirectnav">${w.registered ? `<li class="museumlink${location.search.includes('origine') ? ' on' : ''}"><a href="play?origine" title="Le Monde d'origine : le monde officiel de Kube, archivé, à visiter">Musée</a></li>
			<li class="photoslink${location.pathname.endsWith('/photos') ? ' on' : ''}"><a href="photos" title="Les photos de tous les joueurs : récentes, les plus aimées, les plus commentées">Photos</a></li>
			<li class="photoslink${location.pathname.endsWith('/classement') ? ' on' : ''}"><a href="classement" title="Les meilleurs bâtisseurs, cartographes, collectionneurs... et votre place">Classement</a></li>
			<li class="photoslink glink${/\/groupes?$/.test(location.pathname) ? ' on' : ''}"><a href="${groupsHref(n)}" title="Les groupes de joueurs : les rejoindre, en créer un, construire ensemble">Groupes${n.groupAsks
				? `<span class="modcount" title="${n.groupAsks} demande${n.groupAsks > 1 ? 's' : ''} pour entrer dans votre groupe">${n.groupAsks > 99 ? '99+' : n.groupAsks}</span>` : ''}</a></li>`
			// visiteur sans compte, en ligne : les photos se regardent sans se connecter
			: n.online ? `<li class="photoslink${location.pathname.endsWith('/photos') ? ' on' : ''}"><a href="photos" title="Les photos de tous les joueurs">Photos</a></li>` : ''}</ul>
		<ul class="mxlogged">${w.registered ? `
			<li class="token"><a href="jetons" title="Vos jetons Muxxu">${w.tokens} <img src="img/pixel.gif" class="token" alt=""></a></li>
			<li class="prevuser"><a href="mapage"><img src="${n.online && w.avatar ? esc(w.avatar) : 'img/muxxu/basic/avatar.gif'}" class="avatar" alt=""> ${esc(w.pseudo)}</a></li>
			${n.online && w.admin ? `<li class="adminlink"><a href="admin">Admin${modBadge(n)}</a></li>` : ''}
			${n.online && w.guest ? `<li class="mxconnect signup"><a href="./#inscription" title="Gratuit : votre partie est conservée">Créer mon compte</a></li>` : ''}
			${n.online ? `<li class="logout"><a href="#" id="mxlogout">Déconnexion</a></li>` : ''}`
			: `<li class="mxconnect"><a href="./#${n.online ? 'connexion' : 'inscription'}">Se connecter</a></li>`}
		</ul>
	</div></div>
	<div class="mxhead">
		<a href="./" class="logo"><img src="img/pixel.gif" alt=""></a>
		<div class="mxmainmenu"><ul>${menu.map(([href, label, icon]) =>
			`<li><a href="${href}"${href === here ? ' class="active"' : ''}${href.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}><img src="${icon}" alt=""> ${label}</a></li>`).join('')}
		</ul></div>
		<div class="mxtopmaincontent"><div class="mxbottommaincontent"><div class="mxbordermaincontent">
			<div class="mxcontent" id="mxcontent"></div>
		</div></div></div>
	</div>
	<div class="mxbottom">
		<a href="nouveautes">Nouveautés</a> · <a href="https://github.com/eternaltwin/kube" target="_blank" rel="noopener">Sources</a>
		· &copy; 2010 <a href="https://motion-twin.com" target="_blank" rel="noopener"><img src="img/muxxu/basic/logo_mt.gif" alt="Motion Twin"></a>
		<div class="portnote">Portage HTML5 non officiel et non commercial de Kube.${n.online ? '' : ' Votre partie est enregistrée dans ce navigateur.'}</div>
	</div>`;
}
const pageName = () => location.pathname.split('/').pop() || './';
// met a au niveau de b sans recréer ce qui n'a pas changé
function sync(a, b) {
	if (a.isEqualNode(b)) return;
	if (a.nodeType !== 1 || a.tagName !== b.tagName || a.childNodes.length !== b.childNodes.length) { a.replaceWith(b); return; }
	for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
	for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
	const to = [...b.childNodes];
	[...a.childNodes].forEach((c, i) => sync(c, to[i]));
}
let frame = null;   // { top, html } : habillage affiché
function frameTop(html) {
	if (!frame) {
		const top = document.createElement('div');
		top.className = 'mxtophead';
		top.innerHTML = html;
		frame = { top, html };
	} else if (frame.html !== html) {
		const was = document.createElement('div'), now = document.createElement('div');
		was.innerHTML = frame.html; now.innerHTML = html;
		for (const s of ['.mxdirectnav', '.mxlogged', '.mxmainmenu', '.mxbottom']) {
			const to = now.querySelector(s);
			if (!was.querySelector(s).isEqualNode(to)) sync(frame.top.querySelector(s), to);
		}
		frame.html = html;
	}
	return frame.top;
}
export function siteChrome({ active } = {}) {
	const here = active || pageName(), w = loadWallet(), html = chromeHtml(here, w, net);
	const page = document.getElementById('page');
	const top = frameTop(html), box = top.querySelector('#mxcontent');
	chromeKeep(here, w);
	if (!top.isConnected) document.body.prepend(top);
	const lo = top.querySelector('#mxlogout');
	if (lo) lo.onclick = e => {
		e.preventDefault();
		if (!w.guest) { logout(); return; }
		// visiteur : sa partie n'est liée qu'à ce navigateur, elle est perdue s'il se déconnecte sans créer de compte
		sitePopup(`<p><b>Vous jouez en visiteur.</b></p><p>Vous pourrez reprendre cette partie dans ce navigateur avec « Reprendre ma partie »,
			mais pas depuis un autre appareil, ni si les cookies sont effacés. Créez plutôt un compte : c'est gratuit et la partie est conservée.</p>`,
			[['Créer mon compte', () => go('./#inscription')], ['Me déconnecter', () => logout()], ['Annuler', null]]);
	};
	if (!box.contains(page)) box.appendChild(page);
	page.style.display = '';
	pagePlaced(shown ? page : box);
	showAnnounce(box);
	siteReady.then(() => {
		box.querySelector('.siteMaintenance')?.remove();
		if (net.maintenanceOn) top.querySelector('#mxcontent').insertAdjacentHTML('afterbegin',
			'<div class="siteMaintenance">Mode maintenance actif : seuls les administrateurs peuvent jouer. <a href="admin">Panneau admin</a></div>');
	});
	siteReady.then(() => notifChrome(top));
}

// contenu d'une annonce (aussi pour son aperçu dans le panneau admin) : première ligne en titre quand il y en a plusieurs,
// mise en forme et smileys comme sur le forum
export function announceHtml(text) {
	const lines = String(text).trim().split('\n'), title = lines.length > 1 ? lines.shift() : '';
	return `${title ? `<div class="antitle">${formatPost(title)}</div>` : ''}<div class="antext">${formatPost(lines.join('\n').trim(), false, false, true)}</div>`;
}
// annonce générale de l'admin, en haut de chaque page, jusqu'à ce que le joueur la ferme (une nouvelle annonce revient)
async function showAnnounce(box) {
	await siteReady;
	const a = net.announce;
	if (!a || box.querySelector('.siteAnnounce') || localStorage.getItem('kube.announceSeen') === String(a.at)) return;
	const el = document.createElement('div');
	el.className = 'siteAnnounce';
	el.innerHTML = `${announceHtml(a.text)}<a href="#" title="Fermer" aria-label="Fermer"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg></a>`;
	el.querySelector(':scope > a').onclick = e => {
		e.preventDefault();
		try { localStorage.setItem('kube.announceSeen', String(a.at)); } catch (err) { }
		el.remove();
	};
	box.prepend(el);
}

// pastille des photos à modérer (lien Admin)
const modBadge = (n = net) => n.modPhotos ? `<span class="modcount" title="${n.modPhotos} photo${n.modPhotos > 1 ? 's' : ''} à modérer">${n.modPhotos > 99 ? '99+' : n.modPhotos}</span>` : '';

// textures : l'image et sa description. hash : empreinte (SHA-256 de atlas.png puis atlas.json) des octets vraiment chargés, envoyée
// avec chaque photo (le serveur la compare à celle de ses textures : server/game/photoverif.mjs). Revalidées à chaque chargement
// (no-cache : 304 si rien n'a changé), sinon une ancienne image gardée par le navigateur après une mise à jour ferait retenir les photos
export function loadAtlas() {
	net.busy++;
	return scoped(readAtlas().finally(() => { net.busy--; }));
}
async function readAtlas() {
	const get = f => fetch(f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(f + ' : ' + r.status); return r.arrayBuffer(); });
	const [png, json] = await Promise.all([get('tex/atlas.png'), get('tex/atlas.json')]);
	const url = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
	const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
	const meta = JSON.parse(new TextDecoder().decode(json));
	let hash = null;
	try {
		const all = new Uint8Array(png.byteLength + json.byteLength);
		all.set(new Uint8Array(png), 0); all.set(new Uint8Array(json), png.byteLength);
		hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map(b => b.toString(16).padStart(2, '0')).join('');
	} catch (e) { }   // (page sans HTTPS : pas de crypto.subtle)
	return { img, meta, hash };
}

export function fileProtocolWarning(el) {
	if (location.protocol !== 'file:') return false;
	el.innerHTML = `<p class="warn">Kube doit être servi par un petit serveur web local : lancez <b>lancer-serveur.bat</b>
	(ou <code>python -m http.server 8080</code> dans ce dossier), puis ouvrez <a href="http://localhost:8080/">http://localhost:8080/</a>.</p>`;
	return true;
}

// boutons de mise en forme sous une zone de texte (codes **...**, //...//, voir formatPost dans save.js) ; games : bouton des petits jeux (dés...)
// rewards : bouton « Mes récompenses » (connecté seulement) : insère {r=clé} d'une récompense débloquée
export function formatTools(id, games = false, rewards = true) {
	return `<div class="formatbar"><a href="#" data-wrap="**" data-for="${id}" title="Gras : **texte**"><b>G</b></a><a href="#" data-wrap="//" data-for="${id}" title="Italique : //texte//"><i>I</i></a><a href="#" data-wrap="__" data-for="${id}" title="Souligné : __texte__"><u>S</u></a><a href="#" data-wrap="~~" data-for="${id}" title="Barré : ~~texte~~"><s>B</s></a><a href="#" data-wrap="||" data-for="${id}" title="Spoiler, caché tant qu'on ne clique pas dessus : ||texte||"><svg class="spico" viewBox="0 0 16 10" aria-hidden="true"><path d="M1 5C3 2 5.4 .8 8 .8S13 2 15 5c-2 3-4.4 4.2-7 4.2S3 8 1 5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="8" cy="5" r="2.3" fill="currentColor"/></svg></a><a href="#" data-quote data-for="${id}" title="Citation : > au début de la ligne">»</a><a href="#" data-link data-for="${id}" title="Lien : [texte](https://adresse)"><svg class="lkico" viewBox="0 0 16 10" aria-hidden="true"><path d="M7 2.2H4.3a2.8 2.8 0 0 0 0 5.6H7M9 2.2h2.7a2.8 2.8 0 0 1 0 5.6H9M5 5h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></a>${games
		? `<a href="#" class="gamesbtn" title="Jeux : dés, pile ou face, cartes..."><img src="img/forum/dices_alone.gif" alt="Jeux"></a><span class="gamesbar">${GAMES
			.map(([c, im, l]) => `<img src="img/forum/${im}.png" title="${l} : ${c}" data-c="${c}" data-for="${id}" alt="">`).join('')}</span>` : ''}${rewards && net.logged
		? `<a href="#" class="rewbtn" data-for="${id}" title="Mes récompenses : en montrer une dans le message"><img src="img/icons/play.gif" alt="Récompenses"></a><span class="rewbar"></span><a href="#" class="phobtn" data-for="${id}" title="Mes photos : en montrer une dans le message"><img src="img/icons/photo.gif" alt="Photos"></a><span class="phobar"></span>` : ''}</div>`;
}
// récompenses débloquées du joueur connecté (une seule demande par page)
let myRewards = null;
// ses dernières photos (une seule demande par page)
let myPhotos = null;
const PHOTOS_SHOWN = 12;
// photo retirée ou masquée depuis le message : sa miniature n'est plus servie (404), on l'écrit au lieu d'une image cassée
document.addEventListener('error', e => {
	const a = e.target.closest?.('a.fphoto');
	if (a) a.replaceWith(Object.assign(document.createElement('span'), { className: 'fphotogone', textContent: '[photo retirée]' }));
}, true);
const insertAt = (t, c) => {
	const p = t.selectionStart ?? t.value.length;
	t.value = t.value.slice(0, p) + c + t.value.slice(t.selectionEnd ?? p);
	t.focus();
	t.setSelectionRange(p + c.length, p + c.length);
};
// cadre de l'aperçu selon l'endroit : les mêmes éléments et les mêmes classes que le message publié, pour que les mêmes règles CSS
// s'appliquent (couleurs, liens, titres, images) ; {} : le message. plain : textes de l'admin
const PREVIEW_FRAMES = {
	forum: '<ul class="msg"><li><div class="msgcont"><div class="contentforum fpbody">{}</div></div></li></ul>',   // forums, photos
	zone: '<table class="table forum"><tr><td class="msg fpbody">{}</td></tr></table>',
	mail: '<div class="messagemail fpbody">{}</div>',
	group: '<div class="gtext fpbody">{}</div>',   // présentation et pages d'un groupe
	plain: '<div class="fpbody">{}</div>',
};
const paidRewards = () => myRewards ||= api('rewards').then(r => new Set(r.paid));
let paidNow = null;
// récompenses {r=…} de l'aperçu : seulement les siennes, 20 au plus, comme le serveur à l'envoi (server/game/jeux.mjs rewardCodes) ;
// celles déjà dans le message qu'on modifie (before) restent
function ownRewards(text, before, again) {
	if (!net.logged || !/\{r=/.test(text)) return text;
	if (!paidNow) { paidRewards().then(p => { paidNow = p; again(); }, () => { myRewards = null; }); return text; }
	let n = 0;
	return text.replace(REWARD_RE, (m, k) => (paidNow.has(k) || before.includes(m)) && ++n <= 20 ? m : '');
}
// preview(texte, again) -> HTML : aperçu du message, sous les smileys, pendant qu'on écrit (previewPost de save.js, mêmes options que le
// message affiché dans la page) ; again : à appeler pour refaire l'aperçu (réponse du serveur arrivée). kind : PREVIEW_FRAMES ;
// before : texte du message qu'on modifie
export function bindFormatTools(root, preview, kind = 'plain', before = '') {
	if (preview) root.querySelectorAll('.formatbar').forEach(bar => {
		const t = document.getElementById(bar.querySelector('[data-for]').dataset.for);
		if (t.dataset.preview) return;   // déjà fait (message en cours de modification plus haut dans la page)
		t.dataset.preview = 1;
		const box = document.createElement('div');
		box.className = 'fpreview fp-' + kind;
		box.innerHTML = '<b>Aperçu</b><div></div>';
		const again = () => { box._v = null; show(); };
		const show = () => {
			const v = t.value.trim();
			box.hidden = !v;
			if (box._v === v) return;
			box._v = v;
			// présentation d'un groupe : le serveur y garde toutes les récompenses écrites
			box.lastChild.innerHTML = v ? PREVIEW_FRAMES[kind].replace('{}', () => preview(kind === 'group' ? v : ownRewards(v, before, again), again)) : '';
		};
		show();
		(bar.parentNode.querySelector('.smileybar') || bar).after(box);
		for (const ev of ['input', 'change']) t.addEventListener(ev, show);
		bar.parentNode.addEventListener('click', show);   // boutons et smileys : ils écrivent dans le champ sans évènement « input »
	});
	root.querySelectorAll('.formatbar [data-quote]').forEach(a => a.onclick = e => {
		e.preventDefault();
		const t = document.getElementById(a.dataset.for), v = t.value, s = t.selectionStart ?? v.length, en = t.selectionEnd ?? s;
		// les lignes entières de la sélection
		const from = s ? v.lastIndexOf('\n', s - 1) + 1 : 0, to = v.indexOf('\n', en) < 0 ? v.length : v.indexOf('\n', en);
		const q = (v.slice(from, to) || 'texte').replace(/^/gm, '> ');
		t.value = v.slice(0, from) + q + v.slice(to);
		t.focus();
		t.setSelectionRange(from === to ? from + 2 : from + q.length, from + q.length);
	});
	// lien : [texte](https://…) ; la sélection devient le texte (ou l'adresse, si c'en est une), le curseur va sur ce qui reste à écrire
	root.querySelectorAll('.formatbar [data-link]').forEach(a => a.onclick = e => {
		e.preventDefault();
		const t = document.getElementById(a.dataset.for), s = t.selectionStart ?? t.value.length, en = t.selectionEnd ?? s;
		const sel = t.value.slice(s, en), url = /^https?:\/\/\S+$/i.test(sel), label = url || !sel ? 'texte' : sel.replace(/\s+/g, ' ');
		insertAt(t, `[${label}](${url ? sel : 'https://'})`);
		if (url || !sel) t.setSelectionRange(s + 1, s + 1 + label.length);
		else t.setSelectionRange(s + label.length + 3, s + label.length + 11);
	});
	root.querySelectorAll('.formatbar .rewbtn').forEach(a => a.onclick = e => {
		e.preventDefault();
		const bar = a.nextElementSibling;
		if (bar.classList.toggle('on') && !bar.dataset.done) {
			bar.textContent = '...';
			paidRewards().then(paid => {
				const mine = REWARDS.filter(r => paid.has(r.k));
				bar.dataset.done = 1;
				bar.innerHTML = mine.length ? mine.map(r => `<img src="${r.icon}" title="${esc(r.label)}" data-k="${r.k}" alt="">`).join('') : '<small>Aucune récompense débloquée.</small>';
				bar.querySelectorAll('img').forEach(im => im.onclick = () => insertAt(document.getElementById(a.dataset.for), `{r=${im.dataset.k}}`));
			}, () => { myRewards = null; bar.textContent = 'Impossible de lire vos récompenses.'; });
		}
	});
	root.querySelectorAll('.formatbar .phobtn').forEach(a => a.onclick = e => {
		e.preventDefault();
		const bar = a.nextElementSibling;
		if (bar.classList.toggle('on') && !bar.dataset.done) {
			bar.textContent = '...';
			// ses dernières photos visibles (pas celles qui attendent leur vérification : leur miniature n'est pas publique)
			(myPhotos ||= api('photo_list').then(r => r.photos.filter(p => !p.held).slice(0, PHOTOS_SHOWN))).then(list => {
				bar.dataset.done = 1;
				bar.innerHTML = list.length ? list.map(p => `<img src="${esc(p.thumb)}" title="${esc(p.title)}" data-id="${p.id}" alt="">`).join('')
					: '<small>Aucune photo pour l\'instant : prenez-en une en jeu avec un appareil photo.</small>';
				bar.querySelectorAll('img').forEach(im => im.onclick = () => insertAt(document.getElementById(a.dataset.for), `{photo=${im.dataset.id}}`));
			}, () => { myPhotos = null; bar.textContent = 'Impossible de lire vos photos.'; });
		}
	});
	root.querySelectorAll('.formatbar .gamesbtn').forEach(a => a.onclick = e => { e.preventDefault(); a.nextElementSibling.classList.toggle('on'); });
	root.querySelectorAll('.formatbar .gamesbar img').forEach(im => im.onclick = () => {
		const t = document.getElementById(im.dataset.for), p = t.selectionStart ?? t.value.length;
		t.value = t.value.slice(0, p) + im.dataset.c + t.value.slice(t.selectionEnd ?? p);
		t.focus();
		t.setSelectionRange(p + im.dataset.c.length, p + im.dataset.c.length);
	});
	root.querySelectorAll('.formatbar a[data-wrap]').forEach(a => a.onclick = e => {
		e.preventDefault();
		const t = document.getElementById(a.dataset.for), w = a.dataset.wrap;
		const s = t.selectionStart ?? t.value.length, en = t.selectionEnd ?? s;
		const sel = t.value.slice(s, en) || 'texte';
		t.value = t.value.slice(0, s) + w + sel + w + t.value.slice(en);
		t.focus();
		t.setSelectionRange(s + w.length, s + w.length + sel.length);
	});
}

// popup du site (.sitePopup)
export function sitePopup(html, buttons = [['Continuer', null]]) {
	const ov = document.createElement('div');
	ov.className = 'popupOverlay';
	ov.innerHTML = `<div class="sitePopup"><div class="popupbottom"><div class="popupbg">${html}
		<p>${buttons.map((b, i) => `<a href="#" class="button" data-i="${i}">${b[0]}</a>`).join(' ')}</p></div></div></div>`;
	(document.fullscreenElement || document.body).appendChild(ov);   // en plein écran, seul l'élément du jeu est affiché
	ov.querySelectorAll('a.button').forEach(a => a.onclick = e => {
		e.preventDefault();
		const cb = buttons[+a.dataset.i][1];
		if (cb && cb(ov) === false) return;
		ov.remove();
	});
	return ov;
}

// lien vers la page d'un joueur (forum, photos...) : la sienne (Ma page), ou la fiche publique d'un autre, par son numéro de
// joueur (joueur?id=N) quand le serveur le donne, sinon par son pseudo (joueur?u=pseudo, que la fiche remplace par son numéro)
export function userPage(name, id) {
	if (!name || name === 'Modération') return '#';
	const w = loadWallet();
	const mine = id && w.id ? id === w.id : name.toLowerCase() === (w.pseudo || '').toLowerCase();
	return mine ? 'mapage' : id ? 'joueur?id=' + id : 'joueur?u=' + encodeURIComponent(name);
}

export function requireRegistered() {
	if (!isRegistered()) { location.replace('./'); return false; }
	return true;
}

export { loadWallet, saveWallet, loadState };

// ------------------------------------------------------------------ habillage affiché tout de suite
// Sans attendre le serveur (sinon, seulement le fond de la page) : barre, bannière et menu selon le compte connu de ce navigateur et
// ce que le serveur en avait dit à la page d'avant (kube.chrome). siteChrome le corrige s'il a changé, et y met la page.
const CHROME = 'kube.chrome';
function chromeKeep(here, w) {
	try {
		const old = JSON.parse(localStorage.getItem(CHROME)) || {};
		localStorage.setItem(CHROME, JSON.stringify({ id: w.id ?? null, online: net.online, group: net.group, groupAsks: net.groupAsks, modPhotos: net.modPhotos,
			pages: { ...old.pages, [pageName()]: here } }));
	} catch (e) { }
}
function earlyChrome() {
	if (!document.getElementById('page')) return;
	const w = loadWallet();
	let n = null;
	try { n = JSON.parse(localStorage.getItem(CHROME)); } catch (e) { }
	if (n?.id !== (w.id ?? null)) n = { online: true };   // première visite, ou autre compte
	const top = frameTop(chromeHtml(n.pages?.[pageName()] || pageName(), w, n));
	top.querySelector('#mxcontent').style.minHeight = '100vh';   // le pied de page ne passe pas à l'écran avant le contenu
	if (n.online && w.registered && !w.guest) notifEarly(top, w.id);
	document.body.prepend(top);
}
earlyChrome();
navStart({
	account,
	enter(ready) {
		siteReady = ready;
		myRewards = myPhotos = null;
		notifClose();
		document.querySelectorAll('.popupOverlay, .pseudoComplete').forEach(el => el.remove());
	},
});

// « Jouer » et l'accueil (qui renvoie un joueur connecté au jeu) : directement la page où ils mènent, le choix de la zone si la journée
// n'est pas commencée. Une page qui renvoie à une autre laisserait voir le fond seul entre les deux
addEventListener('click', e => {
	const a = e.target.closest?.('a[href]'), w = loadWallet();
	if (!a || !w.registered || !w.id || w.guest) return;
	const href = a.getAttribute('href');
	if (href === 'play' || href === './') a.href = dayStarted(loadState()) ? 'play' : 'choisir';
}, true);
// vrais chargements : page demandée dès qu'on survole son lien (navigateurs qui le permettent), seulement le fichier, aucune action.
// Entre les autres pages du site, nav.js s'en charge
if (HTMLScriptElement.supports?.('speculationrules')) {
	const s = document.createElement('script');
	s.type = 'speculationrules';
	const names = inSite() ? ['play', 'choisir'] : ['play', 'choisir', 'carte', 'boutique', 'garderobe', 'mapage', 'joueur', 'aide', 'forums', 'forum', 'groupes', 'groupe', 'photos', 'photo',
		'classement', 'messages', 'reglages', 'jetons', 'louer', 'nouveautes'];
	s.textContent = JSON.stringify({ prefetch: [{ where: { href_matches: names.flatMap(p => [p, p + '\\?*']) }, eagerness: 'moderate' }] });
	document.head.append(s);
}
