// Page « Messagerie » (messages.html), refaite d'après le mailer de Muxxu : boîte de réception (discussions, les non lues en gras),
// une discussion (messages à la suite, réponse), nouveau message (à un ou plusieurs joueurs), joueurs bloqués ; « Signaler » un
// message pour la modération ; « Le staff de Kube » (Nouveau message) : discussion avec les admins, qui répondent sous leur pseudo
// ou au nom de « Modération ». Adresses : messages, messages?page=2, messages?t=12, messages?ecrire=1&a=Pseudo, messages?ecrire=1&staff=1,
// messages?bloques=1.
// Serveur : server/controllers/messages.mjs (actions msg_*).
import { siteChrome, requireRegistered, sitePopup, formatTools, bindFormatTools, net, api, userPage, siteReady, prefetch, current, onLeave, landAt } from '../site.js';
import { SMILEY_BAR, smileySrc, formatPost, previewPost } from '../save.js';
import { esc } from '../text.js';
import { notifApply, notifState, onNotif } from '../notifs.js';
import { pseudoComplete } from '../pseudos.js';

const MAX = 2000;
const q = new URLSearchParams(location.search);
let view = q.get('t') ? 'thread' : q.get('ecrire') ? 'write' : q.has('bloques') ? 'blocks' : 'inbox';
let page = Math.max(0, (+q.get('page') || 1) - 1), thread = +q.get('t') || 0;
if (view === 'inbox') prefetch('msg_list', { page });
if (view === 'thread') prefetch('msg_thread', { id: thread });
if (view === 'blocks') prefetch('msg_blocks');
await siteReady;

