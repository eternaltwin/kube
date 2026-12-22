// Page d'accueil (index.html) : diaporama, inscription et connexion.
import { siteChrome, isRegistered, sitePopup, loadWallet, saveWallet, net, api, refreshAccount, siteReady } from '../site.js';
import { esc } from '../text.js';
// déjà connecté : droit au jeu, qui vérifie le compte lui-même (et renvoie ici s'il ne l'est plus)
{ const w = loadWallet(); if (w.registered && w.id && !w.guest && !location.hash && !location.search) location.replace('play'); }
await siteReady;
// (avec Eternaltwin, un visiteur reste ici : il doit relier sa partie à un compte Eternaltwin)
if (isRegistered() && location.hash !== '#inscription' && location.hash !== '#connexion') location.replace('play');
else {
	siteChrome({ active: './' });
	// diaporama (screenshots.swf)
	const imgs = [...document.querySelectorAll('#slides img')];
	const nums = document.querySelector('#slides .nums'), cap = document.querySelector('#slides .cap');
	let cur = 0, timer;
	const show = i => {
		imgs[cur].classList.remove('on'); nums.children[cur].classList.remove('on');
		cur = i;
		imgs[cur].classList.add('on'); nums.children[cur].classList.add('on');
		cap.textContent = imgs[cur].dataset.cap;
		clearTimeout(timer); timer = setTimeout(() => show((cur + 1) % imgs.length), 4000);
	};
	imgs.forEach((_, i) => { const s = document.createElement('span'); s.textContent = i + 1; s.onclick = () => show(i); nums.appendChild(s); });
	show(0);

	// en ligne, sans Eternaltwin : compte sur le serveur (pseudo + mot de passe)
	const account = (mode = 'register') => {
		const guest = !!loadWallet().guest;
		const ov = sitePopup(`<p><b>${mode === 'register' ? 'Créer votre compte Kube' : 'Connexion à Kube'}</b></p>
			${guest && mode === 'register' ? '<p style="font-size:9pt">Votre partie de visiteur (kubes, jetons, constructions) est conservée.</p>' : ''}
			${guest && mode === 'login' ? '<p style="font-size:9pt">Vous jouerez avec ce compte ; la partie de visiteur en cours sera abandonnée.</p>' : ''}
			<div class="formrow"><label for="pseudo">Pseudo :</label><input type="text" id="pseudo" maxlength="20" autocomplete="username"></div>
			<div class="formrow"><label for="pass">Mot de passe :</label><input type="password" id="pass" maxlength="100" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}"></div>
			<p class="err" style="color:#a00c0c;font-weight:bold;min-height:1em"></p>
			<p style="font-size:9pt"><a href="#" id="switch">${mode === 'register' ? 'Déjà un compte ? Se connecter' : 'Pas encore de compte ? S\'inscrire'}</a></p>`,
			[['Annuler', null], [mode === 'register' ? 'Créer mon compte' : 'Me connecter', ov => {
				const pseudo = ov.querySelector('#pseudo').value.trim(), pass = ov.querySelector('#pass').value;
				const err = ov.querySelector('.err');
				err.textContent = '';
				api(mode, { pseudo, pass }).then(async () => {
					await refreshAccount();
					location.href = mode === 'register' && !guest ? 'choisir' : 'play';
				}).catch(e => { err.textContent = e.message; });
				return false;
			}]]);   // Annuler à gauche, valider à droite
		ov.querySelector('#switch').onclick = e => { e.preventDefault(); ov.remove(); account(mode === 'register' ? 'login' : 'register'); };
		ov.querySelector('#pass').onkeydown = e => { if (e.key === 'Enter') [...ov.querySelectorAll('a.button')].pop().click(); };   // Entrée : le bouton de droite (valider)
		setTimeout(() => ov.querySelector('#pseudo').focus(), 50);
	};
	const subscribe = () => {
		// connexion avec Eternaltwin : directement sa page (elle propose aussi de créer un compte Eternaltwin) ; elle ne relie
		// pas la partie de visiteur : c'est le bouton orange « Relier ma partie »
		if (net.online && net.etwin) { location.href = 'auth/etwin'; return; }
		if (net.online) { account(location.hash === '#connexion' ? 'login' : 'register'); return; }
		sitePopup(`<p><b>Votre compte Kube</b></p>
			<p>Choisissez un pseudo : <input type="text" id="pseudo" maxlength="20" value="${loadWallet().pseudo}"></p>
			<p style="font-size:9pt">Il n'y a plus de serveur Muxxu : votre compte et votre monde sont enregistrés dans ce navigateur.</p>`,
			[['Valider mon inscription', ov => {
				const v = ov.querySelector('#pseudo').value.trim();
				if (!v) return false;
				const w = loadWallet();
				w.pseudo = v.slice(0, 20);
				w.registered = true;
				if (!w.welcome) { w.welcome = true; w.tokens += 300; w.history.unshift({ date: Date.now(), n: 300, label: 'Cadeau de bienvenue' }); }
				saveWallet(w);
				location.href = 'choisir';
			}], ['Annuler', null]]);
		setTimeout(() => document.getElementById('pseudo').focus(), 50);
	};
	const sub = document.getElementById('subscribe');
	sub.onclick = e => { e.preventDefault(); subscribe(); };
	// avec Eternaltwin : un seul bouton « Connexion » (compte Eternaltwin) ; plus de jeu sans compte. Le bouton orange n'apparaît
	// que si ce navigateur a une partie de visiteur (ouverte, ou à reprendre) : il la relie à un compte Eternaltwin.
	if (net.online && net.etwin) {
		sub.textContent = 'Connexion';
		const back = net.guestBack;
		if (back) {
			const gp = document.getElementById('guestplay'), note = document.getElementById('guestnote');
			gp.style.display = ''; note.style.display = '';
			gp.textContent = 'Relier ma partie';
			gp.classList.add('resume');
			note.textContent = `Votre partie de visiteur (${back}) vous attend : reliez-la à votre compte Eternaltwin pour continuer à jouer.`;
			gp.onclick = e => {
				e.preventDefault();
				// pas de connexion au site en visiteur : la partie n'est reliée (et le joueur connecté) qu'au retour d'Eternaltwin
				location.href = 'auth/etwin?link=1&back=play';
			};
		}
	}
	// jouer sans compte : un compte visiteur est créé sur le serveur (il pourra devenir un vrai compte)
	else if (net.online && !isRegistered()) {
		const gp = document.getElementById('guestplay'), note = document.getElementById('guestnote');
		gp.style.display = ''; note.style.display = '';
		// partie de visiteur déjà commencée dans ce navigateur (clé de reprise gardée par le serveur) : on la reprend
		if (net.guestBack) {
			gp.textContent = 'Reprendre ma partie';
			gp.classList.add('resume');
			note.textContent = `Votre partie de visiteur (${net.guestBack}) vous attend. Créez un compte pour la garder sur tous vos appareils.`;
		}
		gp.onclick = e => {
			e.preventDefault();
			api('guest').then(r => refreshAccount().then(() => { location.href = r.resumed ? 'play' : 'choisir'; }), err => sitePopup(`<p>${err.message}</p>`));
		};
	}
	// Retour d'Eternaltwin, premier passage, alors qu'il reste d'anciens comptes Kube (pseudo + mot de passe, d'avant Eternaltwin) :
	// le serveur n'a pas encore créé de joueur. Nouveau joueur, ou ancien compte à relier (son mot de passe une dernière fois) ?
	const etwinChoice = c => sitePopup(`<p><b>Bienvenue ${esc(c.name)} !</b></p>
		<p>Aviez-vous créé un compte sur ce Kube entre le 1er et le 15 décembre 2026, avec un pseudo et un mot de passe, quand il n'était
		pas encore relié à Eternaltwin ? Il ne s'agit pas de votre compte Motion Twin.</p>`,
	[['Je suis nouveau', () => {
		api('etwin_new').then(r => refreshAccount().then(() => { location.href = r.go; }), e => sitePopup(`<p>${esc(e.message)}</p>`));
	}], ['J\'avais déjà un compte', () => { oldAccount(c); }]]);
	const oldAccount = c => {
		const ov = sitePopup(`<p><b>Relier votre ancien compte Kube</b></p>
			<div class="formrow"><label for="pseudo">Pseudo :</label><input type="text" id="pseudo" maxlength="20" autocomplete="username"></div>
			<div class="formrow"><label for="pass">Mot de passe :</label><input type="password" id="pass" maxlength="100" autocomplete="current-password"></div>
			<p class="err" style="color:#a00c0c;font-weight:bold;margin:0;padding-bottom:10px"></p>
			<p style="font-size:9pt">Mot de passe oublié : ne créez pas de nouveau joueur, demandez à un administrateur de relier votre compte.</p>`,
		[['Retour', () => { etwinChoice(c); }], ['Relier mon compte', ov => {
			const err = ov.querySelector('.err');
			err.textContent = '';
			api('etwin_claim', { pseudo: ov.querySelector('#pseudo').value.trim(), pass: ov.querySelector('#pass').value })
				.then(r => refreshAccount().then(() => { location.href = r.go; }), e => { err.textContent = e.message; });
			return false;
		}]]);
		ov.querySelector('#pass').onkeydown = e => { if (e.key === 'Enter') [...ov.querySelectorAll('a.button')].pop().click(); };
		setTimeout(() => ov.querySelector('#pseudo').focus(), 50);
	};
	if (net.online && net.etwin && net.etwinChoice) etwinChoice(net.etwinChoice);
	// ancienne adresse donnée aux anciens comptes (./#ancien-compte) : la connexion Eternaltwin, qui propose ensuite de les relier
	else if (location.hash === '#ancien-compte') { if (net.online && net.etwin) subscribe(); else account('login'); }
	else if (location.hash === '#inscription' || location.hash === '#connexion') subscribe();
	addEventListener('hashchange', () => { if (location.hash === '#connexion' || location.hash === '#inscription') subscribe(); });
}
