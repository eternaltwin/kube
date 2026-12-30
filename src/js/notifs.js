// Barre du haut : cloche des notifications (liste déroulante, réglages) et enveloppe de la messagerie (page messages), chacune
// avec son chiffre blanc cerné de noir comme sur Muxxu ; rappel pendant la partie (bandeau en haut + message vert dans le panneau).
// Serveur : server/game/notifs.mjs (actions notifs, notif_read, notif_prefs ; « nf » dans les réponses de me et de poll,
// nf.m pour la messagerie, server/game/messages.mjs).
import { net, api } from './net.js';
import { go } from './nav.js';
import { esc } from './text.js';
import { formatPost } from './save.js';

const ICON = {
	like: '<img class="ic" src="img/icons/home.gif" alt="">',
	comment: '<img class="ic" src="img/icons/forum.gif" alt="">',
	follow: '<img class="ic" src="img/icons/forum.gif" alt="">',
	mention: '<img class="ic" src="img/icons/forum.gif" alt="">',
	rent: '<img class="ic" src="img/icons/gerer.gif" alt="">',
	top: '<img class="ic" src="img/icons/r_photos50.png" alt="">',
	patch: '<img class="ic" src="img/icons/tuto.gif" alt="">',
	group: '<img class="ic ic17" src="img/icons/membres.gif" alt="">',
	ginvite: '<img class="ic ic17" src="img/icons/membres.gif" alt="">', gask: '<img class="ic ic17" src="img/icons/membres.gif" alt="">', gok: '<img class="ic ic17" src="img/icons/membres.gif" alt="">',
	gtopic: '<img class="ic" src="img/icons/forum.gif" alt="">',
	gchef: '<img class="ic ic17" src="img/icons/membres.gif" alt="">', gdiss: '<img class="ic ic17" src="img/icons/membres.gif" alt="">', gdissno: '<img class="ic ic17" src="img/icons/membres.gif" alt="">',
	gno: '<img class="ic" src="img/icons/locked.gif" alt="">',
	msg: '<img class="ic ic17" src="img/icons/message.gif" alt="">',   // image de 17 px : à sa taille, sinon déformée
};
const PREFS = [
	['like', 'like', 'on aime une de mes photos'],
	['comment', 'comment', 'on commente une de mes photos'],
	['follow', 'follow', 'on commente une photo que j\'ai commentée'],
	['mention', 'mention', 'on me mentionne sur le forum (@pseudo)'],
	['rent', 'rent', 'ma location se termine bientôt'],
	['top', 'top', 'ma photo entre dans les plus aimées'],
	['patch', 'patch', 'un nouveau patchnote est publié'],
	['group', 'group', 'invitation, demande ou réponse d\'un groupe, place de chef, dissolution'],
	['gfollow', 'gtopic', 'on répond dans un sujet de groupe que je suis'],
	['gnews', 'group', 'il y a du nouveau dans mes groupes (icône sur « Groupes »)'],
	['game', null, 'rappel pendant que je joue'],
];

// li : lien de la cloche, mli : lien de l'enveloppe (dans la même case de la barre)
let li = null, mli = null, drop = null, prefs = null, list = [], showSets = false;
let mdrop = null;   // aperçu de la messagerie (sous l'enveloppe)
let state = { n: 0, top: 0, game: 1, m: { n: 0, top: 0 } }, known = false;   // dernier « nf » reçu ; known : un compte a déjà été reçu
const listeners = [];

