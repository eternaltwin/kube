// Page « Mes zones » (meszones.html, bouton de Ma page) : mes zones louées, avec la confidentialité de chacune modifiable sur place ou
// par groupe, un bouton pour la délouer, et les zones des autres joueurs que je peux gérer. Le reste (nom, droits, prolongation) se règle dans louer.
import { siteChrome, requireRegistered, sitePopup, loadWallet, net, api, siteReady } from '../site.js';
import { loadState, saveState, applySync, RENT_SOON, zoneRight, SECRECY, secrecyOf, secrecySelect } from '../save.js';
import { esc, dateTime } from '../text.js';
import { askEnd } from '../delouer.js';
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'mapage' });
	const box = document.getElementById('content'), checked = new Set();   // zones cochées, « zx,zy »
	let busy = false;
	const change = async (keys, secret) => {
		if (busy) return;
		busy = true;
		try {
			if (net.logged) applySync(await api('rent_secret', { zones: keys.map(k => k.split(',').map(Number)), secret }));
			else { const s = loadState(); for (const k of keys) s.rentals[k].secret = secret; saveState(s); }   // jeu solo : gardé dans le navigateur
			checked.clear();
		} catch (e) { sitePopup(`<p>${esc(e.message)}</p>`); }
		busy = false;
		render();   // en échec aussi : les listes reprennent la valeur enregistrée
	};
	const left = r => {
		const ms = r.until - Date.now(), d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, mn = Math.floor(ms / 60000) % 60;
		return `${dateTime(r.until)}<br><small${ms < RENT_SOON ? ' class="soon"' : ''}>dans ${d ? `${d} j ${h} h` : `${h} h ${String(mn).padStart(2, '0')}`}</small>`;
	};
	const link = (r, k) => `louer?zx=${k.split(',')[0]}&zy=${k.split(',')[1]}`;
	const zone = (r, k) => `<td class="zname"><a href="${link(r, k)}"><b>[${k.replace(',', '][')}]</b> ${r.name ? esc(r.name) : '<i>Sans nom</i>'}</a>${r.exile ? ' <small>(exil)</small>' : ''}</td>`;
	const manage = (r, k, own) => `<td class="zact"><a href="${link(r, k)}" class="button">Gérer</a>${own ? ` <a href="#" class="button" data-end="${k}" title="Arrêter la location tout de suite, sans remboursement">Délouer</a>` : ''}</td>`;
	const render = () => {
		const w = loadWallet(), all = Object.entries(loadState().rentals || {}).filter(([, r]) => r.until > Date.now()).sort((a, b) => a[1].until - b[1].until);
		const mine = all.filter(([, r]) => !r.ownerId || r.ownerId === w.id), managed = all.filter(([, r]) => r.ownerId && r.ownerId !== w.id && zoneRight(r, w, 'manage'));
		for (const k of checked) if (!mine.some(([m]) => m === k)) checked.delete(k);
		box.innerHTML = (!mine.length ? '<p class="text">Vous ne louez aucune zone. Pour en louer une, placez-vous dessus dans le jeu et cliquez sur « Louer ».</p>'
			: `<ul class="zlegend">${SECRECY.map(l => `<li><img src="${l.icon}" class="zsecicon" alt=""><span><b>${l.name}</b> : ${l.desc}</span></li>`).join('')}</ul>
			${mine.length > 1 ? `<div class="zbulk"><span>Zones cochées :</span> ${secrecySelect(1, 'id="zbulk" aria-label="Confidentialité des zones cochées"')}
				<a href="#" class="button" id="zapply" style="width:90px">Appliquer</a> <span id="zcount"></span></div>` : ''}
			<table class="table zlist"><tr>${mine.length > 1 ? '<th><input type="checkbox" id="zall" title="Tout cocher" aria-label="Tout cocher"></th>' : ''}<th>Zone</th><th>Fin de la location</th><th>Confidentialité</th><th></th></tr>
			${mine.map(([k, r]) => { const n = secrecyOf(r); return `<tr>${mine.length > 1 ? `<td><input type="checkbox" data-c="${k}" aria-label="Cocher la zone [${k.replace(',', '][')}]"${checked.has(k) ? ' checked' : ''}></td>` : ''}${zone(r, k)}<td>${left(r)}</td>
				<td class="zsec" title="${esc(SECRECY[n].desc)}"><img src="${SECRECY[n].icon}" class="zsecicon" alt="${SECRECY[n].name}"> ${secrecySelect(n, `data-s="${k}" aria-label="Confidentialité"`)}</td>${manage(r, k, true)}</tr>`; }).join('')}</table>`)
			+ (managed.length ? `<h2 class="zsec">Zones que je gère pour d'autres joueurs</h2>
			<p class="zhint">Leur confidentialité est choisie par leur locataire.</p>
			<table class="table zlist"><tr><th>Zone</th><th>Locataire</th><th>Fin de la location</th><th></th></tr>
			${managed.map(([k, r]) => `<tr>${zone(r, k)}<td>${esc(r.owner)}</td><td>${left(r)}</td>${manage(r, k)}</tr>`).join('')}</table>` : '');
		box.querySelectorAll('[data-s]').forEach(s => s.onchange = () => change([s.dataset.s], +s.value));
		box.querySelectorAll('[data-end]').forEach(a => a.onclick = e => { e.preventDefault(); askEnd(a.dataset.end, loadState().rentals[a.dataset.end], render); });
		const all1 = document.getElementById('zall');
		if (!all1) return;
		const count = () => {
			all1.checked = checked.size === mine.length;
			all1.indeterminate = checked.size > 0 && !all1.checked;
			document.getElementById('zcount').textContent = checked.size ? `${checked.size} sur ${mine.length}` : 'aucune pour l’instant';
			document.getElementById('zapply').classList.toggle('off', !checked.size);
		};
		count();
		all1.onchange = () => {
			for (const [k] of mine) if (all1.checked) checked.add(k); else checked.delete(k);
			box.querySelectorAll('[data-c]').forEach(c => { c.checked = all1.checked; });
			count();
		};
		box.querySelectorAll('[data-c]').forEach(c => c.onchange = () => { if (c.checked) checked.add(c.dataset.c); else checked.delete(c.dataset.c); count(); });
		document.getElementById('zapply').onclick = e => { e.preventDefault(); if (checked.size) change([...checked], +document.getElementById('zbulk').value); };
	};
	render();
}
