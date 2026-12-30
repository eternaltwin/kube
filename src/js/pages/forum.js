// Page « Forum de la zone » (forum.html), ouverte par un kube Forum, ou par le bouton de la zone si son forum est permanent.
// Forum de zone : on n'y entre que par un kube Forum posé dans la zone (option du portage, le serveur d'origine n'existe plus)
import { siteChrome, requireRegistered, sitePopup, loadWallet, fileProtocolWarning, formatTools, bindFormatTools, net, api, userPage, siteReady, prefetch } from '../site.js';
import { loadState, loadForums, saveForums, ZONE, START_ZONES, SMILEY_BAR, smileySrc, formatPost, previewPost, hasRolls } from '../save.js';
import { ZoneStore } from '../zones.js';
import { B } from '../blocks.js';
import { esc, dateTime } from '../text.js';
const q = new URLSearchParams(location.search);
const zx = Math.trunc(+q.get('zx') || 0), zy = Math.trunc(+q.get('zy') || 0), key = zx + ',' + zy;
if (loadWallet().id) prefetch('zforum', { zx, zy });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'play' });
	const box = document.getElementById('content');
	// ouvert depuis le jeu (nouvel onglet) : le bouton revient simplement à l'onglet du jeu
	if (window.opener) document.getElementById('back').onclick = e => { e.preventDefault(); window.close(); };

	const s = loadState();
	const rent = (s.rentals || {})[key];
	const start = START_ZONES.find(z => z.zx === zx && z.zy === zy);
	const zname = start ? start.name : rent && rent.until > Date.now() && rent.name ? rent.name : '';
	document.getElementById('title').innerHTML = `Forum [${zx}][${zy}]${zname ? ' — ' + esc(zname) : ''}`;

	// la zone doit contenir au moins un kube Forum, ou avoir un forum permanent (mégakube de Forum)
	const permanent = !net.logged && (s.zoneForums || []).includes(key);
	let forumKubes = 0;
	// en ligne : le serveur vérifie que l'on est sur place et qu'un kube Forum est posé dans la zone
	const online = async (action = 'zforum', extra = {}) => {
		try {
			const r = await api(action, { zx, zy, ...extra });
			if (action === 'zforum_delete') return online();
			show(r.posts);
		} catch (e) { box.innerHTML = `<p class="text">${esc(e.message)}</p>`; }
	};
	if (net.logged) online();
	else if (!fileProtocolWarning(box)) {
		const store = new ZoneStore(s.universe, { maxZones: 2, workers: 1 });
		const x0 = zx * ZONE, y0 = zy * ZONE;
		const z = await store.request(x0 >> 8, y0 >> 8);
		for (let y = 0; y < ZONE; y++) for (let x = 0; x < ZONE; x++)
			for (let h = 1; h < 32; h++)
				if (z.blocks[((x0 + x) & 255) | (((y0 + y) & 255) << 8) | (h << 16)] === B.BMessage) forumKubes++;
		store.workers.forEach(w => w.terminate());
		render();
	}

	function render() {
		// on n'entre qu'en étant dans la zone, par un kube Forum (le jeu enregistre la position au clic)
		const here = s.px !== null && Math.floor(s.px / ZONE) === zx && Math.floor(s.py / ZONE) === zy;
		if (!here) {
			box.innerHTML = `<p class="text">Ce forum n'est accessible que sur place : rendez-vous dans la zone [${zx}][${zy}] et cliquez sur un <b>kube Forum</b>.</p>`;
			return;
		}
		if (!forumKubes && !permanent) {
			box.innerHTML = `<p class="text">Il n'y a aucun <b>kube Forum</b> dans cette zone : son forum est inaccessible.<br><br>
				Pour discuter ici, posez un kube Forum dans la zone [${zx}][${zy}], puis cliquez dessus.</p>`;
			return;
		}
		show((loadForums()[key] || []).map((p, i) => ({ ...p, id: i })));
	}

	function show(posts) {
		const me = loadWallet().pseudo, isAdmin = net.online && !!loadWallet().admin;
		let html = `<p class="text">Bienvenue sur le forum de la zone <b>[${zx}][${zy}]</b> ! Laissez un message aux visiteurs :
			présentez vos constructions, donnez rendez-vous, racontez vos aventures...
			${forumKubes ? `(${forumKubes} kube${forumKubes > 1 ? 's' : ''} Forum dans la zone)` : ''}</p>`;
		html += `<table class="table forum"><tr><th>Auteur</th><th>Message</th><th></th></tr>`;
		if (!posts.length) html += `<tr><td colspan="3"><i>Aucun message pour l'instant. Soyez le premier !</i></td></tr>`;
		// les plus récents en haut (le serveur et la sauvegarde locale les donnent du plus ancien au plus récent)
		[...posts].reverse().forEach(p => {
			// avatar de l'auteur, comme sur le forum général et les commentaires des photos (sinon l'avatar par défaut)
			html += `<tr><td class="who"><a class="zav" href="${userPage(p.author, p.pid)}" target="_blank"><img src="${p.avatar ? esc(p.avatar) : 'img/muxxu/basic/avatar.gif'}" alt=""></a>
				<b><a href="${userPage(p.author, p.pid)}" target="_blank">${esc(p.author)}</a></b><br><small>${dateTime(p.date)}</small></td>
				<td class="msg">${formatPost(p.text, true)}</td>
				<td>${(p.author === me && !hasRolls(p.text)) || isAdmin ? `<a href="#" data-del="${p.id}" title="Effacer"><img src="img/icons/suppr.gif" alt="Effacer"></a>` : ''}</td></tr>`;
		});
		html += `</table>
			<table class="maininfo" style="margin-left:0"><tr><th>Votre message</th><td><textarea id="ftext" maxlength="500"></textarea>
				${formatTools('ftext', net.logged)}<div class="smileybar">${SMILEY_BAR.map(([c, im]) => `<img src="${smileySrc(im)}" title="${esc(c)}" data-c="${esc(c)}" alt="">`).join('')}</div></td></tr>
			<tr><th></th><td><a href="#" class="button" id="fsend">Envoyer</a></td></tr></table>`;
		box.innerHTML = html;
		bindFormatTools(box, v => previewPost(v, true));
		box.querySelectorAll('.smileybar img').forEach(im => im.onclick = () => {
			const t = document.getElementById('ftext');
			const p = t.selectionStart ?? t.value.length;
			t.value = t.value.slice(0, p) + im.dataset.c + t.value.slice(p);
			t.focus();
		});
		box.querySelectorAll('[data-del]').forEach(a => a.onclick = e => {
			e.preventDefault();
			sitePopup('<p>Effacer ce message ?</p>', [['Effacer', () => {
				if (net.logged) { online('zforum_delete', { id: +a.dataset.del }); return; }
				const f = loadForums();
				(f[key] || []).splice(+a.dataset.del, 1);
				saveForums(f);
				render();
			}], ['Annuler', null]]);
		});
		document.getElementById('fsend').onclick = e => {
			e.preventDefault();
			const text = document.getElementById('ftext').value.trim();
			if (!text) return;
			if (net.logged) { online('zforum_post', { text: text.slice(0, 500) }); return; }
			const f = loadForums();
			(f[key] = f[key] || []).push({ author: me, date: Date.now(), text: text.slice(0, 500) });
			saveForums(f);
			render();
		};
	}
}