export function ago(t) {
	const s = Math.max(0, (Date.now() - t) / 1000);
	if (s < 90) return 'à l\'instant';
	if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
	if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
	if (s < 172800) return 'hier';
	return `il y a ${Math.round(s / 86400)} jours`;
}
const q = t => `<q>${esc(t)}</q>`;
const who = it => {
	const a = it.actors || [];
	// « Modération » (message d'un admin au nom de la modération), ou compte Eternaltwin sans joueur Kube (forum relié) : pas de page
	const first = it.mod || it.ext ? `<b>${esc(a[0])}</b>`
		: `<a href="${it.actorId ? 'joueur?id=' + it.actorId : 'joueur?u=' + encodeURIComponent(a[0] || '')}">${esc(a[0] || '?')}</a>`;
	return a.length > 1 ? `${first} et <b>${a.length - 1} ${a.length > 2 ? 'autres' : 'autre'}</b>` : first;
};
const grp = it => `<b>[${esc(it.group.tag)}] ${esc(it.group.name)}</b>`;
// texte d'une notification (HTML) et lien où elle mène
export function notifText(it) {
	switch (it.kind) {
		case 'like': return `${who(it)} ${it.actors.length > 1 ? 'aiment' : 'aime'} votre photo ${q(it.title)}`;
		case 'comment': return `${who(it)} a commenté votre photo ${q(it.title)} : « ${esc(it.text)} »`;
		case 'follow': return `${who(it)} a aussi commenté la photo ${q(it.title)} : « ${esc(it.text)} »`;
		case 'rent': {
			const d = Math.max(0, it.until - Date.now()), h = Math.round(d / 3600000);
			const when = h < 1 ? 'dans moins d\'une heure' : h < 36 ? `dans ${h} h` : `dans ${Math.round(h / 24)} jours`;
			return `Votre location de la zone <b>[${it.zx},${it.zy}]</b> se termine ${when}. <a href="${notifHref(it)}">Prolonger</a>`;
		}
		case 'mention': return `${who(it)} vous a mentionné dans ${q(it.title)} : « ${esc(it.text)} »`;
		case 'top': return `Votre photo ${q(it.title)} est dans les plus aimées de la semaine !`;
		case 'patch': return `Nouveau patchnote : ${q(it.title)}`;
		case 'ginvite': return `${who(it)} vous invite dans le groupe ${grp(it)}`;
		case 'gask': return `${who(it)} demande à entrer dans votre groupe ${grp(it)}`;
		case 'gok': return `Vous faites maintenant partie du groupe ${grp(it)} !`;
		case 'gtopic': return `${who(it)} a répondu dans le sujet ${q(it.title)} du groupe ${grp(it)}`;
		case 'gchef': return `${who(it)} vous a nommé chef du groupe ${grp(it)}`;
		case 'gdiss': return `${who(it)} demande la dissolution du groupe ${grp(it)} : votre accord de chef est attendu`;
		case 'gdissno': return `${who(it)} a refusé la dissolution du groupe ${grp(it)} : la demande est annulée`;
		case 'gno': return `Votre demande pour entrer dans le groupe ${grp(it)} a été refusée.`;
	}
	return '';
}
export const notifHref = it => it.kind === 'gtopic' ? `groupe?t=${encodeURIComponent(it.group.tag)}&o=forum&s=${it.topic}#new` : it.group ? `groupe?t=${encodeURIComponent(it.group.tag)}${it.kind === 'gask' ? '&o=membres' : it.kind === 'gdiss' || it.kind === 'gdissno' ? '&o=gerer' : ''}` : it.kind === 'patch' ? `nouveautes#p${it.patch}` : it.kind === 'rent' ? `louer?zx=${it.zx}&zy=${it.zy}` : it.kind === 'mention' ? `forums?t=${it.thread}&m=${it.post}` : it.photo ? `photo?id=${it.photo}` : 'mapage';
const plain = html => { const d = document.createElement('div'); d.innerHTML = html; return d.textContent; };

// ------------------------------------------------------------------ cloche et enveloppe
const howmany = n => n ? `<span class="howmany">${n > 99 ? '99+' : n}</span>` : '';
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
function renderCount() {
	if (!li) return;
	li.innerHTML = `<img src="img/pixel.gif" class="bell" alt="">${howmany(state.n)}`;
	li.classList.toggle('new', state.n > 0);   // animées tant qu'il y a du nouveau
	li.classList.toggle('pn', !!(state.n > 0 && state.p));   // un patchnote non lu : cloche bleue
	li.title = state.n ? `${plural(state.n, 'nouvelle')} notification${state.n > 1 ? 's' : ''}` : 'Notifications';
	const m = state.m?.n || 0;
	mli.innerHTML = `<img src="img/pixel.gif" class="mail" alt="">${howmany(m)}`;
	mli.classList.toggle('new', m > 0);
	mli.title = m ? `Messagerie : ${plural(m, 'discussion')} avec du nouveau` : 'Messagerie';
	if (known && net.me) try { localStorage.setItem('kube.nf', JSON.stringify({ id: net.me.id, n: state.n, p: state.p, m: { n: m } })); } catch (e) { }
}
// nouveau compte de la réponse de me, poll ou notif_read : { n, top, last, game }
export function notifApply(nf) {
	if (!nf || typeof nf !== 'object') return;
	const prev = known ? state : null;
	state = nf; known = true;
	renderCount();
	if (prev) for (const fn of listeners) fn(nf, prev);   // le premier compte reçu ne fait pas de rappel (déjà là avant)
	if (drop && prev && nf.top > prev.top) openList();   // liste ouverte : elle se met à jour
}
// rend de quoi ne plus être prévenu
export function onNotif(fn) { listeners.push(fn); return () => { listeners.splice(listeners.indexOf(fn), 1); }; }
export const notifState = () => state;

