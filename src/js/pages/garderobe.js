// Page « Garde-robe » (garderobe.html) : apparence du personnage (silhouette, couleurs, chapeau, motif de t-shirt, équipements visibles),
// avec un aperçu 3D qu'on fait tourner. Les objets de la Garde-robe s'achètent ici (action buy, comme à la Boutique).
// La tenue est enregistrée sur le serveur (action look_set), qui ne garde que ce que le joueur possède.
import { siteChrome, requireRegistered, loadWallet, saveWallet, sitePopup, net, api, siteReady, refreshAccount, prefetch } from '../site.js';
import { loadState, saveState, pushState, SHOP } from '../save.js';
import { PALETTES, HATS, PATS, EQUIP, BODIES, defaultColor, defaultEye, lookArray } from '../look.js';
import { AvatarView, snapshot } from '../avatar3d.js';
import { esc } from '../text.js';
prefetch('shop_prices');
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'boutique' });
	// prix réglés dans l'admin (le serveur débite toujours ses propres prix)
	if (net.online) {
		try {
			const { prices } = await api('shop_prices');
			for (const it of SHOP) { const p = prices[`${it.id}:${it.level || 0}`]; if (p !== undefined) it.price = p; }
		} catch (e) { }
	}
	const w0 = loadWallet(), id = w0.id || 1;
	const items = () => loadState().items || {};
	// tenue en cours de choix (pas encore enregistrée)
	const cur = JSON.parse(JSON.stringify(items().look || {}));
	cur.hide ??= [];
	const shopItem = key => SHOP.find(o => o.id === key) || { id: key, name: key, price: 0 };
	const view = () => lookArray({ ...items(), look: cur });
	let av = null;
	try { av = new AvatarView(document.getElementById('view'), { keep: true, drag: true, yaw: -0.35 }); }
	catch (e) { document.querySelector('.wview').innerHTML = '<p class="wnote">Votre navigateur ne sait pas afficher l’aperçu 3D (WebGL 2).</p>'; }
	const preview = () => { if (av) av.set(id, view()); };
	const tokens = () => { document.getElementById('tokens').textContent = loadWallet().tokens; };

	// achat d'un objet de la Garde-robe, puis on le porte tout de suite
	let busy = false;
	const buy = (key, then) => {
		const it = shopItem(key), w = loadWallet();
		if (w.tokens < it.price) { sitePopup(`<p><b>${esc(it.name)}</b> coûte ${it.price} jetons : il vous en manque ${it.price - w.tokens}.</p>`, [['Obtenir des jetons', () => { location.href = 'jetons'; }], ['Annuler', null]]); return; }
		sitePopup(`<p>Acheter <b>${esc(it.name)}</b> pour <b>${it.price} jetons</b> ?</p><p style="font-size:9pt">${it.desc || ''}</p>`, [['Acheter', async () => {
			if (busy) return;
			busy = true;
			try {
				if (net.logged) { await pushState(); await api('buy', { id: it.id, level: 0, name: it.name }); await refreshAccount(); }
				else {
					const s = loadState(); s.items[it.id] = true; saveState(s);
					w.tokens -= it.price; w.history.unshift({ date: Date.now(), n: -it.price, label: 'Kube : ' + it.name }); saveWallet(w);
				}
				if (then) then();
				tokens(); render();
			} catch (e) { sitePopup(`<p>${esc(e.message)}</p>`); }
			busy = false;
		}], ['Annuler', null]]);
	};

	const COLORS = [['k', 'Peau'], ['e', 'Yeux'], ['h', 'Cheveux'], ['s', 'T-shirt'], ['p', 'Pantalon']];
	// ordre d'affichage des couleurs (les numéros enregistrés ne changent pas)
	const SWATCH_ORDER = {
		k: [4, 0, 1, 2, 3, 5],
		e: [3, 2, 5, 1, 4, 0, 6, 7, 8],
		h: [1, 0, 2, 4, 3, 6, 5, 7, 8, 9],
		s: [0, 6, 3, 13, 9, 2, 5, 14, 1, 7, 4, 8, 12, 15, 10, 11],
		p: [9, 2, 6, 3, 8, 0, 5, 4, 1, 7],
	};
	const render = () => {
		const it = items(), box = document.getElementById('opts');
		let html = '';
		// silhouette : gratuite pour tous, comme la couleur de peau
		html += '<h3>Silhouette</h3><div class="wchoices">' + BODIES.map(b =>
			`<button data-f="fem" data-n="${b.n}" class="${(cur.fem === 1 ? 1 : 0) === b.n ? 'on' : ''}"><img data-thumb="fem:${b.n}" alt="">${esc(b.name)}</button>`).join('') + '</div>';
		for (const [k, label] of COLORS) {
			const free = k === 'k' || k === 'e' || k === 'h' || it.dye, v = cur[k] ?? -1;
			const orig = k === 'e' ? defaultEye(cur.fem) : defaultColor(id, k);
			html += `<h3>${label}</h3><div class="wswatches${free ? '' : ' off'}">`
				+ `<button data-k="${k}" data-v="-1" class="${v < 0 ? 'on' : ''}" title="Couleur d'origine" style="background:${PALETTES[k][orig]}">↺</button>`
				+ SWATCH_ORDER[k].map(i => `<button data-k="${k}" data-v="${i}" class="${v === i ? 'on' : ''}" style="background:${PALETTES[k][i]}"></button>`).join('')
				+ '</div>';
			if (k === 'h' && !it.dye) html += `<p class="wnote"><b>Teinturier Kubeton</b> : choisissez aussi la couleur du t-shirt et du pantalon.<br>
				<a href="#" class="button wbuy" data-buy="dye">Acheter (${shopItem('dye').price} jetons)</a></p>`;
		}
		const choice = (title, list, field) => {
			html += `<h3>${title}</h3><div class="wchoices">`
				+ `<button data-f="${field}" data-n="0" class="${!cur[field] ? 'on' : ''}"><span class="wthumb none">∅</span>Aucun</button>`;
			// du moins cher au plus cher
			for (const o of [...list].sort((a, b) => shopItem(a.key).price - shopItem(b.key).price)) {
				const own = !!it[o.key];
				html += `<button data-f="${field}" data-n="${o.n}" data-key="${o.key}" class="${cur[field] === o.n ? 'on' : ''}${own ? '' : ' locked'}">`
					+ `<img data-thumb="${field}:${o.n}" alt="">${esc(o.name)}${own ? '' : `<small>${shopItem(o.key).price} jetons</small>`}</button>`;
			}
			html += '</div>';
		};
		choice('Chapeau', HATS, 'hat');
		choice('Motif du t-shirt', PATS, 'pat');
		const owned = EQUIP.filter(e => it[e.key]);
		html += '<h3>Équipements visibles</h3>' + (owned.length
			? owned.map(e => {
				// nom du modèle possédé (celui de la Boutique) et son niveau
				const lvl = it[e.key] === true ? 0 : +it[e.key] || 0;
				const sh = SHOP.find(o => o.id === e.key && (o.level || 0) === lvl);
				const name = (sh ? sh.name : e.name.replace(/ \(.*\)$/, '')) + (e.key === 'fins' ? ' (dans l\'eau)' : '');
				return `<label class="wequip"><input type="checkbox" data-eq="${e.key}"${cur.hide.includes(e.key) ? '' : ' checked'}> ${esc(name)}${lvl ? ` <small>niv. ${lvl}</small>` : ''}</label>`;
			}).join('')
			: '<p class="wnote">Les objets de la <a href="boutique">Boutique</a> (sac, baskets, gants, montre, appareil photo...) se voient sur votre personnage.</p>');
		box.innerHTML = html;
		// vignettes : le personnage avec ce chapeau ou ce motif (même s'il n'est pas encore acheté)
		const base = view();
		for (const img of box.querySelectorAll('img[data-thumb]')) {
			const [f, n] = img.dataset.thumb.split(':');
			const a = base.slice();
			a[f === 'hat' ? 4 : f === 'pat' ? 5 : 11] = +n;
			try { img.src = snapshot(id, a, { yaw: 0.45 }); } catch (e) { }
		}
		box.querySelectorAll('.wswatches:not(.off) button').forEach(b => b.onclick = () => { cur[b.dataset.k] = +b.dataset.v; render(); });
		box.querySelectorAll('.wswatches.off button').forEach(b => b.onclick = () => buy('dye', () => { cur[b.dataset.k] = +b.dataset.v; }));
		box.querySelectorAll('a[data-buy]').forEach(a => a.onclick = e => { e.preventDefault(); buy(a.dataset.buy); });
		box.querySelectorAll('.wchoices button').forEach(b => b.onclick = () => {
			const f = b.dataset.f, n = +b.dataset.n, key = b.dataset.key;
			if (key && !items()[key]) { buy(key, () => { cur[f] = n; }); return; }
			cur[f] = n; render();
		});
		box.querySelectorAll('input[data-eq]').forEach(i => i.onchange = () => {
			cur.hide = cur.hide.filter(k => k !== i.dataset.eq);
			if (!i.checked) cur.hide.push(i.dataset.eq);
			preview();
		});
		document.getElementById('saved').textContent = '';
		preview();
	};
	document.getElementById('save').onclick = async e => {
		e.preventDefault();
		if (busy) return;
		busy = true;
		const msg = document.getElementById('saved');
		try {
			if (net.logged) { await api('look_set', { look: cur }); await refreshAccount(); }
			else { const s = loadState(); s.items.look = cur; saveState(s); }
			msg.textContent = 'Tenue enregistrée ! Les autres joueurs la verront dans la minute.';
		} catch (err) { sitePopup(`<p>${esc(err.message)}</p>`); }
		busy = false;
	};
	tokens();
	render();
	document.getElementById('page').style.display = '';
}
