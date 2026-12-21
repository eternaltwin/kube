// Page « Classement » (classement.html) : plusieurs catégories (bâtisseurs, cartographes, collectionneurs...), 50 joueurs par
// page (on arrive sur celle du joueur connecté) et sa place quand il n'est pas sur la page affichée. Un clic sur un joueur ouvre sa fiche publique. Lien « Classement » de la barre du haut.
import { siteChrome, net, api, userPage, siteReady, prefetch, loadWallet } from '../site.js';
import { esc, fmtPts, pagesNav } from '../text.js';
const CATS = [
	['points', 'Récompenses', 'points de récompenses', 'r_found77.png?v=3'],   // en premier : la catégorie par défaut
	['kubes', 'Bâtisseurs', 'kubes pris et posés', 'pose2.png'], ['discovered', 'Cartographes', 'zones découvertes', 'map2.png'],
	['distance', 'Voyageurs', 'kubes parcourus', 'r_walk2.png?v=3'], ['chests', 'Chasseurs de Coffres', 'Coffres ouverts', 'r_chests100.png?v=4'],
	['megakubes', 'Mégakubes', 'mégakubes transmutés', 'r_mk50.png?v=3'], ['likes', 'Photographes', "« J'aime » reçus sur leurs photos", 'r_photos50.png?v=3'],
	['twinoid', 'Twinoid', 'points de l\'ancien Kube (Twinoid)', 'twinoid.png'],   // en dernier : souvenir de l'ancien Kube
];
const q = new URLSearchParams(location.search);
if (['placed', 'taken'].includes(q.get('c'))) q.set('c', 'kubes');   // anciennes catégories Bâtisseurs et Mineurs, réunies
if (q.get('c') === 'exiles') q.set('c', 'twinoid');   // ancienne catégorie Exils, remplacée
let cat = CATS.some(([k]) => k === q.get('c')) ? q.get('c') : 'points';
let page = +q.get('p') || 0;   // 0 : la page du joueur connecté (le serveur la choisit ; la première s'il n'est pas classé)
const req = () => page ? { cat, page } : { cat };
prefetch('ranking', req());
await siteReady;
siteChrome({ active: 'classement' });
const nf = n => Number(n).toLocaleString('fr-FR');
const box = document.getElementById('rank');
const medal = r => r <= 3 ? `<span class="podium p${r}">${r}</span>` : r;
const row = p => `<tr class="${p.me ? 'me' : ''}${p.rank <= 3 ? ' top top' + p.rank : ''}"><td class="rk">${medal(p.rank)}</td>
	<td class="who"><a href="${userPage(p.pseudo, p.id)}"><img src="${p.avatar ? esc(p.avatar) : 'img/muxxu/basic/avatar.gif'}" alt="" class="avatar">${esc(p.pseudo)}</a>${p.me ? ' <small>(vous)</small>' : ''}</td>
	<td class="num">${cat === 'points' || cat === 'twinoid' ? fmtPts(p.n) : nf(p.n)}</td></tr>`;   // points : « 1.494 pts », comme au forum
// adresse d'une page : la catégorie (sauf la première) et la page demandée (pas celle choisie d'office)
const href = (c, p) => { const s = new URLSearchParams(); if (c !== 'points') s.set('c', c); if (p) s.set('p', p); return 'classement' + (String(s) ? '?' + s : ''); };
async function show() {
	history.replaceState(null, '', href(cat, page));
	document.getElementById('cats').innerHTML = CATS.map(([k, l, , ic]) => `<a href="#" data-c="${k}"${k === cat ? ' class="on"' : ''}><img src="img/icons/${ic}" alt="">${l}</a>`).join('');
	document.querySelectorAll('[data-c]').forEach(a => a.onclick = e => { e.preventDefault(); cat = a.dataset.c; page = 0; show(); });
	if (!net.online) { box.innerHTML = '<p>Le classement ne se voit qu\'en ligne.</p>'; return; }
	let r;
	try { r = await api('ranking', req()); } catch (e) { box.innerHTML = `<p>${esc(e.message)}</p>`; return; }
	const [, label, unit, ic] = CATS.find(([k]) => k === cat);
	const pg = r.page || 1, nav = pagesNav(pg, r.pages || 1, p => href(cat, p), 'rkpages');
	// le joueur n'est pas sur cette page : sa ligne au-dessus (page plus loin que la sienne) ou en dessous
	const meOut = r.me && !r.list.some(p => p.me), meAbove = meOut && r.me.page && r.me.page < pg;
	const note = !net.logged ? '' : r.me ? '' : loadWallet().admin ? ' · les administrateurs ne sont pas classés' : " · vous n'y figurez pas encore";
	box.innerHTML = `<div class="box4top"><div class="box4bg"><div class="box4bottom"><div class="rkbox">
		<h2 class="rkhead"><img src="img/icons/${ic}" alt="">${esc(label)} <small>${esc(unit)}</small></h2>${nav}
		<table class="ranking">
		${meAbove ? `${row(r.me)}<tr class="gap"><td colspan="3">…</td></tr>` : ''}
		${r.list.map(row).join('') || `<tr><td colspan="3" class="empty">Personne pour l'instant.</td></tr>`}
		${meOut && !meAbove ? `<tr class="gap"><td colspan="3">…</td></tr>${row(r.me)}` : ''}</table>${nav}</div></div></div></div>
		<p class="rksub">${nf(r.total)} joueur${r.total > 1 ? 's' : ''} classé${r.total > 1 ? 's' : ''}${note} · mis à jour toutes les 5 minutes.${cat === 'twinoid'
			? '<br>À points égaux : le plus de kubes pris/posés, puis de zones découvertes, de Coffres ouverts…' : ''}</p>`;
	box.querySelectorAll('a.fpg').forEach(a => a.onclick = e => {
		e.preventDefault(); page = +a.dataset.p;
		show().then(() => { if (box.getBoundingClientRect().top < 0) box.scrollIntoView(); });   // liens du bas : revenir en haut du tableau
	});
}
show();