// appelé par siteChrome quand le compte est connu
// tant qu'il y a du nouveau, la cloche et l'enveloppe bougent une seconde toutes les 3 s (port.css, .hop)
let hopping = null;
function hop() {
	if (!document.hidden) for (const a of [li, mli]) if (a.classList.contains('new')) a.firstElementChild.classList.add('hop');
}
function mailBox(ul, pu) {
	let box = ul.querySelector('li.mxmail');   // déjà là : habillage affiché d'avance (notifEarly)
	if (!box) {
		box = document.createElement('li');   // une seule case grise : cloche puis enveloppe
		box.className = 'mxmail';
		box.innerHTML = '<a href="#" class="nfbell"></a><a href="messages" class="nfmail"></a>';
		pu.before(box);
	}
	li = box.querySelector('.nfbell'); mli = box.querySelector('.nfmail');
	box.onanimationend = e => e.target.classList.remove('hop');
	hopping ||= setInterval(hop, 3000);
}
// habillage affiché avant la réponse du serveur (site.js) : le dernier compte connu de ce navigateur
export function notifEarly(top, id) {
	const ul = top.querySelector('ul.mxlogged'), pu = ul?.querySelector('li.prevuser');
	if (!pu) return;
	try { const nf = JSON.parse(localStorage.getItem('kube.nf')); if (nf?.id === id) state = nf; } catch (e) { }
	mailBox(ul, pu);
	li.onclick = e => e.preventDefault();
	renderCount();
}
let wired = false;
export function notifChrome(top) {
	if (!net.logged || !net.me || net.me.guest) return;
	const ul = top.querySelector('ul.mxlogged'), pu = ul && ul.querySelector('li.prevuser');
	if (!pu) return;
	mailBox(ul, pu);
	if (net.nf) { state = net.nf; known = true; }
	renderCount();
	li.onclick = e => { e.preventDefault(); closeMsgs(); drop ? closeList() : openList(); };
	mli.onclick = e => { e.preventDefault(); closeList(); mdrop ? closeMsgs() : openMsgs(); };
	if (wired) return;
	wired = true;
	document.addEventListener('click', e => {
		if (drop && !drop.contains(e.target) && !li.contains(e.target)) closeList();
		if (mdrop && !mdrop.contains(e.target) && !mli.contains(e.target)) closeMsgs();
	});
	document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeList(); closeMsgs(); } });
	// pages du site : le chiffre se met à jour de temps en temps (le jeu, lui, le reçoit avec poll)
	if (!document.querySelector('.game')) {
		const tick = async () => { if (document.visibilityState === 'visible' && !drop && !mdrop) try { notifApply((await api('notif_read', { ids: [] })).nf); } catch (e) { } };
		setInterval(tick, 60000);
		document.addEventListener('visibilitychange', tick);
	}
}

