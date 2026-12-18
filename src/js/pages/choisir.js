// Page « Jouez ! » (choisir.html) : machine de télétransportation, choix de la zone de départ.
import { siteChrome, requireRegistered, loadWallet, sitePopup, net, api, userPage, siteReady, prefetch } from '../site.js';
import { loadState, saveState, pushState, newDay, today, formatPost, START_ZONES, dtcLocal, pushError } from '../save.js';
import { esc } from '../text.js';
if (loadWallet().id && new URLSearchParams(location.search).has('dtc')) prefetch('dtc', { info: 1 });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
const auto = new URLSearchParams(location.search).has('auto');   // envoyé d'office par jouer.html, d'après la sauvegarde du navigateur
if (auto) history.replaceState(null, '', 'choisir');
// Journée déjà commencée (zone de départ choisie aujourd'hui), sans Dématérialisateur en cours : la page n'a rien à proposer, on
// joue. Avant, seul « ?auto » y renvoyait ; ouverte directement (adresse /choisir, « Revenir à ma partie » du musée...), elle
// proposait toutes les zones comme après un Dématérialisateur, et le serveur refusait ensuite le départ (2026-12-18). Sauvegarde
// du serveur, à jour depuis siteReady (journée commencée sur un autre appareil comprise). Les admins peuvent repartir quand ils veulent.
const started = s => !(s.px === null && !s.spawn || s.day !== today() || (s.dtcFrom && !s.spawn));
const fromDtc = new URLSearchParams(location.search).has('dtc');   // Dématérialisateur tout juste payé (boutique) : la liste, toujours
if (requireRegistered() && !fromDtc && !(net.me && net.me.admin) && started(loadState())) location.replace('play');
else if (requireRegistered()) {
	siteChrome({ active: 'play' });
	const s = loadState();
	// arrivée par le Dématérialisateur Tri-Chromé (boutique.html, ?dtc=jetons payés) : le message, au milieu de la page
	const dtcPaid = new URLSearchParams(location.search).get('dtc');
	if (dtcPaid !== null) {
		history.replaceState(null, '', 'choisir');
		const show = d => {
			const paid = +dtcPaid || 0, left = d.free - d.used;
			const next = left > 0 ? `Il vous reste <b>${left}</b> utilisation${left > 1 ? 's' : ''} gratuite${left > 1 ? 's' : ''} aujourd'hui.`
				: d.price !== null ? `Vos utilisations gratuites sont épuisées : la prochaine aujourd'hui coûtera <b>${d.price} jetons</b>.`
				: `C'était votre dernière utilisation aujourd'hui. Revenez demain !`;
			sitePopup(`<p><b>Bzzziiiouuu !</b><br>Le Dématérialisateur Tri-Chromé vous a dématérialisé${paid ? ` <i>(${paid} jetons)</i>` : ''}.<br>
				Choisissez maintenant votre nouvelle Zone de départ.</p>
				<p style="font-size:9pt">Utilisation ${d.used} sur ${d.max} aujourd'hui. ${next}</p>`);
		};
		if (net.logged) api('dtc', { info: 1 }).then(show, () => { });
		else show(dtcLocal(s));
	}
	const list = document.getElementById('zones');
	// manage : adresse de la page de gestion de la zone (icône « Gérer » en haut à droite, pour le locataire et ses gérants)
	// by, left : zones louées, « 🔒 Louée par <by>  ⌚ <left> » sur une ligne, à la place du statut
	const card = (title, pos, status, desc, img, action, locked, manage, left, by) => {
		const li = document.createElement('li');
		li.className = 'ulzones' + (locked ? ' zonelocked' : '');
		li.innerHTML = `<div class="box2top"><div class="box2bg"><div class="box2bottom">
			<h1>${title} ${pos ? `<span class="pos">${pos}</span>` : ''}</h1>
			${manage ? `<a href="${manage}" class="zonemanage" title="Gérer cette zone"><img src="img/icons/gerer.gif" alt=""> Gérer</a>` : ''}
			${by ? `<p class="zoneby"><img src="img/icons/locked.gif" alt=""> Louée par ${by}<img class="swatch" src="img/icons/swatch.gif" alt=""> <span>${left}</span></p>`
				: `<p class="porig${locked ? ' porigred' : ''}"><img src="img/icons/${locked ? 'locked' : 'unlocked'}.gif" alt=""> ${status}</p>`}
			<div class="desc"><img class="image" src="${img}" onerror="this.src='img/loc/fr/nophoto.gif'" alt="">${desc}</div>
			<a href="#" class="button go${locked ? ' off' : ''}">M'y télétransporter !</a>
		</div></div></div>`;
		li.querySelector('a.go').onclick = e => { e.preventDefault(); if (!locked) { backup = JSON.stringify(loadState()); action(); } };
		list.appendChild(li);
	};
	// toutes les zones sont proposées, même celle que l'on vient de quitter avec le Dématérialisateur
	const left = s.dtcFrom || null;
	let backup = null;   // sauvegarde locale avant le clic : remise si le serveur refuse le nouveau départ
	const go = spawn => {
		s.dtcFrom = null;
		newDay(s);
		s.dayStart = null;
		if (spawn) s.spawn = spawn;
		saveState(s);
		// la zone choisie doit être enregistrée AVANT d'ouvrir le jeu : il relit la sauvegarde du serveur et renverrait ici sinon
		pushState({ menu: true }).then(ok => {
			if (ok) location.href = 'play';
			else {
				if (backup) saveState(JSON.parse(backup));
				sitePopup(`<p>${esc(pushError || 'Le serveur n\'a pas enregistré votre zone de départ. Rechargez la page et réessayez.')}</p>`,
					[['Continuer à jouer', () => { location.href = 'play'; }], ['Fermer', () => location.reload()]]);
			}
		});
	};
	for (const z of START_ZONES) {
		const locked = z.needKubes && s.found.length < z.needKubes;
		card(z.name, `[${z.zx}][${z.zy}]`, locked ? `Réservée (${s.found.length}/${z.needKubes} kubes découverts)` : 'Publique',
			z.desc, `img/zones/${z.id}.jpg`, () => go(z.id), locked);
	}
	// zones louées : droit de dormir
	for (const [k, r] of Object.entries(s.rentals || {})) {
		if (r.until <= Date.now()) continue;
		// en ligne : les zones des autres joueurs seulement si l'on a le droit d'y dormir
		const w = loadWallet();
		if (r.ownerId && r.ownerId !== w.id && !(r.rights || []).some(g => g.sleep && (g.name || '').toLowerCase() === (w.pseudo || '').toLowerCase())) continue;
		const [zx, zy] = k.split(',').map(Number);
		const mine = !r.ownerId || r.ownerId === w.id;
		const manager = mine || (r.rights || []).some(g => g.manage && (g.name || '').toLowerCase() === (w.pseudo || '').toLowerCase());
		// temps restant : « 20j 23h » (moins d'un jour : « 5h 03min »)
		const ms = r.until - Date.now(), d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, mn = Math.floor(ms / 60000) % 60;
		const left = d ? `${d}j ${h}h` : `${h}h ${String(mn).padStart(2, '0')}min`;
		card(r.name ? esc(r.name) : 'Zone louée', `[${zx}][${zy}]`, null,
			r.desc ? formatPost(r.desc) : (mine ? 'Votre zone.' : 'Zone de ' + esc(r.owner) + '.'),
			r.photo ? r.photo.img : 'img/loc/fr/nophoto.gif', () => {
				s.spawn = null; s.px = zx * 32 + 16.5; s.py = zy * 32 + 16.5; s.pz = 31; s.dayStart = null; go(null);
			}, false, manager ? `louer?zx=${zx}&zy=${zy}` : null,
			// pour tous : « Louée par <pseudo> » et le temps restant, sur une ligne
			left, `<a href="${userPage(r.owner || w.pseudo, r.ownerId || w.id)}">${esc(r.owner || w.pseudo)}</a>`);
	}
}
