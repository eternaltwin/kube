// Page « Ma page » (mapage.html, aussi joueur?id=N : fiche d'un autre joueur) : statistiques, récompenses, équipement, collection, photos.
import { siteChrome, requireRegistered, loadAtlas, loadWallet, saveWallet, sitePopup, net, api, refreshAccount, siteReady, prefetch, setMainGroup } from '../site.js';
import { loadState, saveState, REWARDS, SHOP, resetAll, NOT_COLLECTABLE, COLLECTION, collected, RENT_SOON, zoneRight } from '../save.js';
import { buildBlockTable, kubeRank } from '../blocks.js';
import { drawKubeIcon } from '../ui.js';
import { listPhotos, migrateOldPhotos } from '../photos.js';
import { esc, kubeColor, fmtPts, dateTime } from '../text.js';
// page d'un autre joueur (même fichier) : comme la fiche d'origine, lisible par tous ; jamais sa position. Le joueur est donné par
// son numéro (joueur?id=N), par son compte Eternaltwin (joueur?etwin=..., lien du profil Eternaltwin) ou par son pseudo (joueur?u=...,
// anciens liens) ; une fois la fiche lue, l'adresse devient joueur?id=N
const qs = new URLSearchParams(location.search), me0 = loadWallet();
const otherId = Math.trunc(Number(qs.get('id'))) || 0, otherEtwin = qs.get('etwin') || '', otherName = qs.get('u') || '';
const other = otherId > 0 ? (otherId !== me0.id ? { id: otherId } : null)
	: /^[0-9a-f-]{36}$/i.test(otherEtwin) ? { etwin: otherEtwin }
	: otherName && otherName.toLowerCase() !== (me0.pseudo || '').toLowerCase() ? { u: otherName } : null;