const box = document.getElementById('content');
const date = d => {
	const t = new Date(d), now = new Date();
	const time = t.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
	if (t.toDateString() === now.toDateString()) return `Aujourd'hui, ${time}`;
	if (t.toDateString() === new Date(now - 864e5).toDateString()) return `Hier, ${time}`;
	return t.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(t.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }) + `, ${time}`;
};
const TEAM = ['Administration', 'Modération', 'Staff de Kube'];   // noms de l'équipe (server/game/messages.mjs) : pas de fiche, pas de blocage
// réponse au nom de la Modération : comme sur le forum (logo du jeu, étoile dorée, nom en bleu)
const isMod = p => p.admin && p.author === 'Modération';
const who = (name, id) => TEAM.includes(name) ? `<b class="admin">${name}</b>` : `<a href="${userPage(name, id)}">${esc(name)}</a>`;
const oops = e => sitePopup(`<p>${esc(e.message)}</p>`);
const smileys = id => `<div class="smileybar">${SMILEY_BAR.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" data-for="${id}" alt="">`).join('')}</div>`;
function bindEditor(root) {
	bindFormatTools(root, v => previewPost(v, true, true, true), 'mail');
	root.querySelectorAll('.smileybar img').forEach(im => im.onclick = () => {
		const t = document.getElementById(im.dataset.for), pos = t.selectionStart ?? t.value.length;
		t.value = t.value.slice(0, pos) + im.dataset.c + t.value.slice(t.selectionEnd ?? pos);
		t.focus();
		t.setSelectionRange(pos + im.dataset.c.length, pos + im.dataset.c.length);
	});
}
const go = (v, extra = '') => { history.pushState(null, '', 'messages' + extra); view = v; show(); };

function menu() {
	const n = notifState().m?.n || 0;
	const items = [['inbox', '', `Boîte de réception${n ? ` <span class="n">(${n})</span>` : ''}`], ['write', '?ecrire=1', 'Nouveau message'], ['blocks', '?bloques=1', 'Joueurs bloqués']];
	const ul = document.getElementById('menu');
	ul.innerHTML = items.map(([v, u, l]) => `<li${view === v ? ' class="selected"' : ''}><a href="messages${u}" data-v="${v}">${l}</a></li>`).join('');
	ul.querySelectorAll('a').forEach(a => a.onclick = e => { e.preventDefault(); if (a.dataset.v === 'inbox') page = 0; go(a.dataset.v, a.getAttribute('href').slice(8)); });
}

// ------------------------------------------------------------------ boîte de réception
async function inbox() {
	let r;
	try { r = await api('msg_list', { page }); } catch (e) { box.innerHTML = `<p>${esc(e.message)}</p>`; return; }
	notifApply(r.nf); menu();
	const n = Math.ceil(r.total / r.per);
	box.innerHTML = `<table class="nicetable"><thead><tr><th class="messth1">Avec</th><th class="messth2">Sujet</th><th class="messth3" title="Messages">#</th><th class="messth4">Date</th></tr></thead>
		<tbody>${r.threads.length ? r.threads.map(t => `<tr data-t="${t.id}"${t.unread ? ' class="unread"' : ''}>
			<td class="from"><input type="checkbox" value="${t.id}" title="Sélectionner">${t.admin || t.staff ? '<img class="ic" src="img/icons/message.gif" alt="">' : ''}${t.with.length
				? esc(t.with.slice(0, 2).join(', ')) + (t.with.length > 2 ? ` <small>+${t.with.length - 2}</small>` : '') : '<i>personne</i>'}</td>
			<td class="subject">${esc(t.subject)}${t.unread && t.last && t.posts > 1 ? ` <small>— ${esc(t.last)} a répondu</small>` : ''}</td>
			<td class="cpt">${t.posts}</td><td class="date">${date(t.date)}</td></tr>`).join('')
			: '<tr><td colspan="4" class="empty">Aucun message pour le moment.<br>Pour écrire à un joueur : « Nouveau message », ou le bouton de sa fiche.</td></tr>'}</tbody></table>
		<ul class="submenu">${r.threads.length ? '<li class="txt"><a href="#" id="selall">Tout sélectionner</a><a href="#" id="del">Supprimer la sélection</a></li>' : ''}
			<li class="mright"><a href="messages?ecrire=1" class="buttongreen" id="write">Écrire</a></li>
			${n > 1 ? `<li class="mright pages">${Array.from({ length: n }, (_, i) => i === page ? `<b>${i + 1}</b>` : `<a href="#" data-p="${i}">${i + 1}</a>`).join('')}</li>` : ''}</ul>`;
	box.querySelectorAll('tr[data-t]').forEach(tr => tr.onclick = e => {
		if (e.target.closest('input')) return;
		// clic sur le pseudo, à côté de la case : coche ou décoche (le sujet, lui, ouvre la discussion)
		const from = e.target.closest('td.from');
		if (from) { const c = from.querySelector('input'); c.checked = !c.checked; return; }
		thread = +tr.dataset.t; go('thread', `?t=${thread}`);
	});
	box.querySelectorAll('[data-p]').forEach(a => a.onclick = e => { e.preventDefault(); page = +a.dataset.p; go('inbox', page ? `?page=${page + 1}` : ''); });
	box.querySelector('#write').onclick = e => { e.preventDefault(); go('write', '?ecrire=1'); };
	const sa = box.querySelector('#selall');
	if (sa) sa.onclick = e => { e.preventDefault(); const cbs = [...box.querySelectorAll('td.from input')], on = cbs.some(c => !c.checked); cbs.forEach(c => c.checked = on); };
	const del = box.querySelector('#del');
	if (del) del.onclick = e => {
		e.preventDefault();
		const ids = [...box.querySelectorAll('td.from input:checked')].map(c => +c.value);
		if (!ids.length) return sitePopup('<p>Cochez d\'abord les discussions à supprimer.</p>');
		sitePopup(`<p>Supprimer ${ids.length > 1 ? `ces ${ids.length} discussions` : 'cette discussion'} de votre boîte ?</p><p><small>Elle revient si quelqu'un y répond.</small></p>`,
			[['Supprimer', () => { api('msg_delete', { ids }).then(r => { notifApply(r.nf); show(); }, oops); }], ['Annuler', null]]);
	};
}

