// Page « Mes jetons » (jetons.html) : porte-monnaie, historique, bonus du jour.
import { siteChrome, requireRegistered, loadWallet, saveWallet, net, api, refreshAccount, siteReady, prefetch } from '../site.js';
import { today, parisDay } from '../save.js';
import { esc } from '../text.js';
prefetch('defaults');
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'jetons' });
	// bonus régulier (réglage admin « Bonus régulier », 0 = désactivé) : bloc caché tant que le serveur ne l'annonce pas
	let every = 2, amount5 = 0;
	api('defaults').then(r => {
		document.getElementById('bonusn').textContent = '+' + r.bonus;
		if (r.bonus5 != null) document.getElementById('bonus5n').textContent = '+' + (amount5 = r.bonus5);
		document.getElementById('pack5').style.display = amount5 > 0 ? '' : 'none';
		if (r.bonus5h) { every = r.bonus5h; document.getElementById('bonus5t').textContent = every === 1 ? 'Toutes les heures' : `Toutes les ${every} heures`; }
	}).catch(() => { });
	// le bonus revient à minuit heure de Paris (le serveur compte de même) : en ligne, jour au format du serveur
	const day = () => net.logged ? parisDay() : today();
	const got = w => !!w.bonusDay && (net.logged ? w.bonusDay >= day() : w.bonusDay === day());
	// bonus régulier à heures fixes (00h00, 02h00…) : bonus5Next = heure (secondes) du prochain créneau, 0 = disponible ;
	// en solo, mêmes créneaux à l'heure de l'appareil
	const next5 = w => {
		if (net.logged) return w.bonus5Next || 0;
		if (!w.bonus5At) return 0;
		const h = every * 3600, loc = s => s - new Date(s * 1000).getTimezoneOffset() * 60, now = Math.floor(Date.now() / 1000);
		const slot = Math.floor(loc(w.bonus5At) / h);
		return Math.floor(loc(now) / h) === slot ? (slot + 1) * h + new Date(now * 1000).getTimezoneOffset() * 60 : 0;
	};
	const wait5 = w => next5(w) > Date.now() / 1000;
	const hm = s => new Date(s * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
	const render = () => {
		const w = loadWallet();
		document.getElementById('tokens').textContent = w.tokens;
		document.querySelector('.mxlogged li.token a').firstChild.textContent = w.tokens + ' ';
		const d = document.getElementById('daily');
		const done = got(w);
		d.classList.toggle('off', done);
		d.textContent = done ? 'Revenez demain' : 'Recevoir';
		const b = document.getElementById('bonus5'), waiting = wait5(w);
		b.classList.toggle('off', waiting);
		b.textContent = waiting ? 'Revenez à ' + hm(next5(w)) : 'Recevoir';
		page = 0;   // après un bonus : retour aux opérations les plus récentes
		showHist(w.history.slice(0, 10), w.history.length > 10);
	};
	// historique par pages de 10 : la 1re vient avec le compte, les suivantes du serveur (en solo : la liste du navigateur)
	let page = 0;
	const t = document.getElementById('hist');
	const pager = document.createElement('div');
	pager.className = 'histpages';
	pager.innerHTML = '<a href="#" data-d="-1">« Plus récentes</a><span></span><a href="#" data-d="1">Plus anciennes »</a>';
	t.after(pager);
	const showHist = (list, more) => {
		t.querySelectorAll('tr.h').forEach(r => r.remove());
		for (const h of list) {
			const tr = document.createElement('tr'); tr.className = 'h';
			// préfixe « Kube : » gardé en base (statistiques des ventes), masqué ici
			const label = String(h.label).replace(/^Kube : location/, 'Location').replace(/^Kube : /, '');
			tr.innerHTML = `<td>${new Date(h.date).toLocaleDateString('fr-FR')}</td><td>${h.n > 0 ? '+' : ''}${h.n}</td><td>${esc(label)}</td>`;
			t.appendChild(tr);
		}
		const [prev, num, next] = pager.children;
		prev.style.visibility = page > 0 ? '' : 'hidden';
		next.style.visibility = more ? '' : 'hidden';
		num.textContent = `Page ${page + 1}`;
		pager.style.display = page > 0 || more ? '' : 'none';
		pager.style.maxWidth = t.offsetWidth + 'px';   // aligné sur le tableau
	};
	pager.onclick = async e => {
		const a = e.target.closest('[data-d]');
		if (!a) return;
		e.preventDefault();
		const want = Math.max(0, page + +a.dataset.d), w = loadWallet();
		if (want === 0) { page = 0; showHist(w.history.slice(0, 10), w.history.length > 10); return; }
		if (!net.logged) { page = want; showHist(w.history.slice(want * 10, want * 10 + 10), w.history.length > want * 10 + 10); return; }
		try { const r = await api('history', { page: want }); page = want; showHist(r.list, r.more); } catch (err) { }
	};
	document.getElementById('daily').onclick = e => {
		e.preventDefault();
		const w = loadWallet();
		if (got(w)) return;
		if (net.logged) { api('bonus').then(() => refreshAccount()).catch(() => { }).then(render); return; }
		w.bonusDay = today();
		w.tokens += 100;
		w.history.unshift({ date: Date.now(), n: 100, label: 'Bonus quotidien' });
		saveWallet(w);
		render();
	};
	document.getElementById('bonus5').onclick = e => {
		e.preventDefault();
		const w = loadWallet();
		if (!(amount5 > 0) || wait5(w)) return;
		if (net.logged) { api('bonus5').then(() => refreshAccount()).catch(() => { }).then(render); return; }
		w.bonus5At = Math.floor(Date.now() / 1000);
		w.tokens += amount5;
		w.history.unshift({ date: Date.now(), n: amount5, label: 'Bonus ' + (every === 1 ? 'toutes les heures' : `toutes les ${every} heures`) });
		saveWallet(w);
		render();
	};
	// l'heure de retour passée, le bouton redevient « Recevoir » sans recharger la page
	setInterval(() => { if (!wait5(loadWallet()) && document.getElementById('bonus5').classList.contains('off')) render(); }, 30000);
	render();
}
