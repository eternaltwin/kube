// Page « Marché » (marche.html) : offres des joueurs, mise en vente et ses offres, prix observés, historique public des ventes.
// Tout se décide au serveur (server/controllers/marche.mjs) ; sans compte, on regarde seulement.
import { siteChrome, sitePopup, net, api, refreshAccount, loadAtlas, siteReady, prefetch, userPage, loadWallet, go } from '../site.js';
import { NAMES, LABELS, buildBlockTable, kubeRank } from '../blocks.js';
import { drawKubeIcon } from '../ui.js';
import { esc, pagesNav } from '../text.js';

const TABS = [['offres', 'Offres', 'shop.gif'], ['mes', 'Vendre / mes offres', 'home.gif'], ['prix', 'Prix observés', 'map.gif'], ['historique', 'Historique', 'forum.gif']];
const q = new URLSearchParams(location.search);
const st = { o: TABS.some(([k]) => k === q.get('o')) ? q.get('o') : 'offres', k: +q.get('k') || 0, p: +q.get('p') || 1, u: q.get('u') || '' };
const listReq = () => ({ kube: st.k, page: st.p });
if (st.o === 'offres') prefetch('market', listReq());
const atlasReq = loadAtlas();
atlasReq.catch(() => { });
await siteReady;
siteChrome({ active: 'marche' });