// ------------------------------------------------------------------ liste déroulante
export function notifClose() { closeList(); closeMsgs(); }
function closeList() {
	if (drop) drop.remove();
	drop = null;
	li?.classList.remove('open');
}
async function openList() {
	let r;
	try { r = await api('notifs'); } catch (e) { return; }
	list = r.list; prefs = r.prefs;
	if (!drop) {
		drop = document.createElement('div');
		drop.className = 'nfDrop';
		drop.addEventListener('click', e => e.stopPropagation());   // la liste est redessinée : le clic ne doit pas la fermer
		li.closest('ul.mxlogged').appendChild(drop);
		li.classList.add('open');
	}
	render();
}
// patchnote : étiquette « Nouveau », titre en gros et une pastille par section ; un clic ouvre la page Nouveautés
const SECS = [['n', 'img/icons/r_found60.png?v=3', 'nouveauté', 'nouveautés'], ['c', 'img/icons/gerer.gif', 'changement', 'changements'], ['f', 'img/icons/tuto.gif', 'correction', 'corrections']];
function patchLi(it, i) {
	const chips = SECS.filter(([k]) => it.secs[k] > 0).map(([k, src, one, many]) => `<span class="pc"><img src="${src}" alt="">${it.secs[k]} ${it.secs[k] > 1 ? many : one}</span>`).join('');
	return `<li data-i="${i}" class="pn${it.unread ? ' unread' : ''}">${ICON.patch}<div class="pne"><div class="pnh"><span class="pnk"><span class="nb">Nouveau</span> patchnote</span><span class="pnt">${ago(it.date)}</span></div>`
		+ `<b class="pntitle">${esc(it.title)}</b>${chips ? `<div class="pnchips">${chips}</div>` : ''}</div></li>`;
}
function render() {
	const unread = list.some(i => i.unread);
	drop.innerHTML = `<h3>Notifications <small>${unread ? '<a href="#" data-a="all">Tout marquer comme lu</a>' : ''}<a href="#" data-a="sets">${showSets ? 'Fermer' : 'Réglages'}</a></small></h3>
		${showSets ? `<div class="nfSet"><p>Me prévenir quand :</p>${PREFS.map(([k, ic, label]) =>
		`<label><input type="checkbox" data-k="${k}"${prefs[k] ? ' checked' : ''}>${ic ? ICON[ic] : '<img class="ic" src="img/icons/play.gif" alt="">'}${esc(label)}</label>`).join('')}
			<small>Enregistré tout de suite, pour ce compte.</small></div>` : ''}
		${list.length ? `<ul class="nfList">${list.map((it, i) => it.kind === 'patch' && it.secs ? patchLi(it, i) : `<li data-i="${i}"${it.unread ? ' class="unread"' : ''}>${ICON[it.kind] || ''}<span class="tx">${notifText(it)}<span class="tm">${ago(it.date)}</span></span></li>`).join('')}</ul>`
		: '<p class="nfEmpty">Aucune notification pour le moment.</p>'}`;
	drop.querySelector('[data-a="sets"]').onclick = e => { e.preventDefault(); showSets = !showSets; render(); };
	const all = drop.querySelector('[data-a="all"]');
	if (all) all.onclick = async e => {
		e.preventDefault();
		try { const r = await api('notif_read', { all: 1 }); for (const it of list) it.unread = false; notifApply(r.nf); render(); } catch (err) { }
	};
	for (const cb of drop.querySelectorAll('.nfSet input')) cb.onchange = async () => {
		try {
			const r = await api('notif_prefs', { prefs: { [cb.dataset.k]: cb.checked ? 1 : 0 } });
			prefs = r.prefs; notifApply(r.nf);
			openList();
		} catch (err) { cb.checked = !cb.checked; }
	};
	for (const el of drop.querySelectorAll('.nfList li')) el.onclick = async e => {
		const it = list[+el.dataset.i];
		e.preventDefault();
		const href = e.target.closest('a')?.getAttribute('href') || notifHref(it);
		if (it.unread) try { const r = await api('notif_read', { ids: it.ids }); it.unread = false; notifApply(r.nf); } catch (err) { }
		// en jeu : dans un autre onglet, pour ne pas quitter la partie
		if (document.querySelector('.game')) { window.open(href, '_blank', 'noopener'); openList(); }
		else go(href);
	};
}