// ------------------------------------------------------------------ une discussion
async function readThread() {
	let r;
	try { r = await api('msg_thread', { id: thread }); }
	catch (e) { box.innerHTML = `<p style="margin:15px 0">${esc(e.message)}</p><p><a href="messages" class="button">Retour</a></p>`; menu(); return; }
	notifApply(r.nf); menu();
	const t = r.thread;
	document.title = `Kube - ${t.subject}`;
	const blockable = t.admin ? [] : t.with.filter(w => !TEAM.includes(w));
	box.innerHTML = `<table class="readmessag"><tr><th><p class="messname">Sujet : <span>${esc(t.subject)}</span></p>
			<p class="godown">${t.with.length ? `avec ${t.with.map(who).join(', ')}` : 'plus personne d\'autre'}${t.posts.length > 2 ? ` · <a href="#reply">dernier message</a>` : ''}</p></th></tr>
		${t.posts.map((p, i) => `<tr class="${i % 2 ? 'even' : ''}"><td class="tdwithshad"><div class="bgmailermessage" id="m${p.id}">
			<div class="usernameavatar">
				<div class="avatar40"><div class="corneravatar40"></div><img src="${isMod(p) ? 'favicon.ico' : p.avatar || 'img/muxxu/basic/avatar.gif'}" alt=""></div>
				<p class="username${isMod(p) ? ' mod' : p.admin ? ' admin' : ''}">${isMod(p) ? '<img class="staff" src="img/muxxu/forum/mode.gif" alt="" title="Modération"> Modération' : p.admin ? p.author : who(p.author, p.pid)}</p>
				<p class="date">${date(p.date)}</p>
			</div>
			<div class="messagemail${p.text === null ? ' hidden' : ''}">${p.text === null ? 'Message masqué par la modération.' : formatPost(p.text, true, true, true)}</div>
			${!p.mine && !p.admin && p.text !== null ? `<div class="msgtools"><a href="#" data-rep="${p.id}">Signaler</a></div>` : ''}
		</div></td></tr>`).join('')}</table>
		${t.canReply ? `<table class="writemessage" id="reply"><tr><th>Répondre</th><td><textarea class="field textmessage" id="rtext" maxlength="${MAX}"></textarea>
			${formatTools('rtext', true)}${smileys('rtext')}</td></tr>
			${t.asMod ? `<tr><th></th><td><label class="modchk"><input type="checkbox" id="rmod"> Répondre au nom de la <b>Modération</b> <small>(sans votre pseudo)</small></label></td></tr>` : ''}
			<tr><th></th><td><a href="#" class="buttongreen" id="rsend">Envoyer</a></td></tr></table>`
		: `<p class="noreply">${t.with.length ? 'Vous ne pouvez plus répondre dans cette discussion.' : 'Plus personne d\'autre dans cette discussion.'}</p>`}
		<ul class="submenu"><li><a href="messages" class="button" id="back">Retour</a></li><li><a href="#" class="button" id="del">Supprimer</a></li>
			${blockable.map(w => `<li class="txt"><a href="#" data-block="${esc(w)}">Bloquer ${esc(w)}</a></li>`).join('')}</ul>`;
	bindEditor(box);
	box.querySelector('#back').onclick = e => { e.preventDefault(); go('inbox', page ? `?page=${page + 1}` : ''); };
	box.querySelector('#del').onclick = e => {
		e.preventDefault();
		sitePopup('<p>Supprimer cette discussion de votre boîte ?</p><p><small>Elle revient si quelqu\'un y répond.</small></p>',
			[['Supprimer', () => { api('msg_delete', { ids: [t.id] }).then(r => { notifApply(r.nf); go('inbox'); }, oops); }], ['Annuler', null]]);
	};
	const send = box.querySelector('#rsend');
	if (send) send.onclick = async e => {
		e.preventDefault();
		const ta = document.getElementById('rtext'), text = ta.value.trim();
		if (!text || send.dataset.busy) return;
		send.dataset.busy = 1;
		try { await api('msg_reply', { id: t.id, text, mod: document.getElementById('rmod')?.checked ? 1 : 0 }); await readThread(); scrollTo(0, document.body.scrollHeight); }
		catch (err) { delete send.dataset.busy; oops(err); }
	};
	box.querySelectorAll('[data-rep]').forEach(a => a.onclick = e => {
		e.preventDefault();
		sitePopup(`<p>Signaler ce message à la modération ?</p><p><small>Les modérateurs pourront lire cette discussion.</small></p>
			<p><input class="field" id="why" maxlength="200" placeholder="Pourquoi ? (facultatif)" style="width:260px"></p>`,
			[['Signaler', () => {
				api('msg_report', { post: +a.dataset.rep, reason: document.getElementById('why').value.trim() })
					.then(() => { a.outerHTML = '<span>Signalé</span>'; sitePopup('<p>Merci, le message a été signalé.</p>'); }, oops);
			}], ['Annuler', null]]);
	});
	box.querySelectorAll('[data-block]').forEach(a => a.onclick = e => {
		e.preventDefault();
		const w = a.dataset.block;
		sitePopup(`<p>Bloquer <b>${esc(w)}</b> ?</p><p><small>Ce joueur ne pourra plus vous écrire ni vous répondre. Vous pourrez le débloquer dans « Joueurs bloqués ».</small></p>`,
			[['Bloquer', () => { api('msg_blocks', { pseudo: w, on: 1 }).then(() => { a.outerHTML = `<span>${esc(w)} est bloqué</span>`; }, oops); }], ['Annuler', null]]);
	});
	if (location.hash) landAt(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
}

// ------------------------------------------------------------------ nouveau message
function write() {
	menu();
	document.title = 'Kube - Nouveau message';
	const to = q.get('a') || '', team = !(net.me && net.me.admin);   // « Le staff de Kube » : pour les joueurs (pas pour les admins)
	let staff = team && new URLSearchParams(location.search).has('staff');
	box.innerHTML = `<table class="writemessage">
		${team ? `<tr><th></th><td class="wkind"><label><input type="radio" name="wkind" value="0"${staff ? '' : ' checked'}> Un ou plusieurs joueurs</label>
			<label><input type="radio" name="wkind" value="1"${staff ? ' checked' : ''}> Le staff de Kube <small>(plainte, problème, question…)</small></label></td></tr>` : ''}
		<tr><th>À</th><td><span id="wplayers"><input class="field destin" id="wto" maxlength="250" value="${esc(to)}" placeholder="Pseudo du joueur" autocomplete="off">
			<small class="help">Plusieurs joueurs (10 au plus) : séparez les pseudos par des virgules.</small></span>
			<span id="wstaff"><b class="staffto">Staff de Kube</b><small class="help">Pour une plainte, un problème ou une question : l'équipe de Kube vous répondra ici.</small></span></td></tr>
		<tr><th>Sujet</th><td><input class="field subjectto" id="wsub" maxlength="60"></td></tr>
		<tr><th>Message</th><td><textarea class="field textmessage" id="wtext" maxlength="${MAX}"></textarea>${formatTools('wtext', true)}${smileys('wtext')}</td></tr>
		<tr><th></th><td><a href="#" class="buttongreen" id="wsend">Envoyer</a></td></tr></table>`;
	bindEditor(box);
	pseudoComplete(document.getElementById('wto'), 'list');   // Tab complète le pseudo commencé
	const kind = () => {
		document.getElementById('wplayers').hidden = staff; document.getElementById('wstaff').hidden = !staff;
		history.replaceState(null, '', 'messages?ecrire=1' + (staff ? '&staff=1' : to ? '&a=' + encodeURIComponent(to) : ''));
	};
	box.querySelectorAll('[name="wkind"]').forEach(r => r.onchange = () => { staff = r.value === '1'; kind(); document.getElementById(staff ? 'wsub' : 'wto').focus(); });
	kind();
	document.getElementById(to || staff ? 'wsub' : 'wto').focus();
	const send = box.querySelector('#wsend');
	send.onclick = async e => {
		e.preventDefault();
		if (send.dataset.busy) return;
		send.dataset.busy = 1;
		try {
			const r = await api('msg_new', { ...(staff ? { staff: 1 } : { to: document.getElementById('wto').value }), subject: document.getElementById('wsub').value.trim(), text: document.getElementById('wtext').value.trim() });
			thread = r.id; go('thread', `?t=${r.id}`);
		} catch (err) { delete send.dataset.busy; oops(err); }
	};
}

// ------------------------------------------------------------------ joueurs bloqués
async function blocks(arg) {
	menu();
	document.title = 'Kube - Joueurs bloqués';
	let r;
	try { r = await api('msg_blocks', arg); } catch (e) { oops(e); if (arg) return blocks(); box.innerHTML = `<p>${esc(e.message)}</p>`; return; }
	box.innerHTML = `<div class="blocks"><p>Un joueur bloqué ne peut plus vous écrire, ni répondre dans vos discussions. Il n'en est pas averti.</p>
		${r.blocks.length ? `<ul>${r.blocks.map(b => `<li><a href="#" class="unb" data-p="${esc(b.pseudo)}">Débloquer</a>${who(b.pseudo)} <small>depuis le ${new Date(b.date).toLocaleDateString('fr-FR')}</small></li>`).join('')}</ul>`
		: '<p><i>Vous n\'avez bloqué personne.</i></p>'}
		<p><input class="field" id="bp" maxlength="20" placeholder="Pseudo"> <a href="#" id="bgo">Bloquer ce joueur</a></p></div>`;
	box.querySelectorAll('[data-p]').forEach(a => a.onclick = e => { e.preventDefault(); blocks({ pseudo: a.dataset.p, on: 0 }); });
	box.querySelector('#bgo').onclick = e => { e.preventDefault(); const p = document.getElementById('bp').value.trim(); if (p) blocks({ pseudo: p, on: 1 }); };
}

function show() {
	scrollTo(0, 0);
	if (view === 'thread') readThread();
	else if (view === 'write') write();
	else if (view === 'blocks') blocks();
	else inbox();
}

if (requireRegistered()) {
	siteChrome({ active: 'messages' });
	if (!net.online) box.innerHTML = '<p>La messagerie ne marche qu\'en ligne.</p>';
	else {
		current.onpop = () => {
			const p = new URLSearchParams(location.search);
			thread = +p.get('t') || 0; page = Math.max(0, (+p.get('page') || 1) - 1);
			view = thread ? 'thread' : p.get('ecrire') ? 'write' : p.has('bloques') ? 'blocks' : 'inbox';
			show();
		};
		// nouveau message reçu pendant qu'on regarde la boîte : elle se met à jour
		onLeave(onNotif((nf, prev) => { if (view === 'inbox' && (nf.m?.top || 0) > (prev.m?.top || 0)) inbox(); else menu(); }));
		show();
	}
}
