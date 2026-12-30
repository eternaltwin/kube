// Page d'une photo (photo.html) : « J'aime », commentaires, titre.
// Page d'une photo, comme kube.muxxu.com/photo/N (archive web) : titre et position, « Photo prise le ... par ... :»,
// la photo, puis les commentaires (ici avec des « J'aime » en plus). Un visiteur sans compte la voit aussi (lien partagé), sans
// pouvoir aimer, commenter ni modifier.
import { siteChrome, requireRegistered, isRegistered, loadWallet, sitePopup, formatTools, bindFormatTools, net, userPage, siteReady, prefetch, go } from '../site.js';
import { SMILEY_BAR, smileySrc, formatPost, previewPost } from '../save.js';
import { getPhoto, likePhoto, commentPhoto, uncommentPhoto, renamePhoto, deletePhoto } from '../photos.js';
import { esc } from '../text.js';
const id = +new URLSearchParams(location.search).get('id');
prefetch('photo_get', { id });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
const visitor = net.online && !net.logged && !isRegistered();
if (visitor || requireRegistered()) {
	siteChrome({ active: visitor ? 'photos' : 'mapage' });
	const box = document.getElementById('content');
	const me = loadWallet().pseudo;
	const isAdmin = net.online && !!loadWallet().admin;
	const [back, backLabel] = visitor ? ['photos', 'Toutes les photos'] : ['mapage', 'Retour à ma page'];
	const pad = n => String(n).padStart(2, '0');
	const taken = t => {
		const d = new Date(t);
		return `${d.toLocaleDateString('fr-FR', { weekday: 'long' })} ${pad(d.getDate())} ${d.toLocaleDateString('fr-FR', { month: 'long' })} ${d.getFullYear()} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
	};

	// photo privée : qui voit sa position. Son auteur la voit seul (avec les administrateurs) ; les autres voient la photo sans
	// coordonnées
	const privNote = p => {
		if (!p.private) return '';
		const txt = p.author === me ? `Photo privée : vous êtes le seul à voir sa position. Les autres joueurs voient la photo, sans les coordonnées.`
			: p.zx != null ? `Photo privée : sa position n'est visible que par ${esc(p.author)} et les administrateurs.`
			: `Photo privée : ${esc(p.author)} a choisi de garder sa position secrète.`;
		return `<p class="photopriv"><img src="img/icons/locked.gif" alt=""> ${txt}</p>`;
	};
	const render = p => {
		if (!p) { box.innerHTML = `<p class="text">Cette photo n'existe pas (ou plus). <a href="${back}" style="color:#fff">${backLabel}</a></p>`; return; }
		document.title = 'Kube - Photo - ' + p.title;
		const liked = p.likes.includes(me);
		box.innerHTML = `
		<h1><p class="name">${esc(p.title)} ${p.zx == null ? '' : `<span class="pos">[${p.zx}] [${p.zy}]</span>`}</p><img src="img/h1.gif" alt=""></h1>
		${privNote(p)}
		<p>Photo prise le ${taken(p.date)} par <a href="${userPage(p.author, p.authorId)}">${esc(p.author)}</a> :</p>
		<div class="thephoto"><a href="${p.img}" target="_blank"><img src="${p.img}" alt=""></a></div>
		<div class="clear"></div>
		<div class="photoactions">
			${visitor ? `<span class="like own" title="Connectez-vous pour aimer cette photo"><img src="img/icons/heart.svg" alt=""> J'aime${p.likes.length ? ' · ' + p.likes.length : ''}</span>`
				: p.author === me ? `<span class="like own" title="Vous ne pouvez pas aimer votre propre photo"><img src="img/icons/heart.svg" alt=""> J'aime · ${p.likes.length}</span>`
				: `<a href="#" class="like${liked ? ' on' : ''}" id="like"><img src="img/icons/heart.svg" alt=""> J'aime${p.likes.length ? ' · ' + p.likes.length : ''}</a>`}
			&nbsp; <a href="#" id="dl">Enregistrer l'image</a>${p.author === me ? ` · <a href="#" id="rename">Renommer</a>` : ''}${p.author === me || isAdmin ? ` · <a href="#" id="del" style="color:#a00c0c">Supprimer</a>` : ''}
		</div>
		${p.likes.length ? `<p style="text-align:center;font-size:8pt">Aimée par ${p.likes.map(esc).join(', ')}</p>` : ''}
		<div class="forum" style="margin-top:15px">
			<h2 style="font-variant:small-caps;color:#2d89c5;margin-bottom:8px">Commentaires (${p.comments.length})</h2>
			<ul class="msg">${p.comments.map((c, i) => `<li class="${i % 2 ? 'even' : ''}"><div class="msgcont"><div class="separator">
				<div class="header">
					<div class="avatar40"><div class="corneravatar40"></div><img src="${c.avatar ? esc(c.avatar) : 'img/muxxu/basic/avatar.gif'}" alt=""></div>
					<div class="writername"><div class="links"><p><a class="user" href="${userPage(c.author, c.pid)}">${esc(c.author)}</a></p></div><p class="second"></p></div>
					<p class="date">${taken(c.date)}${c.author === me || isAdmin ? ` · <a href="#" data-del="${c.id}">effacer</a>` : ''}</p>
				</div>
				<div class="contentforum">${formatPost(c.text, false, true, true)}</div>
				<div class="clear"></div>
			</div></div></li>`).join('')}</ul>
			${visitor ? `<p style="margin-top:10px;text-align:center;color:#333"><a href="./#connexion" style="color:#2d89c5;font-weight:bold">Connectez-vous</a> pour aimer cette photo ou la commenter.</p>` : `<table class="maininfo forumreply"><tr><th>Votre commentaire</th><td><textarea id="ctext" maxlength="1000"></textarea>
				${formatTools('ctext')}<div class="smileybar">${SMILEY_BAR.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" alt="">`).join('')}</div></td></tr>
				<tr><th></th><td><a href="#" class="buttongreen" id="csend">Envoyer</a></td></tr></table>`}
		</div>
		<p style="margin-top:20px"><a href="${back}" class="button">${backLabel}</a></p>`;
		// chaque action renvoie la photo à jour (serveur en ligne, navigateur en solo)
		const upd = pr => pr.then(render, err => sitePopup(`<p>${esc(err.message)}</p>`));
		// sa propre photo : pas de bouton (le serveur refuse aussi)
		if (box.querySelector('#like')) box.querySelector('#like').onclick = e => {
			e.preventDefault();
			upd(likePhoto(id, me));
		};
		bindFormatTools(box, v => previewPost(v, false, true, true), 'forum');
		box.querySelectorAll('.smileybar img').forEach(im => im.onclick = () => {
			const t = document.getElementById('ctext');
			const pos = t.selectionStart ?? t.value.length;
			t.value = t.value.slice(0, pos) + im.dataset.c + t.value.slice(pos);
			t.focus();
		});
		const send = box.querySelector('#csend');
		if (send) send.onclick = e => {
			e.preventDefault();
			const text = document.getElementById('ctext').value.trim();
			if (text) upd(commentPhoto(id, me, text));
		};
		box.querySelectorAll('[data-del]').forEach(a => a.onclick = e => {
			e.preventDefault();
			upd(uncommentPhoto(id, +a.dataset.del));
		});
		const rn = box.querySelector('#rename');
		if (rn) rn.onclick = e => {
			e.preventDefault();
			sitePopup(`<p>Titre de la photo :</p><p><input class="field" id="ptitle" maxlength="40" value="${esc(p.title)}" style="width:250px"></p>`,
				[['Enregistrer', () => { const v = document.getElementById('ptitle').value.trim(); if (v) upd(renamePhoto(id, v)); }], ['Annuler', null]]);
		};
		const dl = box.querySelector('#dl');
		if (dl) dl.onclick = e => {
			e.preventDefault();
			const a = document.createElement('a');
			a.download = p.private ? `kube-photo-${p.id}.jpg` : `kube-${p.zx}-${p.zy}.jpg`; a.href = p.img; a.click();
		};
		const del = box.querySelector('#del');
		if (del) del.onclick = e => {
			e.preventDefault();
			sitePopup('<p>Supprimer cette photo, ses commentaires et ses « J\'aime » ?</p>',
				[['Supprimer', () => deletePhoto(id).then(() => { go('mapage'); })], ['Annuler', null]]);
		};
	};
	getPhoto(id).then(render).catch(() => render(null));
}