// ------------------------------------------------------------------ aperçu de la messagerie
// les dernières discussions (non lues en gras), « Nouveau message » et « Tout voir » mènent à la page messages
function closeMsgs() {
	if (mdrop) mdrop.remove();
	mdrop = null;
	mli?.classList.remove('open');
}
async function openMsgs() {
	let r;
	try { r = await api('msg_list', { page: 0 }); } catch (e) { go('messages'); return; }
	notifApply(r.nf);
	if (!mdrop) {
		mdrop = document.createElement('div');
		mdrop.className = 'nfDrop nfMsgs';
		mdrop.addEventListener('click', e => e.stopPropagation());
		mli.closest('ul.mxlogged').appendChild(mdrop);
		mli.classList.add('open');
	}
	const ingame = !!document.querySelector('.game');
	const open = href => { if (ingame) { window.open(href, '_blank', 'noopener'); closeMsgs(); } else go(href); };
	const items = r.threads.slice(0, 6);
	mdrop.innerHTML = `<h3>Messagerie <small><a href="messages?ecrire=1" data-go>Nouveau message</a><a href="messages" data-go>Tout voir${r.total > items.length ? ` (${r.total})` : ''}</a></small></h3>
		${items.length ? `<ul class="nfList">${items.map(t => `<li data-t="${t.id}"${t.unread ? ' class="unread"' : ''}>${ICON.msg}<span class="tx">
			<b>${esc(t.with.length ? t.with.slice(0, 2).join(', ') + (t.with.length > 2 ? ` +${t.with.length - 2}` : '') : 'personne')}</b> · ${esc(t.subject)}
			${t.preview ? `<span class="pv">${t.last ? '' : 'Vous : '}${formatPost(t.preview, true, false)}</span>` : ''}<span class="tm">${ago(t.date)}</span></span></li>`).join('')}</ul>`
		: '<p class="nfEmpty">Aucun message pour le moment.</p>'}`;
	mdrop.querySelectorAll('[data-go]').forEach(a => a.onclick = e => { e.preventDefault(); open(a.getAttribute('href')); });
	mdrop.querySelectorAll('li[data-t]').forEach(el => el.onclick = () => open(`messages?t=${el.dataset.t}`));
}

// ------------------------------------------------------------------ rappel pendant la partie
// ui : l'UI du jeu (noticeLink). Une nouvelle notification (nf.top plus grand) ou un nouveau message (nf.m.top) : bandeau en haut
// et message vert dans le panneau. Un message de l'administration : même si le rappel en jeu est décoché.
function toast(icon, html, more, onclick) {
	const el = document.createElement('div');
	el.className = 'nfToast';
	el.innerHTML = `${icon}<div>${html}${more > 0 ? `<span class="more">+${more} autre${more > 1 ? 's' : ''}</span>` : ''}</div>`;
	(document.fullscreenElement || document.body).appendChild(el);
	requestAnimationFrame(() => el.classList.add('show'));
	setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 600); }, 6000);
	el.onclick = () => { onclick(); el.remove(); };
}
export function notifInGame(ui) {
	onNotif((nf, prev) => {
		const m = nf.m || {}, pm = prev.m || {};
		if (m.last && m.top > (pm.top || 0) && (nf.game || m.last.from === 'Administration')) {
			const href = `messages?t=${m.last.thread}`;
			toast(ICON.msg, `<b>${esc(m.last.from)}</b> vous a écrit : ${q(m.last.subject)}`, m.n - 1, () => window.open(href, '_blank', 'noopener'));
			ui.noticeLink(`${m.last.from} vous a écrit : « ${m.last.subject} »`, 'Lire', href);
			return;
		}
		if (!nf.game || !nf.last || nf.top <= prev.top) return;
		const it = nf.last, html = notifText(it);
		// ouverte depuis le bandeau ou depuis le lien du panneau (« Voir ») : marquée lue, la pastille de l'en-tête suit
		const read = () => api('notif_read', { ids: it.ids }).then(r => notifApply(r.nf), () => { });
		toast(ICON[it.kind] || '', html.replace(/<a [^>]*>([^<]*)<\/a>/g, '<b>$1</b>'), nf.n - 1, () => {
			read();
			window.open(notifHref(it), '_blank', 'noopener');
		});
		ui.noticeLink(plain(html.replace(/ <a [^>]*>Prolonger<\/a>/, '')), it.kind === 'rent' ? 'Prolonger' : 'Voir', notifHref(it), false, read);
	});
}
