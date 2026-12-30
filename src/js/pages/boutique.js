// Page « Boutique » (boutique.html) : objets à acheter et kubes rachetés.
import { siteChrome, requireRegistered, sitePopup, loadWallet, saveWallet, net, api, refreshAccount, loadAtlas, siteReady, prefetch, go } from '../site.js';
import { loadState, saveState, pushState, SHOP, POWER, today, applySync, dtcLocal, ZONE, historyDaily, WATER_LABEL } from '../save.js';
import { buildBlockTable } from '../blocks.js';
import { drawKubeIcon } from '../ui.js';
import { esc } from '../text.js';
prefetch('shop_prices');
if (loadWallet().id) prefetch('dtc', { info: 1 });
const atlasReq = loadWallet().id && !loadWallet().guest ? loadAtlas() : null;
atlasReq?.catch(() => { });
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'boutique' });
	// en ligne : prix d'achat réglés dans l'admin (le serveur débite toujours ses propres prix)
	if (net.online) {
		try {
			const { prices } = await api('shop_prices');
			for (const it of SHOP) { const p = prices[`${it.id}:${it.level || 0}`]; if (p !== undefined) it.price = p; }
		} catch (e) { }
	}
	// Dématérialisateur Tri-Chromé (voir dtcLocal dans js/save.js et l'action dtc du serveur)
	let dtc = null;
	const loadDtc = async () => {
		if (!net.logged) dtc = dtcLocal(loadState());
		else try { dtc = await api('dtc', { info: 1 }); } catch (e) { dtc = null; }
	};
	await loadDtc();
	const dtcPrice = () => !dtc ? '' : dtc.price === null ? 'Épuisé aujourd\'hui'
		: dtc.price ? `${dtc.price} <img src="img/muxxu/token.png" alt="jetons">`
		: `Gratuit <small>(${dtc.free - dtc.used} / ${dtc.free} aujourd'hui)</small>`;
	const render = () => {
		const s = loadState(), w = loadWallet();
		document.getElementById('tokens').textContent = w.tokens;
		document.querySelector('.mxlogged li.token a').firstChild.textContent = w.tokens + ' ';
		const ul = document.getElementById('shop');
		ul.innerHTML = '';
		for (const it of SHOP) {
			if (it.wardrobe) continue;   // la Garde-robe a sa page (garderobe.html), où ses objets s'achètent
			// les équipements à niveaux s'achètent dans l'ordre : on ne montre que le prochain niveau
			const lvl = s.items[it.id] || 0;
			const maxLvl = Math.max(...SHOP.filter(o => o.id === it.id).map(o => o.level || 0));
			if (it.level && it.level !== Math.min(lvl + 1, maxLvl)) continue;
			const owned = it.level ? lvl >= it.level : (it.use === 'Permanent' && s.items[it.id]);
			// un objet déjà possédé disparaît de la boutique (sauf l'Eau Vital et le DTC, toujours proposés)
			if (owned) continue;
			const li = document.createElement('li');
			li.innerHTML = `<div class="box1top"><div class="box1bg"><div class="box1bottom">
				<img class="item" src="${it.img}" alt="">
				<div class="shophead"><h2>${it.name}${it.level || maxLvl ? ' <small>niv. ' + (it.level || 1) + '</small>' : ''}${it.isNew ? ' <small style="color:#a00c0c">nouveau</small>' : ''}</h2>
				<p class="price">${it.id === 'dtc' ? dtcPrice() : it.price ? `${it.price} <img src="img/muxxu/token.png" alt="jetons">` : 'Gratuit'}</p></div>
				<p class="desc">${it.desc}</p>
			</div></div></div>`;
			const box = li.querySelector('.box1bottom');
			const foot = document.createElement('div');
			foot.className = 'shopfoot';
			if (owned) foot.innerHTML = '<p class="owned">Vous possédez cet objet.</p>';
			else {
				const a = document.createElement('a');
				a.href = '#'; a.className = 'button';
				a.textContent = it.id === 'dtc' ? 'Utiliser' : 'Acheter';
				a.onclick = e => { e.preventDefault(); buy(it); };
				foot.appendChild(a);
			}
			box.appendChild(foot);
			ul.appendChild(li);
		}
	};
	let busy = false;
	const useDtc = async () => {
		if (busy) return;
		if (!dtc) await loadDtc();
		const d = dtc;
		if (!d) { sitePopup('<p>Le serveur ne répond pas. Réessayez dans un instant.</p>'); return; }
		if (d.price === null) {
			sitePopup(`<p>Vous avez déjà utilisé <b>${d.max} fois</b> le Dématérialisateur Tri-Chromé aujourd'hui.<br>Revenez demain !</p>`);
			return;
		}
		if (d.price > 0) {
			if (loadWallet().tokens < d.price) {
				sitePopup(`<p>Vous avez utilisé vos ${d.free} Dématérialisations gratuites d'aujourd'hui, la suivante coûte <b>${d.price} jetons</b>
					et vous n'en avez pas assez.</p>`, [['Obtenir des jetons', () => { go('jetons'); }], ['Annuler', null]]);
				return;
			}
			sitePopup(`<p>Vous avez utilisé vos ${d.free} Dématérialisations gratuites d'aujourd'hui.</p>
				<p>Utiliser encore le <b>Dématérialisateur Tri-Chromé</b> pour <b>${d.price} jetons</b> ?</p>`,
				[['Utiliser', () => { doDtc(d); }], ['Annuler', null]]);
			return;
		}
		doDtc(d);
	};
	const doDtc = async d => {
		if (busy) return;
		busy = true;
		try {
			// zone quittée (dtcFrom) : la dernière position ne se reprend plus, mais la zone reste proposée comme départ
			const from = s => s.px === null ? null : Math.floor(s.px / ZONE) + ',' + Math.floor(s.py / ZONE);
			if (net.logged) {
				await pushState();
				dtc = await api('dtc', { price: d.price });
				const s = loadState(); s.dtcFrom = dtc.from ?? from(s); saveState(s);
				await refreshAccount();
			} else {
				const s = loadState(), w = loadWallet();
				if (d.price) { w.tokens -= d.price; w.history.unshift({ date: Date.now(), n: -d.price, label: 'Kube : Dématérialisateur Tri-Chromé' }); }
				s.dtcDay = today(); s.dtcN = d.used + 1;
				s.dtcFrom ??= from(s);
				saveState(s); saveWallet(w);
				dtc = dtcLocal(s);
			}
		} catch (e) {
			busy = false; dtc = null; await loadDtc(); render();
			sitePopup(`<p>${e.message}</p>`);
			return;
		}
		// le message s'affiche au milieu de la page du choix de la zone de départ (choisir.html, paramètre dtc = jetons payés) ;
		// busy reste vrai : on quitte la page
		location.href = 'choisir?dtc=' + d.price;
	};
	const buy = async (it, confirmed = false) => {
		if (busy) return;
		if (it.id === 'dtc') { useDtc(); return; }
		const s = loadState(), w = loadWallet();
		// l'Eau Minérale Vital ne se boit que s'il reste la moitié de l'énergie ou moins
		if (it.id === 'water' && (s.infinite || s.power > POWER / 2)) {
			const left = Math.round(s.power / POWER * 100);
			sitePopup(`<p>Vous n'avez pas encore soif ! Il vous reste ${s.infinite ? 'une énergie illimitée' : `${left} % de votre énergie`}.<br>
				L'Eau Minérale Vital ne peut se boire que lorsqu'il vous reste <b>50 %</b> d'énergie ou moins.</p>`);
			return;
		}
		if (w.tokens < it.price) {
			sitePopup(`<p>Vous n'avez pas assez de jetons Muxxu pour acheter <b>${it.name}</b>.</p>`,
				[['Obtenir des jetons', () => { go('jetons'); }], ['Annuler', null]]);
			return;
		}
		// confirmation avant tout achat, sauf l'Eau Minérale Vital (bue tout de suite)
		if (!confirmed && it.id !== 'water') {
			sitePopup(`<p>Voulez-vous vraiment acheter <b>${it.name}</b>${it.level ? ` (niveau ${it.level})` : ''}
				pour <b>${it.price} jetons</b> ?</p><p style="font-size:9pt">Il vous restera ${w.tokens - it.price} jetons.</p>`,
				[['Acheter', () => { buy(it, true); }], ['Annuler', null]]);
			return;
		}
		// en ligne : le serveur vérifie et débite les jetons (la partie en cours lui est envoyée d'abord)
		if (net.logged) {
			busy = true;
			try {
				await pushState();
				await api('buy', { id: it.id, level: it.level || 0, name: it.name });
				await refreshAccount();
				sitePopup(`<p>${it.id === 'water' ? 'Glou glou... Votre énergie est de nouveau au maximum !' : `Vous avez acheté : <b>${it.name}</b> !`}</p>`);
			} catch (e) { sitePopup(`<p>${e.message}</p>`); }
			busy = false;
			render();
			return;
		}
		w.tokens -= it.price;
		if (it.price && it.id === 'water') historyDaily(w, -it.price, WATER_LABEL);   // une ligne par jour, comme les Dolmens
		else if (it.price) w.history.unshift({ date: Date.now(), n: -it.price, label: 'Kube : ' + it.name });
		let msg = `Vous avez acheté : <b>${it.name}</b> !`;
		if (it.id === 'water') { s.power = POWER; s.stats.waters++; msg = 'Glou glou... Votre énergie est de nouveau au maximum !'; }
		else if (it.level) s.items[it.id] = it.level;
		else s.items[it.id] = true;
		if (it.id === 'beton' && (s.inv[1] || 0) < [0, 3, 6, 10][it.level || 1]) s.inv[1] = [0, 3, 6, 10][it.level || 1];
		saveState(s); saveWallet(w);
		sitePopup(`<p>${msg}</p>`);
		render();
	};
	render();

	// ------------------------------------------------------------ achat et rachat des kubes (en ligne seulement : le serveur vérifie tout)
	const DESC = {
		75: 'Issu d\'un mégakube de Caisses ou de Rubix.',
		71: 'Issu d\'un mégakube d\'Ombre ou de Lumière.',
		67: 'Issu d\'un mégakube d\'Emeraude, de Rubis ou de Saphir.',
		68: 'Issu d\'un mégakube d\'Or.',
		66: 'Issu d\'un mégakube d\'Améthyste.',
		56: 'Issu d\'un mégakube de kubes Sombres.',
		78: 'Issu d\'un mégakube de Ressorts. Saute deux fois plus haut.',
		70: 'Le plus rare des trésors de Coffre.',
		74: 'Trouvé dans les Coffres.',
	};
	const sellZone = document.getElementById('sellzone');
	if (net.logged && !loadWallet().guest) (async () => {
		const { img, meta } = await (atlasReq ?? loadAtlas());
		const blocks = buildBlockTable(meta);
		let sellBusy = false, showAll = false;
		const LONG = 12;   // liste plus longue : seulement ce qu'on peut vendre, le reste sur demande
		const renderSell = async () => {
			await pushState();   // la partie en cours d'abord : l'inventaire du serveur est à jour
			const r = await api('kube_shop');
			renderBuy(r.buy);
			sellZone.style.display = r.sell.length ? '' : 'none';
			const left = Math.max(0, r.cap - r.today);
			document.getElementById('sellcap').innerHTML = r.cap > 0 ? `Vous pouvez encore gagner <b>${left}</b> jetons aujourd'hui en vendant des kubes (maximum ${r.cap} par jour).${r.sell.some(k => k.price > r.cap) ? ' Un kube qui vaut plus que ce maximum se vend seul, un jour où vous n\'avez rien vendu d\'autre.' : ''}` : '';
			const ul = document.getElementById('sell');
			ul.innerHTML = '';
			const hidden = r.sell.length > LONG ? r.sell.filter(it => !it.sellable).length : 0;
			const more = document.getElementById('sellmore');
			more.style.display = hidden ? '' : 'none';
			more.innerHTML = `${hidden === r.sell.length ? 'Aucun kube de votre inventaire ne peut être vendu pour le moment. ' : ''}<a href="#">${showAll ? 'Ne montrer que ce que je peux vendre' : `Voir les ${hidden} autres kubes rachetés`}</a>`;
			more.querySelector('a').onclick = e => { e.preventDefault(); showAll = !showAll; renderSell().catch(() => {}); };
			for (const it of r.sell) {
				if (hidden && !showAll && !it.sellable) continue;
				const b = blocks[it.id];
				const li = document.createElement('li');
				li.innerHTML = `<div class="box1top"><div class="box1bg"><div class="box1bottom">
					<canvas class="item" width="60" height="68"></canvas>
					<div class="shophead"><h2>${b.label}</h2>
					<p class="price">${it.price} <img src="img/muxxu/token.png" alt="jetons"> <small>le kube</small></p></div>
					<p class="desc">${DESC[it.id] || ''}<br><b>Dans votre inventaire : ${it.have}</b>${it.locked ? `<br>(${it.locked} en vente au Marché)` : ''}</p>
					<div class="shopfoot sellfoot"></div>
				</div></div></div>`;
				drawKubeIcon(li.querySelector('canvas'), b, img);
				const foot = li.querySelector('.sellfoot');
				if (!it.sellable) { foot.innerHTML = `<p class="owned">Aucun kube à vendre.</p>`; li.classList.add('none'); }
				else {
					foot.innerHTML = `<input type="number" min="1" max="${it.sellable}" value="1"> <a href="#" class="button">Vendre</a>`;
					const inp = foot.querySelector('input');
					foot.querySelector('a').onclick = async e => {
						e.preventDefault();
						const n = Math.max(1, Math.min(it.sellable, Math.trunc(+inp.value) || 1)), gain = n * it.price;
						if (sellBusy) return;
						sitePopup(`<p>Vendre <b>${n} kube${n > 1 ? 's' : ''} ${b.label}</b> pour <b>${gain}</b> jeton${gain > 1 ? 's' : ''} ?</p>`, [['Vendre', async () => {
							sellBusy = true;
							try {
								const res = await api('sell', { id: it.id, n, gain, name: b.label });
								if (res.state) saveState(res.state);
								applySync({ tokens: res.tokens });
								await refreshAccount();
								sitePopup(`<p>Vendu ! Vous recevez <b>${res.gain}</b> jeton${res.gain > 1 ? 's' : ''}.</p>`);
							} catch (err) { sitePopup(`<p>${err.message}</p>`); }
							sellBusy = false;
							render(); renderSell().catch(() => {});
						}], ['Annuler', null]]);
					};
				}
				ul.appendChild(li);
			}
		};
		// achat : liste déroulante des kubes en vente (prix de l'admin), puis le nombre
		const $ = id => document.getElementById(id), tok = n => `<b>${n}</b> jeton${n > 1 ? 's' : ''}`;
		let picked = 0;
		const renderBuy = list => {
			$('buyzone').style.display = list.length ? '' : 'none';
			if (!list.length) return;
			const sel = $('kbsel'), inp = $('kbn'), go1 = $('kbgo');
			sel.innerHTML = list.map(it => `<option value="${it.id}">${esc(blocks[it.id].label)} : ${it.price} jeton${it.price > 1 ? 's' : ''}</option>`).join('');
			if (list.some(it => it.id === picked)) sel.value = picked;
			const cur = () => list.find(it => it.id === +sel.value), num = it => Math.max(1, Math.min(it.room, Math.trunc(+inp.value) || 1));
			const info = () => {
				const it = cur(), n = num(it), cv = document.querySelector('#buyzone canvas');
				picked = it.id;
				cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
				drawKubeIcon(cv, blocks[it.id], img);
				inp.max = it.room;
				$('kbfoot').style.display = it.room ? '' : 'none';
				$('kbinfo').innerHTML = `${DESC[it.id] ? DESC[it.id] + '<br>' : ''}Dans votre inventaire : <b>${it.have}</b>. ${it.room ? `Prix : ${tok(n * it.price)}${n > 1 ? ` les ${n}` : ''}.` : 'Votre sac est plein pour ce kube.'}`;
			};
			sel.onchange = () => { inp.value = 1; info(); };
			inp.oninput = info;
			go1.onclick = e => {
				e.preventDefault();
				if (sellBusy) return;
				const it = cur(), n = num(it), cost = n * it.price, label = blocks[it.id].label, have = loadWallet().tokens;
				if (have < cost) { sitePopup(`<p>Vous n'avez pas assez de jetons Muxxu pour acheter <b>${n} × ${label}</b> (${cost} jetons).</p>`, [['Obtenir des jetons', () => { go('jetons'); }], ['Annuler', null]]); return; }
				sitePopup(`<p>Voulez-vous vraiment acheter <b>${n} × ${label}</b> pour ${tok(cost)} ?</p><p style="font-size:9pt">Il vous restera ${have - cost} jetons.</p>`, [['Acheter', async () => {
					if (sellBusy) return;
					sellBusy = true;
					try {
						const res = await api('kube_buy', { id: it.id, n, cost });
						if (res.state) saveState(res.state);
						applySync({ tokens: res.tokens });
						await refreshAccount();
						inp.value = 1;
						sitePopup(`<p>Vous avez acheté : <b>${n} × ${label}</b> !</p>`);
					} catch (err) { sitePopup(`<p>${esc(err.message)}</p>`); }
					sellBusy = false;
					render(); renderSell().catch(() => {});
				}], ['Annuler', null]]);
			};
			info();
		};
		renderSell().catch(() => {});
	})();
}
