// Page « Nouveautés » (nouveautes.html) : les patchnotes, écrits dans le panneau admin (onglet Patchnotes), le plus récent d'abord.
// Une notification « patch » mène ici (nouveautes#p<id>) : ce patchnote est alors mis en avant.
import { siteChrome, net, api, siteReady, prefetch } from '../site.js';
import { esc } from '../text.js';
import { patchnoteBody } from '../patchnote.js';
prefetch('patchnotes');
await siteReady;
siteChrome({ active: 'nouveautes' });
const box = document.getElementById('patchnotes');
const day = t => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const MONTHS = ['janv.', 'févr.', 'mars', 'avril', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
// date à gauche de la frise : le jour en gros, le mois dessous (et l'année si ce n'est pas celle-ci)
const dateBlock = t => { const d = new Date(t), y = d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '';
	return `<div class="pndate" title="${day(t)}"><b>${d.getDate()}</b><i>${MONTHS[d.getMonth()]}${y}</i></div>`; };
if (!net.online) box.innerHTML = '<p>Les nouveautés ne se voient qu’en ligne.</p>';
else {
	try {
		const { list } = await api('patchnotes');
		box.className = list.length ? 'pnjournal' : '';
		box.innerHTML = list.length ? list.map(p => `<div class="patchnote" id="p${p.id}">${dateBlock(p.date)}
			<h3>${esc(p.title)}</h3>
			<div class="pnbody">${patchnoteBody(p.body)}</div></div>`).join('') : '<p class="muted">Aucun patchnote pour l’instant.</p>';
		const at = location.hash && document.getElementById(location.hash.slice(1));
		// patchnote demandé (notification, lien de l'admin) : son haut au cinquième de l'écran, ni collé en haut (on ne voyait plus
		// le patchnote d'avant ni où l'on était) ni au milieu (2026-12-12, comme les nouveaux messages du forum)
		if (at) { at.classList.add('on'); scrollTo(0, Math.max(0, at.getBoundingClientRect().top + scrollY - innerHeight / 5)); }
	} catch (e) { box.innerHTML = `<p>${esc(e.message)}</p>`; }
}
