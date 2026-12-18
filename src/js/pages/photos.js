// Page « Photos » (photos.html) : toutes les photos des joueurs.
// Galerie de toutes les photos visibles des joueurs (lien « Photos » de la barre du haut, à côté du Musée) : les plus récentes,
// les plus anciennes, les plus aimées ou les plus commentées, 40 par page. Chaque photo mène à sa page (commentaires, J'aime).
// Ouverte aussi aux visiteurs sans compte, en ligne.
import { siteChrome, requireRegistered, isRegistered, net, api, userPage, siteReady, prefetch } from '../site.js';
import { esc } from '../text.js';
const SORTS = [['recent', 'Les plus récentes'], ['likes', 'Les plus aimées'], ['comments', 'Les plus commentées'], ['old', 'Les plus anciennes']];
const q = new URLSearchParams(location.search);
let sort = SORTS.some(([k]) => k === q.get('tri')) ? q.get('tri') : 'recent', page = Math.max(0, (+q.get('page') || 1) - 1);
prefetch('photo_gallery', { sort, page });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if ((net.online && !net.logged && !isRegistered()) || requireRegistered()) {
	siteChrome({ active: 'photos' });
	// légende courte (« 2 déc. », l'année seulement si ce n'est pas celle-ci) ; date complète dans l'infobulle
	const day = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
	const short = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(new Date(d).getFullYear() !== new Date().getFullYear() ? { year: '2-digit' } : {}) });
	const list = document.getElementById('photos');
	const show = async () => {
		history.replaceState(null, '', `photos${sort !== 'recent' || page ? `?tri=${sort}${page ? `&page=${page + 1}` : ''}` : ''}`);
		document.getElementById('sort').innerHTML = SORTS.map(([k, l]) => k === sort ? `<b>${l}</b>` : `<a href="#" data-s="${k}">${l}</a>`).join(' · ');
		document.querySelectorAll('[data-s]').forEach(a => a.onclick = e => { e.preventDefault(); sort = a.dataset.s; page = 0; show(); });
		if (!net.online) { list.innerHTML = '<li style="background:none;cursor:default;width:auto"><p style="width:auto">Les photos des autres joueurs ne se voient qu\'en ligne.</p></li>'; return; }
		let r;
		try { r = await api('photo_gallery', { sort, page }); }
		catch (e) { list.innerHTML = `<li style="background:none;cursor:default;width:auto"><p style="width:auto">${esc(e.message)}</p></li>`; return; }
		document.getElementById('nphotos').textContent = r.total ? `(${r.total})` : '';
		list.innerHTML = r.photos.length ? r.photos.map(p => `<li onclick="location.href='photo?id=${p.id}'" title="${esc(p.title)}${p.zx !== null ? ` — zone [${p.zx}][${p.zy}]` : ''} — ${day(p.date)}">
			<a href="photo?id=${p.id}"><img src="${p.thumb}" width="100" height="75" alt=""></a>
			${p.likes || p.comments ? `<span class="photometa">${p.likes ? `<img src="img/icons/heart.svg" alt="">${p.likes}` : ''}${p.comments ? `<img src="img/icons/comment.svg" alt="">${p.comments}` : ''}</span>` : ''}
			<p><a href="photo?id=${p.id}">${esc(p.title)}</a></p>
			<p class="by"><a href="${userPage(p.author, p.authorId)}" onclick="event.stopPropagation()">${esc(p.author)}</a> · ${short(p.date)}</p></li>`).join('')
			: '<li style="background:none;cursor:default"><img src="img/loc/fr/nophoto.gif" alt=""></li>';
		const n = Math.ceil(r.total / r.per);
		document.getElementById('pages').innerHTML = n > 1 ? Array.from({ length: n }, (_, i) => i === page ? `<b>${i + 1}</b>` : `<a href="#" data-p="${i}">${i + 1}</a>`).join(' ') : '';
		document.querySelectorAll('[data-p]').forEach(a => a.onclick = e => { e.preventDefault(); page = +a.dataset.p; show(); scrollTo(0, 0); });
	};
	show();
}