const box = document.getElementById('mk'), TOKEN = '<img src="img/muxxu/token.png" alt="jetons" class="mktok">';
const nf = n => Number(n).toLocaleString('fr-FR'), nf2 = n => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const jet = n => `${nf(n)} jeton${n > 1 ? 's' : ''}`, kubes = n => `${nf(n)} kube${n > 1 ? 's' : ''}`;
const label = k => LABELS[NAMES[k]] || NAMES[k] || 'n° ' + k;
const ALL = NAMES.map((n, k) => n && k ? k : 0).filter(Boolean).sort((a, b) => label(a).localeCompare(label(b), 'fr'));
const kubeCell = (k, n) => `<td class="mkk"><canvas width="60" height="68" data-kube="${k}"></canvas>${n ? `<b>${nf(n)} ×</b> ` : ''}${esc(label(k))}</td>`;
const who = (name, id) => name ? `<a href="${userPage(name, id)}">${esc(name)}</a>` : '<i>compte supprimé</i>';
const opts = (list, cur) => list.map(([v, l]) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('');
const LOCK = '<img src="img/icons/locked.gif" alt="" class="mklock">';
const canTrade = () => net.logged && !loadWallet().guest && !loadWallet().admin;
let icons = null;   // table des kubes et image, pour les dessiner
async function draw() {
	try { icons ??= await atlasReq.then(({ img, meta }) => ({ img, blocks: buildBlockTable(meta) })); } catch (e) { return; }
	box.querySelectorAll('canvas[data-kube]').forEach(c => { const b = icons.blocks[+c.dataset.kube]; if (b) drawKubeIcon(c, b, icons.img); });
}
const href = (o = {}) => {
	const v = { ...st, ...o }, s = new URLSearchParams();
	if (v.o !== 'offres') s.set('o', v.o);
	if (v.k && (v.o === 'offres' || v.o === 'historique')) s.set('k', v.k);
	if (v.u && v.o === 'historique') s.set('u', v.u);
	if (v.p > 1 && v.o !== 'prix') s.set('p', v.p);
	return 'marche' + (String(s) ? '?' + s : '');
};
const framed = html => `<div class="box4top"><div class="box4bg"><div class="box4bottom"><div class="rkbox">${html}</div></div></div></div>`;
const info = r => {
	if (r.lock !== undefined) document.getElementById('mkhow').innerHTML = r.lock ? 'Un kube en vente reste dans le sac de son vendeur, mais il est <b>verrouillé</b> : il ne peut plus être posé tant que l\'offre n\'est pas annulée.'
		: 'Un kube en vente <b>sort du sac</b> de son vendeur ; il y revient si l\'offre est annulée.';
	if (r.on !== undefined) document.getElementById('mkclosed').style.display = r.on ? 'none' : '';
};
// estimation du prix d'un kube, arrondie en dessous : au jeton, ou au centième sous 1 jeton
const low = v => v >= 1 ? Math.floor(v + 1e-9) : Math.floor(v * 100 + 1e-9) / 100;
const estN = p => low(p.est) ? nf2(low(p.est)) : 'moins de 0,01';
const estTxt = p => p?.est ? `estimation : <b>${estN(p)}</b> ${TOKEN} le kube <small>(${p.from === 'boutique' ? 'prix de la Boutique' : p.nb > 1 ? `moyenne des ${p.nb} dernières ventes` : 'dernière vente'})</small>` : 'pas encore d\'estimation';
// flèche d'une offre : verte vers le bas sous l'estimation, rouge vers le haut au-dessus, rien au prix du marché (arrondi compris)
const arrow = (o, p) => {
	const u = o.price / o.qty;
	return !p?.est || u >= low(p.est) - 1e-9 && u <= p.est + 1e-9 ? '' : u < p.est ? ' <span class="mkdown" role="img" aria-label="sous le prix du marché" title="Sous le prix du marché">▼</span>' : ' <span class="mkup" role="img" aria-label="au-dessus du prix du marché" title="Au-dessus du prix du marché">▲</span>';
};
// prix observés d'un kube, en une ligne
const observed = p => [estTxt(p), ...(p?.n ? [`dernière vente : <b>${nf2(p.last)}</b> le kube`] : []), p?.offers ? `offre la moins chère : <b>${nf2(p.low)}</b> le kube` : 'aucune offre'].join(' · ');
const pages = (r, reload) => box.querySelectorAll('a.fpg').forEach(a => a.onclick = e => {
	e.preventDefault(); st.p = +a.dataset.p;
	reload().then(() => { if (box.getBoundingClientRect().top < 0) box.scrollIntoView(); });
});

// tableau des offres, groupées par sorte de kube : toutes (onglet Offres) ou les siennes (own, onglet Vendre). Les siennes s'annulent
const offersTable = (list, r, none, own = false) => `<table class="ranking mktable"><tr><th>Offre</th><th class="num">Prix</th><th class="num">Le kube</th><th>Vendeur</th><th></th></tr>
	${list.map((o, i) => `${o.kube !== list[i - 1]?.kube ? `<tr class="mkgrp">${kubeCell(o.kube).replace('<td', '<td colspan="5"').replace('</td>', ` <span>${estTxt(r.prices[o.kube])}</span></td>`)}</tr>` : ''}<tr class="${o.mine && !own ? 'me' : ''}${o.blocked || o.ban ? ' mkblk' : ''}"><td class="mkq">${kubes(o.qty)}</td><td class="num">${nf(o.price)} ${TOKEN}</td><td class="num mku">${nf2(o.price / o.qty)}${arrow(o, r.prices[o.kube])}</td><td>${who(o.seller, o.sellerId)}</td>
		<td class="mkact">${o.ban ? '<small>ne se vend plus au Marché</small> ' : o.blocked ? `<small title="${o.mine ? 'Annulez-la pour récupérer vos kubes' : 'Son vendeur doit la récupérer'} : personne ne peut l'acheter">${LOCK} verrouillée</small> ` : ''}${o.mine ? `<a href="#" class="button" data-cancel="${o.id}">Annuler</a>` : !o.blocked && r.on && canTrade() ? `<a href="#" class="button" data-buy="${o.id}">Acheter</a>` : ''}</td></tr>`).join('')
		|| `<tr><td colspan="5" class="empty">${none}</td></tr>`}</table>`;
const bindCancel = () => box.querySelectorAll('[data-cancel]').forEach(a => a.onclick = e => { e.preventDefault(); act('market_cancel', { id: +a.dataset.cancel }, 'Offre annulée : ses kubes sont dans votre sac.'); });

const VIEWS = {
	async offres() {
		const r = await api('market', listReq());
		info(r);
		st.p = r.page;
		const nav = pagesNav(r.page, r.pages, p => href({ p }), 'rkpages');
		return [framed(`<p class="mkfilters"><label>Kube <select id="f-k">${opts([[0, 'tous'], ...ALL.filter(k => !r.ban.includes(k)).map(k => [k, label(k) + (r.prices[k]?.offers ? ` (${r.prices[k].offers})` : '')])], st.k)}</select></label></p>
			${nav}
			${offersTable(r.list, r, st.k ? 'Aucune offre pour ce kube en ce moment.' : 'Aucune offre en ce moment.')}${nav}`)
			+ (canTrade() ? '' : `<p class="rksub">${net.logged && loadWallet().admin ? 'Les administrateurs ne vendent ni n\'achètent au Marché.' : 'Pour vendre et acheter, il faut un compte inscrit.'}</p>`), () => {
			box.querySelector('#f-k').onchange = e => { st.k = +e.target.value; st.p = 1; show(); };
			box.querySelectorAll('[data-buy]').forEach(a => a.onclick = e => { e.preventDefault(); buy(r.list.find(o => o.id === +a.dataset.buy)); });
			bindCancel();
			pages(r, show);
		}];
	},
	async mes() {
		if (!canTrade()) return [framed(`<p>${net.logged && loadWallet().admin ? 'Les administrateurs ne vendent ni n\'achètent au Marché : leur inventaire est illimité.' : 'Pour vendre au Marché, il faut un compte inscrit.'}</p>`)];
		const [m, r] = await Promise.all([api('market_mine', { page: st.p }), api('market', { kube: 0, page: 1 })]);
		info(r);
		st.p = m.page;
		const nav = pagesNav(m.page, m.pages, p => href({ p }), 'rkpages');
		const free = k => (m.inv[k] || 0) - (m.locked[k] || 0);
		const mine = Object.keys(m.inv).map(Number).filter(k => free(k) > 0 && !r.ban.includes(k)).sort((a, b) => kubeRank(a) - kubeRank(b));
		return [framed(`${m.blocked ? `<div class="mkwarn"><p>${LOCK} <b>${m.blocked > 1 ? `${nf(m.blocked)} de vos offres sont verrouillées` : 'Une de vos offres est verrouillée'}.</b> Le Marché garde maintenant les kubes en vente dans le sac de leur vendeur, mais ceux de ${m.blocked > 1 ? 'ces offres en étaient déjà sortis' : 'cette offre en étaient déjà sortis'} : personne ne peut ${m.blocked > 1 ? 'les' : 'l\''} acheter, et vous ne pouvez rien mettre en vente tant que vous n'avez pas tout récupéré. Vous pourrez ensuite les remettre en vente.</p>
				<p><a href="#" class="button" id="backall">Tout récupérer</a></p></div>` : !r.on ? '' : `<h2 class="rkhead">Mettre en vente</h2>${mine.length ? `<form id="sell" class="mkfilters">
				<label>Kube <select name="kube">${opts(mine.map(k => [k, `${label(k)} (${free(k)})`]), st.k)}</select></label>
				<label>Nombre <input type="number" name="qty" min="1" value="1"></label>
				<label>Prix total <input type="number" name="price" min="1" step="1" value="1"> ${TOKEN}</label>
				<button class="button">Mettre en vente</button></form><p class="mkobs" id="mkhint"></p>` : '<p>Aucun kube à vendre dans votre inventaire.</p>'}${r.ban.length ? `<p class="mkobs">Ne se vend${r.ban.length > 1 ? 'ent' : ''} pas au Marché : ${esc(r.ban.map(label).join(', '))}.</p>` : ''}`}
			<h2 class="rkhead">Mes offres <small>${nf(m.total)} en cours</small></h2>${nav}
			${offersTable(m.offers.map(o => ({ ...o, mine: true, seller: loadWallet().pseudo, sellerId: net.me?.id })), r, 'Vous n\'avez aucune offre en cours.', true)}${nav}`), () => {
			pages(m, show);
			const all = box.querySelector('#backall');
			if (all) all.onclick = e => { e.preventDefault(); act('market_cancel', { all: 1 }, x => x.left ? `${kubesBack(x.back)} Il en reste <b>${nf(x.left)}</b> : pas assez de place dans votre sac, posez des kubes puis recommencez.` : kubesBack(x.back)); };
			bindCancel();
			const f = box.querySelector('#sell');
			if (!f) return;
			const num = n => Math.trunc(+f[n].value) || 0;
			const hint = () => {
				const k = +f.kube.value, n = num('qty'), p = r.prices[k];
				f.qty.max = free(k);
				box.querySelector('#mkhint').innerHTML = `${p?.est && n > 0 ? `Estimation pour ${kubes(n)} : <b>${jet(Math.max(1, Math.floor(n * p.est)))}</b>. Le prix est libre. ` : 'Le prix est libre. '}${esc(label(k))} : ${observed(p)}.`;
			};
			f.oninput = hint; hint();
			f.onsubmit = e => {
				e.preventDefault();
				const k = +f.kube.value, qty = num('qty'), price = num('price');
				sitePopup(`<p>Mettre en vente <b>${kubes(qty)} ${esc(label(k))}</b> pour <b>${jet(price)}</b> ?</p><p style="font-size:9pt">${r.lock ? 'Ces kubes resteront dans votre sac, verrouillés, jusqu\'à la vente ou jusqu\'à ce que vous annuliez l\'offre.' : 'Ces kubes sortiront de votre sac. Vous pourrez annuler l\'offre tant qu\'elle n\'est pas achetée, s\'il y a la place.'}</p>`,
					[['Mettre en vente', () => { act('market_sell', { kube: k, qty, price }, 'Votre offre est au Marché !'); }], ['Annuler', null]]);
			};
		}];
	},
	async prix() {
		const r = await api('market', { kube: 0, page: 1 });
		info(r);
		const list = Object.keys(r.prices).map(Number).sort((a, b) => kubeRank(a) - kubeRank(b)), dash = v => v === undefined ? '-' : nf2(v);
		return [framed(`<p class="mkobs">Prix d'un seul kube, en jetons. Estimation : moyenne des 10 dernières ventes, sinon prix de la Boutique.</p>
			<table class="ranking mktable"><tr><th>Kube</th><th class="num">Estimation</th><th class="num">Dernière vente</th><th class="num">Kubes vendus</th><th class="num">Offre la moins chère</th></tr>
			${list.map(k => { const p = r.prices[k]; return `<tr>${kubeCell(k)}<td class="num">${p.est ? estN(p) + (p.from === 'boutique' ? ' <small>(Boutique)</small>' : '') : '-'}</td><td class="num">${dash(p.last)}</td><td class="num">${nf(p.qty || 0)}</td>
				<td class="num">${p.offers ? `<a href="${href({ o: 'offres', k, p: 1 })}">${nf2(p.low)}</a>` : '-'}</td></tr>`; }).join('') || '<tr><td colspan="5" class="empty">Ni vente ni offre pour l\'instant.</td></tr>'}</table>`)];
	},
	async historique() {
		const r = await api('market_history', { kube: st.k, who: st.u, page: st.p });
		st.p = r.page;
		const nav = pagesNav(r.page, r.pages, p => href({ p }), 'rkpages');
		return [framed(`<p class="mkobs">Toutes les ventes des ${r.days} derniers jours, visibles de tous : une vente vous paraît louche ? Parlez-en sur le <a href="forums">Forum</a>.</p>
			<form id="hist" class="mkfilters"><label>Kube <select name="k">${opts([[0, 'tous'], ...ALL.map(k => [k, label(k)])], st.k)}</select></label>
			<label>Joueur <input name="u" maxlength="20" value="${esc(st.u)}" placeholder="vendeur ou acheteur"></label><button class="button">Chercher</button></form>${nav}
			<table class="ranking mktable"><tr><th>Date</th><th>Vente</th><th class="num">Prix</th><th class="num">Le kube</th><th>Vendeur</th><th>Acheteur</th></tr>
			${r.list.map(s => `<tr><td class="mkdate">${new Date(s.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</td>${kubeCell(s.kube, s.qty)}<td class="num">${nf(s.price)} ${TOKEN}</td><td class="num mku">${nf2(s.price / s.qty)}</td>
				<td>${who(s.seller, s.sellerId)}</td><td>${who(s.buyer, s.buyerId)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Aucune vente.</td></tr>'}</table>${nav}`)
			+ `<p class="rksub">${nf(r.total)} vente${r.total > 1 ? 's' : ''}.</p>`, () => {
			const f = box.querySelector('#hist'), send = () => { st.k = +f.k.value; st.u = f.u.value.trim(); st.p = 1; show(); };
			f.onsubmit = e => { e.preventDefault(); send(); };
			f.k.onchange = send;
			pages(r, show);
		}];
	},
};
let turn = 0;
async function show() {
	const n = ++turn;
	document.getElementById('mktabs').innerHTML = TABS.map(([k, l, i]) => `<a href="${href({ o: k, p: 1 })}" data-o="${k}"${k === st.o ? ' class="on"' : ''}><img src="img/icons/${i}" alt="">${l}</a>`).join('');
	document.querySelectorAll('#mktabs a').forEach(a => a.onclick = e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); st.o = a.dataset.o; st.p = 1; show(); });
	if (!net.online) { box.innerHTML = '<p class="rksub">Le Marché n\'existe qu\'en ligne.</p>'; return; }
	let html, bind;
	try { [html, bind] = await VIEWS[st.o](); } catch (e) { html = framed(`<p>${esc(e.message)}</p>`); }
	if (n !== turn) return;   // un autre onglet a été demandé entre-temps
	history.replaceState(null, '', href());
	box.innerHTML = html;
	bind?.();
	draw();
}
const kubesBack = n => n > 1 ? `<b>${nf(n)}</b> offres récupérées : leurs kubes sont dans votre sac.` : 'Offre récupérée : ses kubes sont dans votre sac.';
let busy = false;
async function act(action, data, done) {
	if (busy) return;
	busy = true;
	try {
		const r = await api(action, data);
		await refreshAccount();   // jetons de la barre, inventaire de la copie locale (le jeu ouvert est prévenu par le serveur)
		siteChrome({ active: 'marche' });
		sitePopup(`<p>${typeof done === 'function' ? done(r) : done}</p>`);
	} catch (e) { sitePopup(`<p>${esc(e.message)}</p>`); }
	busy = false;
	show();
}
function buy(o) {
	const left = loadWallet().tokens - o.price;
	if (left < 0) { sitePopup(`<p>Vous n'avez pas assez de jetons pour cette offre (${jet(o.price)}).</p>`, [['Obtenir des jetons', () => { go('jetons'); }], ['Annuler', null]]); return; }
	sitePopup(`<p>Acheter <b>${kubes(o.qty)} ${esc(label(o.kube))}</b> à ${esc(o.seller)} pour <b>${jet(o.price)}</b> ?</p><p style="font-size:9pt">Il vous restera ${jet(left)}.</p>`,
		[['Acheter', () => { act('market_buy', { id: o.id, kube: o.kube, qty: o.qty, price: o.price }, `Vous avez acheté <b>${kubes(o.qty)} ${esc(label(o.kube))}</b> : ils sont dans votre inventaire.`); }], ['Annuler', null]]);
}
show();