const onJoueur = /\/joueur$/.test(location.pathname);
if (other && !onJoueur) location.replace('joueur?' + new URLSearchParams(other));   // ancienne adresse mapage?u=
else if (!other && onJoueur) location.replace('mapage');                            // sa propre fiche : Ma page
else if (other) { prefetch('player_page', other); prefetch('rewards'); }
else if (loadWallet().id) { prefetch('rewards'); prefetch('photo_list'); if (!me0.guest) { prefetch('twinoid'); if (!me0.admin) prefetch('pat_list'); } }
const atlasReq = loadAtlas();
atlasReq.catch(() => { });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if (other ? onJoueur : !onJoueur && requireRegistered()) {
	siteChrome({ active: other ? '' : 'mapage' });
	let P = null;
	if (other) {
		try { P = await api('player_page', other); }
		catch (e) { document.getElementById('page').innerHTML = `<p style="margin:20px">${e.message}</p>`; throw e; }
		// sa propre fiche, retrouvée par son compte Eternaltwin : Ma page ; sinon l'adresse prend le numéro du joueur (lien à partager)
		if (P.player.id && P.player.id === loadWallet().id) { location.replace('mapage'); throw new Error('Ma page'); }
		if (P.player.id && !other.id) history.replaceState(null, '', 'joueur?id=' + P.player.id);
		document.title = 'Kube - Fiche de ' + P.player.pseudo;
		for (const id of ['avatarset', 'reset']) document.getElementById(id).closest('p').style.display = 'none';
		// fiche d'un autre joueur : pas sa Garde-robe, mais un bouton pour lui écrire (joueur inscrit et connecté)
		const wl = document.getElementById('wardrobelink');
		document.getElementById('settingslink').style.display = 'none';   // ses réglages sont les siens
		if (net.logged && net.me && !net.me.guest) { wl.textContent = 'Lui écrire'; wl.href = 'messages?ecrire=1&a=' + encodeURIComponent(P.player.pseudo); }
		else wl.style.display = 'none';
		document.getElementById('photostitle').firstChild.nodeValue = 'Photos ';
	}
	const s = P ? P.state : loadState(), w = P ? { pseudo: P.player.pseudo, avatar: P.player.avatar } : loadWallet();
	if (P) s.discovered = { length: s.discovered };   // le serveur n'envoie que le nombre de zones découvertes
	document.getElementById('pseudo').textContent = w.pseudo;
	document.getElementById('since').textContent = new Date(s.created).toLocaleDateString('fr-FR');
	// ses groupes : sur sa fiche, au-dessus de ses locations ; sur Ma page, sous le bouton « Réglages » (les siens : donnés avec le compte, site.js)
	const gs = (P ? P.groups : net.groups) || [];
	if (gs.length) (P ? document.getElementById('pos').previousElementSibling : document.getElementById('settingslink')).insertAdjacentHTML(P ? 'beforebegin' : 'afterend',
		`<h2${P ? '' : ' class="plgrouph"'}>Groupe${gs.length > 1 ? 's' : ''}</h2><p class="plgroup">${gs.map(g => `<a href="groupe?t=${encodeURIComponent(g.tag)}">${esc(g.name)}</a>`).join('<br>')}</p>${P ? '' : `<p class="plmain"><label for="gmain">Groupe principal</label> <select id="gmain"
			title="Le tag de ce groupe s'affiche devant votre pseudo, au chat et dans le jeu">${gs.map(x => `<option value="${x.id}">${esc(x.tag)}</option>`).join('')}<option value="0">Aucun (tag caché)</option></select></p>`}`);
	const gmain = document.getElementById('gmain');
	if (gmain) {
		const cur = () => { gmain.value = net.groupTag ? String(net.group.id) : '0'; };
		cur();
		gmain.onchange = () => setMainGroup(+gmain.value).catch(e => sitePopup(`<p>${esc(e.message)}</p>`)).then(cur);
	}
	// points de récompenses, avec le kube de la couleur du pseudo (comme au forum) ; un admin a ses points, sans kube
	// (ligne « Points » en tête des statistiques, remplie plus bas : ici pour un autre joueur, à la réponse de « rewards » pour soi)
	const ptsLine = (pts, color, name, admin) => { const c = document.getElementById('ptsline'); c.innerHTML = (admin ? '' : kubeColor(color, name)) + fmtPts(pts); c.closest('tr').style.display = ''; };
	const st = s.stats;
	document.getElementById('stats').innerHTML = '<tr style="display:none"><td>Points</td><td><b class="ptsline" id="ptsline"></b></td></tr>' + [
		['Temps de jeu', (t => t >= 3600 ? Math.floor(t / 3600) + ' h ' + String(Math.floor(t / 60) % 60).padStart(2, '0') : Math.floor(t / 60) + ' min')(st.playTime || 0)],
		['Distance', Math.floor(st.distance) + ' kubes'], ['Record d’éloignement', Math.floor((st.farthest || 0) / 32) + ' zones'],
		['Kubes découverts', collected(s.found).length + ' / ' + COLLECTION], ['Zones découvertes', s.discovered.length],
		['Kubes pris', st.taken], ['Kubes posés', st.placed], ['Coffres ouverts', st.chests], ['Morts par noyade', st.drowned || 0],
		['Eau Vitale bue', st.waters || 0],
		['Jours de location', st.rentDays], ['Téléportations', st.teleports], ['Mégakubes', st.megakubes],
		['Photos', st.photos],
	].map(([a, b]) => `<tr><td>${a}</td><td><b>${b}</b></td></tr>`).join('');
	if (P) ptsLine(P.player.points || 0, P.player.color, P.player.colorName, P.player.admin);
	const drawRewards = (tok = {}, paid = new Set()) => {
		document.getElementById('rewards').innerHTML = REWARDS.map(r => {
			const done = r.stat(s) >= r.n || paid.has(r.label);
			// pas encore obtenue : c'est la surprise (ni nom, ni progression) ; obtenue : son nom, sans les jetons (page visible par tous)
			// obtenue : avec ses points de récompenses (1 point pour 10 jetons prévus, comme le serveur : couleurs du pseudo)
			return `<img src="${r.icon}" title="${done ? `${r.label} (${Math.floor(r.tokens / 10)} pts)` : '???'}" class="${done ? '' : 'no'}" alt="">`;
		}).join('');
	};
	drawRewards();
	if (net.online || P) api('rewards').then(r => {
		const keys = new Set(P ? P.rewards : r.paid);
		drawRewards(Object.fromEntries(r.list.map(x => [x.label, x.tokens])), new Set(r.list.filter(x => keys.has(x.key)).map(x => x.label)));
		if (!P && r.colors) drawChatColors(r);
	}).catch(() => {});
	// couleur du pseudo dans le chat, débloquée par les points de récompenses (1 point pour 10 jetons d'une récompense)
	function drawChatColors(r) {
		const box = document.getElementById('chatcolors');
		box.style.display = '';
		const cur = r.colors.find(c => c.k === r.chatColor && c.ok);
		ptsLine(r.points, cur && cur.hex, cur && cur.name, !!loadWallet().admin);
		const named = h => h === 'rainbow' || h === 'gold';   // or, arc-en-ciel : une classe CSS (port.css) au lieu d'une couleur
		const sw = (k, hex, name, ok, pts) => `<button type="button" data-k="${k}" class="${(cur ? cur.k : '') === k ? 'on' : ''}${ok ? '' : ' locked'}${named(hex) ? ' ' + hex : ''}"
			style="${hex && !named(hex) ? 'background:' + hex : ''}" title="${name}${ok ? '' : ' : ' + pts + ' points'}">${ok ? '' : '🔒'}</button>`;
		document.getElementById('chatcols').innerHTML = sw('', '#ffe27a', 'Jaune (par défaut)', true, 0) + r.colors.map(c => sw(c.k, c.hex, c.name, c.ok, c.pts)).join('');
		document.getElementById('chatcols').onclick = e => {
			const b = e.target.closest('button'); if (!b || b.classList.contains('locked')) return;
			api('chat_color', { c: b.dataset.k }).then(drawChatColors).catch(err => alert(err.message));
		};
	}
	const owned = SHOP.filter(it => it.use === 'Permanent' && !it.wardrobe && (it.level ? (s.items[it.id] === true ? 1 : s.items[it.id] || 0) === it.level : s.items[it.id]))
		.filter((it, i, l) => !l.slice(i + 1).some(o => o.id === it.id));   // un seul par objet (Boussole niveau 2 : pas aussi la niveau 1)
	document.getElementById('equip').innerHTML = owned.length ? owned.map(it => `<img src="${it.img}" title="${it.name}" alt="">`).join('') : '<p style="font-size:9pt">Aucun.</p>';
	if (P) {
		// à la place de la position : ses zones louées (fiche d'origine : « Aucune zone louée. »)
		const pos = document.getElementById('pos');
		pos.previousElementSibling.textContent = 'Locations';
		pos.innerHTML = P.rentals.length ? P.rentals.map(r => `[${r.zx}][${r.zy}]${r.name ? ' ' + esc(r.name) : ''}`).join('<br>') : 'Aucune zone louée.';
		pos.nextElementSibling.style.display = 'none';   // bouton « Jouer »
	} else {
		document.getElementById('pos').innerHTML = (s.px === null ? 'Pas encore arrivé dans le monde.' : `Zone [${Math.floor(s.px / 32)}][${Math.floor(s.py / 32)}]`)
			+ '<br><small style="font-size:8pt;opacity:.75">Visible uniquement par vous.</small>';
		// mes zones louées (et celles que je gère) sous la position : un clic ouvre la page de gestion (louer)
		const mine = Object.entries(s.rentals || {}).filter(([, r]) => r.until > Date.now() && (!r.ownerId || r.ownerId === w.id || zoneRight(r, w, 'manage')))
			.sort((a, b) => a[1].until - b[1].until);
		if (mine.length) {
			const box = document.getElementById('myzones');
			box.style.display = '';
			box.querySelector('ul').innerHTML = mine.map(([k, r]) => {
				const [zx, zy] = k.split(',').map(Number);
				const ms = r.until - Date.now(), d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, mn = Math.floor(ms / 60000) % 60;
				const left = d ? `${d} j ${h} h` : `${h} h ${String(mn).padStart(2, '0')}`;
				const other = r.ownerId && r.ownerId !== w.id;
				return `<li${ms < RENT_SOON ? ' class="soon"' : ''}><a href="louer?zx=${zx}&zy=${zy}" title="Gérer cette zone"><img src="img/icons/gerer.gif" alt="">
					<span><b>[${zx}][${zy}]</b> ${r.name ? esc(r.name) : 'Zone louée'}</span></a>
					<small>${other ? `Zone de ${esc(r.owner)} · ` : ''}expire dans ${left}</small></li>`;
			}).join('');
		}
	}
	// avatar personnalisé (en ligne, comptes inscrits) : recadré en carré 110 x 110 dans le navigateur, puis envoyé
	const avImg = document.getElementById('avatarimg'), avFile = document.getElementById('avatarfile');
	if ((net.logged || P) && w.avatar) avImg.src = w.avatar;
	if (!net.logged || w.guest || P) document.querySelector('.avatarlinks').style.display = 'none';
	document.getElementById('avatarrm').style.display = w.avatar ? '' : 'none';
	document.getElementById('avatarset').onclick = e => { e.preventDefault(); avFile.click(); };
	avFile.onchange = () => {
		const f = avFile.files[0];
		if (!f) return;
		const img = new Image();
		img.onload = () => {
			const c = document.createElement('canvas'); c.width = c.height = 110;
			const s = Math.min(img.width, img.height), ctx = c.getContext('2d');
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 110, 110);
			URL.revokeObjectURL(img.src);
			api('avatar_set', { img: c.toDataURL('image/jpeg', 0.88) }).then(() => refreshAccount()).then(() => location.reload(),
				err => sitePopup(`<p>${err.message}</p>`));
		};
		img.onerror = () => sitePopup('<p>Cette image ne peut pas être lue.</p>');
		img.src = URL.createObjectURL(f);
	};
	document.querySelector('#avatarrm a').onclick = e => {
		e.preventDefault();
		sitePopup('<p>Retirer votre avatar ?</p>', [['Retirer', () => { api('avatar_remove').then(() => refreshAccount()).then(() => location.reload()); }], ['Annuler', null]]);
	};
	// jetons d'accès pour les applications non officielles (en ligne, compte inscrit) : création (montré une fois), liste, révocation
	if (!P && net.logged && !w.guest) {
		const box = document.getElementById('patbox'), tbl = document.getElementById('patlist');
		const when = t => t ? dateTime(t) : 'jamais';
		const draw = l => {
			tbl.innerHTML = l.length ? '<tr><th>Appareil</th><th>Créé le</th><th>Dernière utilisation</th><th></th></tr>' + l.map(t =>
				`<tr><td>${esc(t.name)}</td><td>${when(t.created)}</td><td>${when(t.used)}</td><td><a href="#" data-id="${t.id}">Révoquer</a></td></tr>`).join('')
				: '<tr><td>Aucun jeton pour le moment.</td></tr>';
		};
		// compte administrateur : pas de jeton (le serveur les refuse), la section reste cachée
		api('pat_list').then(r => { if (r.admin) return; box.style.display = ''; draw(r.tokens); }).catch(() => {});
		document.getElementById('patform').onsubmit = e => {
			e.preventDefault();
			api('pat_create', { name: document.getElementById('patname').value }).then(r => {
				document.getElementById('patnew').style.display = '';
				document.getElementById('pattoken').value = r.token;
				document.getElementById('patname').value = '';
				draw(r.tokens);
			}, err => sitePopup(`<p>${esc(err.message)}</p>`));
		};
		document.getElementById('patcopy').onclick = () => {
			const i = document.getElementById('pattoken');
			i.select();
			// sans presse-papiers (site en http://, vieux navigateur) : l'ancienne commande copier, le texte étant sélectionné
			if (navigator.clipboard) navigator.clipboard.writeText(i.value).catch(() => document.execCommand('copy'));
			else document.execCommand('copy');
		};
		tbl.onclick = e => {
			const a = e.target.closest('a[data-id]');
			if (!a) return;
			e.preventDefault();
			sitePopup('<p>Révoquer ce jeton ? L\'application qui l\'utilise sera déconnectée.</p>', [['Révoquer', () => {
				api('pat_revoke', { id: +a.dataset.id }).then(r => draw(r.tokens), err => sitePopup(`<p>${esc(err.message)}</p>`));
			}], ['Annuler', null]]);
		};
	}
	// ancien Kube de Twinoid : icône et points à côté du pseudo, détail dans une fenêtre ; grisée sur sa page tant qu'ils ne sont pas récupérés
	const twEl = document.getElementById('twbadge'), nfr = n => Number(n).toLocaleString('fr-FR');
	let tw = null, twOwn = false, twSettings = '';
	const twNote = '<p class="twnote">Statistiques de l\'ancien Kube de Twinoid, gardées par Eternaltwin : un souvenir, sans effet sur ce jeu.</p>';
	const twCard = t => `<div class="twcard"><p class="twhead"><b>${nfr(t.points)} points</b>${t.name ? ` <span>· compte Twinoid ${esc(t.name)}</span>` : ''}</p>
		<table class="twstats">${t.stats.map(x => `<tr><td>${x.icon ? `<img src="img/icons/${x.icon}" alt="">` : ''}</td><td>${esc(x.label)}</td>
			<td><small>x</small>${nfr(x.n)}</td></tr>`).join('')}</table>
		${t.gains.length ? `<div class="twgains">${t.gains.map(g => g.icon ? `<img src="img/icons/${g.icon}" title="${esc(g.label)}" alt="">`
			: `<span title="${esc(g.label)}">${esc(g.title)}</span>`).join('')}</div>` : ''}</div>`;
	const drawTw = () => {
		twEl.innerHTML = tw ? `<a href="#" class="twbadge" title="Ancien Kube de Twinoid : ${nfr(tw.points)} points"><img src="img/icons/twinoid.png" alt="Twinoid">${nfr(tw.points)}</a>`
			: twOwn ? '<a href="#" class="twbadge none" title="Vous jouiez à Kube sur Twinoid ?"><img src="img/icons/twinoid.png" alt="Twinoid"></a>' : '';
	};
	const twImport = () => api('twinoid_import').then(r => { tw = r.twinoid; drawTw(); twOpen(); }, err => sitePopup(`<p>${esc(err.message)}</p>${err.code === 'no_link' && twSettings
		? `<p><a href="${esc(twSettings)}" target="_blank" rel="noopener">Ouvrir mes réglages sur eternaltwin.org</a></p>` : ''}`));
	const twOpen = () => {
		const title = '<h2 class="twtitle"><img src="img/icons/twinoid.png" alt=""> Ancien Kube <small>(Twinoid)</small></h2>';
		if (!tw) {
			sitePopup(`${title}<p>Vous jouiez déjà à Kube sur Twinoid ? Eternaltwin a gardé vos anciennes statistiques : montrez-les sur votre page,
				en souvenir (sans effet sur le jeu).</p>`, [['Récupérer mes stats', twImport], ['Fermer', null]]);
			return;
		}
		sitePopup(title + twCard(tw) + twNote, twOwn ? [['Relire', twImport], ['Retirer de ma page', () => {
			sitePopup('<p>Retirer vos stats de Twinoid de votre page ?</p>', [['Retirer', () => {
				api('twinoid_remove').then(() => { tw = null; drawTw(); }, err => sitePopup(`<p>${esc(err.message)}</p>`));
			}], ['Annuler', null]]);
		}], ['Fermer', null]] : [['Fermer', null]]);
	};
	twEl.onclick = e => { if (e.target.closest('a.twbadge')) { e.preventDefault(); twOpen(); } };
	if (P) { tw = P.twinoid; drawTw(); }
	else if (net.logged && !w.guest) api('twinoid').then(r => { tw = r.twinoid; twOwn = r.etwin; twSettings = r.settings || ''; drawTw(); }).catch(() => {});
	// en ligne, le compte est sur le serveur : pas d'effacement depuis le navigateur
	if (net.logged) document.getElementById('reset').style.display = 'none';
	document.getElementById('reset').onclick = e => {
		e.preventDefault();
		sitePopup('<p>Effacer votre compte, vos jetons, votre inventaire et toutes vos constructions ?</p>',
			[['Tout effacer', () => { resetAll(); location.href = './'; }], ['Annuler', null]]);
	};
	// collection
	// photos (enregistrées dans le navigateur) : chacune a sa page, avec commentaires et « J'aime »
	(async () => {
		if (!P && await migrateOldPhotos(s, w.pseudo)) saveState(s);
		const list = P ? P.photos : await listPhotos();
		const ph = document.getElementById('photos');
		document.getElementById('nphotos').textContent = list.length ? `(${list.length})` : '';
		if (!list.length) { ph.innerHTML = '<li style="background:none;cursor:default"><img src="img/loc/fr/nophoto.gif" alt=""></li>'; return; }
		// photo retenue (pas encore vérifiée, ou à valider par l'équipe) : visible de son auteur seulement, sans page à ouvrir
		ph.innerHTML = list.map(p => p.held ? `<li class="held" title="Pas encore publiée : elle le sera après sa vérification"><img src="${p.thumb}" width="100" height="75" alt="">
			<p>${esc(p.title)}</p><span class="photometa">En vérification</span></li>`
			: `<li data-href="photo?id=${p.id}"><a href="photo?id=${p.id}"><img src="${p.thumb}" width="100" height="75" alt=""></a>
			<p><a href="photo?id=${p.id}">${esc(p.title)}</a></p>
			${p.likes || p.comments ? `<span class="photometa">${p.likes ? `<img src="img/icons/heart.svg" alt="">${p.likes}` : ''}${p.comments ? `<img src="img/icons/comment.svg" alt="">${p.comments}` : ''}</span>` : ''}</li>`).join('');
	})();

	const { img, meta } = await atlasReq;
	const blocks = buildBlockTable(meta);
	const list = document.getElementById('kubes');
	// le Coffre et le Dolmen ne se ramassent pas (ils s'activent) : hors collection, cités en dessous
	document.getElementById('count').textContent = `(${collected(s.found).length} / ${COLLECTION})`;
	document.getElementById('kubenote').textContent = `Le ${NOT_COLLECTABLE.map(id => blocks[id] && blocks[id].label).reverse().join(' et le ')} ne se ramassent pas : ils ne comptent pas dans la collection.`;
	for (const b of blocks.filter(Boolean).sort((x, y) => kubeRank(x.id) - kubeRank(y.id))) {   // Super Ressort après le Ressort
		if (NOT_COLLECTABLE.includes(b.id)) continue;
		const known = s.found.includes(b.id);
		const d = document.createElement('div');
		if (!known) d.className = 'unknown';
		const c = document.createElement('canvas'); c.width = 80; c.height = 90;
		if (known) drawKubeIcon(c, b, img);
		d.append(c, known ? b.label : '???');
		list.append(d);
	}
}
