// Page du jeu (jouer.html) : ouverture de la partie, options sous le jeu.
import { siteChrome, loadAtlas, fileProtocolWarning, requireRegistered, net, api, applyAccount, siteReady, prefetch, announceHtml } from '../site.js';
import { loadState, today, loadWallet, saveWallet } from '../save.js';
import { Game, TUTO } from '../game.js';
import { GLASSES, TUNE0 } from '../renderer.js';
import { parisTime } from '../soleil.js';
import { isTouch, touchLayout } from '../touch.js';
import { setupMuseum } from './musee.js';
import { FLASH_LOAD } from '../flashload.js';
import { MUSEUM, museumPrefs, rebaseLight, loadLight, controlPrefs, setControl, BAR_KEY, barItems } from '../reglages.js';

// téléphone ou tablette : le jeu occupe tout l'écran, avec des commandes tactiles
const touch = isTouch();
document.body.classList.toggle('touchplay', touch);
document.documentElement.classList.toggle('touchpage', touch);
// play?origine : visite du Monde d'origine (archive du monde officiel), en musée
const museum = new URLSearchParams(location.search).has('origine');
// lancés tout de suite, pendant que site.js vérifie le compte : textures du jeu, affichage par défaut (onglet Réglages de l'admin)
const atlasReq = loadAtlas();
atlasReq.catch(() => { });   // l'erreur éventuelle est traitée plus bas, à l'ouverture du jeu
prefetch('defaults');
// images des boutons de l'inventaire dans tous leurs états (actif, inactif, survol) : sans cela, celles de l'état choisi à la fin
// du chargement (flèches actives quand l'inventaire dépasse une page...) n'arrivaient qu'à ce moment, après le reste
for (const f of ['btgauche', 'btgauche_actif', 'btgauche_inactif', 'btdroit', 'btdroit_actif', 'btdroit_inactif',
	'btmain', 'btmain_actif', 'btphoto', 'btphoto_actif']) new Image().src = `img/game/${f}.png`;
await siteReady;
if (requireRegistered()) {
	const s = loadState();
	// chaque jour (et à la première partie), la machine de télétransportation demande une zone de départ
	// après un Dématérialisateur (dtcFrom), il faut d'abord choisir une nouvelle zone de départ ; une fois choisie (spawn), on y va :
	// le serveur n'efface la zone quittée qu'à la première position en jeu
	if (!museum && (s.px === null && !s.spawn || s.day !== today() || (s.dtcFrom && !s.spawn))) location.replace('choisir');
	else {
		// la page s'affiche directement dans son état final : options admin et options en ligne masquées par port.css selon ces
		// classes ; message du tutoriel déjà en place (il ne pousse plus le jeu vers le bas en apparaissant)
		// en ligne, les options de triche sont réservées aux administrateurs ; serveur local de test (net.me.dev) : aussi pour un joueur
		// normal, pour essayer l'anti-triche (le serveur, lui, le traite comme un joueur)
		const isAdmin = !net.online || !!(net.me && (net.me.admin || net.me.dev));
		document.body.classList.toggle('admin', isAdmin);
		document.body.classList.toggle('online', net.logged);
		if (!museum && !touch && (s.tuto ?? 0) < TUTO.length) {
			const tuto = document.getElementById('tuto');
			tuto.innerHTML = TUTO[s.tuto ?? 0];
			tuto.style.display = 'block';
		}
		siteChrome({ active: 'play' });
		const root = document.getElementById('game');
		const layout = touch ? touchLayout(root) : null;
		if (!fileProtocolWarning(document.getElementById('swf_kube'))) {
			try {
				// en ligne : nouvelle partie (l'éventuelle autre fenêtre de jeu s'arrête), puis la sauvegarde la plus récente
				// musée : seulement le relais temps réel (les autres visiteurs), dans un monde à part
				if (net.logged && museum) { try { net.rt = (await api('rt_museum')).rt; } catch (e) { } }
				if (net.logged && !museum) {
					const r = await api('play', { tz: new Date().getTimezoneOffset() });
					net.play = r.play;
					net.rt = r.rt;   // jeton du relais temps réel
					net.energyCap = r.energyCap;   // kubes par jour (réglage de l'admin + Gants de terrassier)
					applyAccount(r);   // « play » renvoie aussi le compte à jour (reprise de la dernière position ou non)
				}
				const { img, meta, hash } = await atlasReq;
				const game = new Game(root, img, meta, { museum, touch: layout, texHash: hash });
				// annonce de l'admin : rappelée en jeu une fois par session du navigateur
				if (net.announce && !museum && sessionStorage.getItem('kube.announceGame') !== String(net.announce.at)) {
					const a = net.announce;
					setTimeout(() => { const d = document.createElement('div');   // sans les signes de mise en forme
						d.innerHTML = announceHtml(a.text).replace(/<br>|<\/div>/g, ' $&');
						game.ui.notice('📢 ' + d.textContent.trim()); try { sessionStorage.setItem('kube.announceGame', String(a.at)); } catch (e) { } }, 4000);
				}
				// 3D coupée en pleine partie (iPhone / iPad, en revenant d'une autre appli...) : on enregistre et on recharge la page
				game.canvas.addEventListener('webglcontextlost', e => {
					e.preventDefault();
					try { game.save(); } catch (err) { }
					setTimeout(() => location.reload(), 300);
				});
				if (museum) setupMuseum(game);
				// mode diagnostic (adresse avec ?diag) : images par seconde et effets à couper, pour mesurer sur un téléphone
				if (new URLSearchParams(location.search).has('diag')) import('../diag.js').then(m => m.diag(game)).catch(() => { });
				// la console du navigateur n'a accès au jeu qu'en solo ou pour les administrateurs
				if (isAdmin) window.kube = game;
				// affichage par défaut choisi dans l'admin (onglet Réglages) : pour les options que le joueur n'a jamais changées
				let D = { hd: false, players: true, names: true, mouse: false, fov: 0, viewdist: 96, zoom: '1' };
				if (net.online) { try { const d = await api('defaults'); D = { ...D, ...d.display }; game.hideSelf = !!d.hideSelf; } catch (e) { } }
				const pref = (k, def) => { const v = localStorage.getItem(k); return v === null ? def : v; };
				const loading = document.getElementById('loading');
				// l'écran de chargement reste jusqu'à quelques images après « prêt » : les toutes premières (compilation des shaders,
				// carte d'ombre, redimensionnement du canevas au téléphone) ne doivent pas se voir
				let readyAt = 0;
				const wait = setInterval(() => {
					if (!game.ready) return;
					readyAt = readyAt || Date.now();
					// filet : après 3 s on l'enlève quand même (onglet en arrière-plan : le navigateur n'envoie plus d'images)
					if ((game.framesDrawn || 0) >= 6 || Date.now() - readyAt > 3000) { loading.classList.add('hidden'); clearInterval(wait); }
				}, 50);
				document.getElementById('fsbtn').onclick = e => { e.preventDefault(); game.toggleFullScreen(); };
				// plein écran : les options passent dans un panneau du jeu (bouton « Options » sous l'inventaire)
				{
					const blocks = [...document.querySelectorAll('.portopts:not(.museumopts)')];   // les options du musée ont leur propre panneau
					const home = blocks[0].parentNode, after = blocks[blocks.length - 1].nextSibling;
					const btn = document.createElement('a');
					btn.href = '#'; btn.className = 'fsoptsbtn'; btn.textContent = '⚙ Options';
					const box = document.createElement('div');
					box.className = 'fsopts';
					root.append(btn, box);
					// jetons du joueur, au-dessus du bouton Options (la barre du haut du site n'est plus visible) ; tenus à jour par saveWallet
					if (net.logged) {
						const tk = document.createElement('div');
						tk.className = 'fstokens'; tk.title = 'Vos jetons Muxxu';
						tk.innerHTML = `<img src="img/muxxu/token.png" alt=""> <b>${loadWallet().tokens}</b> jetons`;
						root.append(tk);
					}
					btn.onclick = e => { e.preventDefault(); box.classList.toggle('open'); btn.blur(); };
					document.addEventListener('fullscreenchange', () => {
						const fs = document.fullscreenElement === root;
						for (const b of blocks) fs ? box.appendChild(b) : home.insertBefore(b, after);
						box.classList.remove('open');
					});
				}
				const inf = document.getElementById('opt-infinite');
				inf.checked = !!game.state.infinite;
				inf.onchange = () => { game.state.infinite = inf.checked; game.save(); };
				const air = document.getElementById('opt-air');
				air.checked = !!game.state.infiniteAir;
				air.onchange = () => { game.state.infiniteAir = air.checked; if (air.checked) game.swimDistance = 0; game.save(); };
				// admin invisible (vanish) : caché aux autres, il les voit toujours (choix gardé dans ce navigateur)
				const vanish = document.getElementById('opt-vanish');
				vanish.checked = game.vanish = isAdmin && localStorage.getItem('kube.vanish') === '1';
				vanish.onchange = () => { game.vanish = vanish.checked; localStorage.setItem('kube.vanish', vanish.checked ? '1' : '0'); vanish.blur(); };
				// rayons X (admin) : le sol des îles n'est plus dessiné (pas gardé : on le rallume à chaque fois)
				const xray = document.getElementById('opt-xray');
				xray.checked = false;
				xray.onchange = () => { game.renderer.setXray(xray.checked); xray.blur(); };
				// admin : se faire contrôler par l'anti-triche comme un joueur, pour l'essayer (gardé dans la session du serveur ; la partie
				// se recharge pour reprendre un jeton du temps réel sans « admin »)
				const acTest = document.getElementById('opt-actest');
				acTest.checked = !!(net.me && net.me.acTest);
				acTest.parentElement.style.display = net.online ? '' : 'none';
				acTest.onchange = async () => {
					try { await api('ac_test', { on: acTest.checked ? 1 : 0 }); } catch (e) { acTest.checked = !acTest.checked; return; }
					try { game.save(); } catch (e) { }
					location.reload();
				};
				// autres joueurs : affichés ou non (choix gardé dans ce navigateur) ; leurs pseudos aussi, sauf si on les a cachés (page Réglages)
				const optP = document.getElementById('opt-players');
				optP.checked = game.showPlayers = pref('kube.showPlayers', D.players ? '1' : '0') !== '0';
				optP.parentNode.title = 'Afficher les autres joueurs dans le monde' + (game.hideSelf ? ' (décoché : ils ne vous voient plus non plus)' : ' (décoché : ils vous voient toujours)');
				game.showNames = pref('kube.showNames', '1') !== '0';
				optP.onchange = () => {
					game.showPlayers = optP.checked; localStorage.setItem('kube.showPlayers', optP.checked ? '1' : '0'); optP.blur();
					game.ui.notice(!game.hideSelf ? (optP.checked ? 'Les autres joueurs sont de nouveau visibles.' : 'Les autres joueurs sont masqués sur votre écran : eux vous voient toujours.')
						: optP.checked ? 'Les autres joueurs sont de nouveau visibles, et ils vous voient.'
						: 'Les autres joueurs sont masqués : vous ne les voyez plus, et ils ne vous voient plus non plus.');
				};
				// mode construction : clic gauche prendre, clic droit poser, molette changer de kube (choix gardé dans ce navigateur)
				const optM = document.getElementById('opt-mouse');
				optM.checked = game.clickMode = pref('kube.clickMode', D.mouse ? '1' : '0') === '1';
				optM.onchange = () => {
					game.clickMode = optM.checked; localStorage.setItem('kube.clickMode', optM.checked ? '1' : '0'); optM.blur();
					game.ui.notice(optM.checked ? 'Contrôles modernes : clic gauche pour prendre, clic droit pour poser, molette pour changer de kube.'
						: "Retour au clic d'origine : un clic prend avec la main, ou pose le kube choisi.");
				};
				// mode HD : pleine résolution et images par seconde de l'écran ; décoché : l'image de 2010 (400 × 300, 40 images par seconde)
				const hd = document.getElementById('opt-hd');
				const setHD = on => { game.renderer.hd = on; game.fps40 = !on; };
				hd.checked = pref('kube.hd', D.hd ? '1' : '0') === '1';
				setHD(hd.checked);
				hd.onchange = () => {
					setHD(hd.checked); localStorage.setItem('kube.hd', hd.checked ? '1' : '0'); hd.blur();
					game.ui.notice(hd.checked ? 'Mode HD activé : pleine résolution, aussi fluide que votre écran le permet.' : "Mode HD désactivé : l'image de 2010 (400 × 300, 40 images par seconde).");
				};
				// sans plafond (option admin) : le joueur peut voler au-dessus du haut du monde
				const ceil = document.getElementById('opt-ceiling');
				ceil.checked = !!game.state.noCeiling;
				ceil.onchange = () => { game.state.noCeiling = ceil.checked; if (museum) localStorage.setItem(MUSEUM.noCeiling, ceil.checked ? '1' : '0'); game.save(); ceil.blur(); };
				// distance de vue (option admin), normale par défaut
				const view = document.getElementById('opt-view');
				// au musée, chacun la règle (et la retrouve à la visite suivante) ; dans la partie, seulement les admins
				view.value = ((isAdmin || museum) && localStorage.getItem('kube.viewdist')) || String(D.viewdist);
				if (view.selectedIndex < 0) view.value = '96';
				game.setViewDist(+view.value);
				view.onchange = () => { if (!isAdmin && !museum) return; localStorage.setItem('kube.viewdist', view.value); game.setViewDist(+view.value); view.blur(); };
				// vol (mode créatif)
				const fly = document.getElementById('opt-fly');
				fly.checked = !!game.state.fly;
				fly.onchange = () => { game.state.fly = fly.checked; if (!fly.checked) game.flying = false; if (museum) localStorage.setItem(MUSEUM.fly, fly.checked ? '1' : '0'); game.save(); fly.blur(); };
				// zoom du jeu dans la page (jamais plus large que la fenêtre)
				const zoom = document.getElementById('opt-zoom');
				zoom.value = (isAdmin && localStorage.getItem('kube.zoom')) || String(D.zoom);
				if (zoom.selectedIndex < 0) zoom.value = '1';
				const applyZoom = () => {
					if (touch) return;   // le jeu occupe déjà tout l'écran
					const max = Math.max(1, (document.documentElement.clientWidth - 24) / 812);
					const z = Math.min(max, zoom.value === 'fit' ? max : +zoom.value);
					root.style.setProperty('--gz', z);
					root.classList.toggle('zoomed', z > 1);
					game.renderer.invalidateSize();   // la taille affichée du canvas vient de changer
				};
				zoom.onchange = () => { localStorage.setItem('kube.zoom', zoom.value); applyZoom(); zoom.blur(); };
				window.addEventListener('resize', applyZoom);
				applyZoom();
				// champ de vision : l'original par défaut
				const fov = document.getElementById('opt-fov');
				fov.value = String(game.renderer.vfov = +pref('kube.fov', String(D.fov)));
				if (fov.selectedIndex < 0) fov.value = String(game.renderer.vfov = 0);
				fov.onchange = () => { game.renderer.vfov = +fov.value; localStorage.setItem('kube.fov', fov.value); fov.blur(); };
				// raccourcis choisis sur la page Réglages : lesquels, dans quel ordre
				const bar = document.getElementById('bar');
				const barEls = [...bar.querySelectorAll(':scope > [data-bar]')];
				const layoutBar = () => {
					const on = barItems();
					for (const el of barEls) el.classList.toggle('baroff', !on.includes(el.dataset.bar));
					for (const k of on) { const el = barEls.find(x => x.dataset.bar === k); if (el) bar.append(el); }
				};
				layoutBar();
				const optN = document.getElementById('opt-names');
				optN.checked = game.showNames;
				optN.onchange = () => { game.showNames = optN.checked; localStorage.setItem('kube.showNames', optN.checked ? '1' : '0'); optN.blur(); };
				const optF = document.getElementById('opt-fps');
				optF.checked = !!game.showFPS;
				optF.onchange = () => { game.showFPS = optF.checked; localStorage.setItem('kube.showFPS', optF.checked ? '1' : '0'); optF.blur(); };
				addEventListener('keyup', () => { optF.checked = !!game.showFPS; });   // aussi avec une touche (game.js)
				const optC = document.getElementById('opt-photook');
				optC.checked = localStorage.getItem('kube.photoConfirm') === '1';
				optC.onchange = () => { localStorage.setItem('kube.photoConfirm', optC.checked ? '1' : '0'); optC.blur(); };
				const optL = document.getElementById('opt-flashload');
				const setLoads = () => { optL.checked = localStorage.getItem(FLASH_LOAD) === '1'; game.setFlashLoad(optL.checked); };
				setLoads();
				optL.onchange = () => {
					localStorage.setItem(FLASH_LOAD, optL.checked ? '1' : '0'); setLoads(); optL.blur();
					game.ui.notice(optL.checked ? 'Chargements à l\'ancienne : le jeu s\'arrête de temps en temps pour « charger le monde », comme en 2010.' : 'Plus de chargements en pleine partie.');
				};
				const sens = document.getElementById('opt-sens'), sensV = document.getElementById('opt-sens-val');
				const optI = document.getElementById('opt-invert'), runmax = document.getElementById('opt-runmax');
				const showControls = () => {
					const c = game.controls = controlPrefs();
					sens.value = c.sens; sensV.textContent = Math.round(c.sens * 100) + ' %';
					optI.checked = !!c.invertY;
					runmax.value = String(c.runMax); if (runmax.selectedIndex < 0) runmax.value = '0';
				};
				showControls();
				sens.oninput = () => { sensV.textContent = Math.round(sens.value * 100) + ' %'; };
				sens.onchange = () => { setControl('sens', sens.value); showControls(); sens.blur(); };
				optI.onchange = () => { setControl('invertY', optI.checked ? 1 : 0); showControls(); optI.blur(); };
				runmax.onchange = () => { setControl('runMax', runmax.value); showControls(); runmax.blur(); };
				{
					const shoes = +(game.state.items || {}).baskets || 0, top = [0, 1.8, 3, 4][Math.min(3, shoes)];
					runmax.disabled = !shoes;
					if (!shoes) runmax.parentElement.title = 'Avec des Baskets, à acheter à la Boutique';
					for (const o of runmax.options) o.disabled = +o.value > top;
				}
				// changées sur la page Réglages (autre onglet) : appliquées tout de suite, cases et listes ci-dessus remises à jour
				addEventListener('storage', e => {
					if (e.key === BAR_KEY) layoutBar();
					else if (e.key === 'kube.showFPS') optF.checked = e.newValue === '1';
					else if (e.key === 'kube.photoConfirm') optC.checked = e.newValue === '1';
					else if (e.key === FLASH_LOAD) setLoads();
					else if (e.key === 'kube.lookSens' || e.key === 'kube.invertY' || e.key === 'kube.runMax') showControls();
					else if (e.key === 'kube.hd') { hd.checked = pref('kube.hd', D.hd ? '1' : '0') === '1'; setHD(hd.checked); }
					else if (e.key === 'kube.clickMode') optM.checked = game.clickMode = pref('kube.clickMode', D.mouse ? '1' : '0') === '1';
					else if (e.key === 'kube.showPlayers') optP.checked = game.showPlayers = pref('kube.showPlayers', D.players ? '1' : '0') !== '0';
					else if (e.key === 'kube.showNames') optN.checked = game.showNames = pref('kube.showNames', '1') !== '0';
					else if (e.key === 'kube.viewdist' && (isAdmin || museum)) { view.value = e.newValue || String(D.viewdist); if (view.selectedIndex < 0) view.value = '96'; game.setViewDist(+view.value); }
					else if (museum && e.key === MUSEUM.fly) { fly.checked = game.state.fly = e.newValue === '1'; if (!fly.checked) game.flying = false; }
					else if (museum && e.key === MUSEUM.noCeiling) ceil.checked = game.state.noCeiling = e.newValue === '1';
					else if (e.key === 'kube.fov') { fov.value = String(game.renderer.vfov = +pref('kube.fov', String(D.fov))); if (fov.selectedIndex < 0) fov.value = String(game.renderer.vfov = 0); }
				});
				// Lumière : un jeu de curseurs par mode (rendu d'origine, et les modes de la Montre Kwatch), gardés par le navigateur. Le
				// panneau suit le mode choisi avec la touche L.
				{
					const btn = document.getElementById('lightbtn'), panel = document.getElementById('lightpanel');
					let tunes = {};
					rebaseLight();
					try { tunes = JSON.parse(localStorage.getItem('kube.light')) || {}; } catch (e) { }
					game.renderer.tunes = tunes;
					const inputsAll = [...panel.querySelectorAll('input[data-k]')];
					// seulement les réglages du panneau, dans les limites de ses curseurs (un ancien réglage ou une valeur écrite à la main
					// dans le navigateur ne passe pas)
					for (const k of [0, 1, 2, 3, 4]) tunes[k] = Object.fromEntries(Object.keys(TUNE0).map(key => {
						const i = inputsAll.find(x => x.dataset.k === key), v = +(tunes[k] || {})[key];
						return [key, Number.isFinite(v) && i ? Math.min(+i.max, Math.max(+i.min, v)) : TUNE0[key]];
					}));
					const store = () => { try { localStorage.setItem('kube.light', JSON.stringify(tunes)); } catch (e) { } };
					// réglages d'avant « Par défaut », par mode : le lien « Mes anciens réglages » les remet
					let prev = {};
					try { prev = JSON.parse(localStorage.getItem('kube.light.prev')) || {}; } catch (e) { }
					const storePrev = () => { try { localStorage.setItem('kube.light.prev', JSON.stringify(prev)); } catch (e) { } };
					const same = (a, b) => Object.keys(TUNE0).every(key => +a?.[key] === +b?.[key]);
					const undo = panel.querySelector('#light-undo');
					const showUndo = () => { const fx = game.renderer.fx; undo.hidden = !prev[fx] || same(prev[fx], tunes[fx]); };
					const inputs = [...panel.querySelectorAll('input[data-k]')];
					const pct = v => Math.round(v * 100) + ' %';
					let shown = -1;
					const refresh = () => {
						const fx = game.renderer.fx;
						if (fx === shown) return;
						shown = fx;
						panel.querySelector('#light-mode').textContent = fx ? `Mode ${GLASSES[fx]} :` : 'Rendu d’origine :';
						// rendu d'origine : ni soleil ni ombres calculés, mais le ciel et le brouillard ; Montre : son propre ciel
						for (const i of inputs) {
							i.closest('label').hidden = fx ? i.dataset.k === 'sky' : i.dataset.k === 'sun' || i.dataset.k === 'amb';
							i.value = tunes[fx][i.dataset.k]; i.nextElementSibling.textContent = pct(i.value);
						}
						showUndo();
					};
					for (const i of inputs) {
						i.oninput = () => { tunes[game.renderer.fx][i.dataset.k] = +i.value; i.nextElementSibling.textContent = pct(i.value); };
						i.onchange = () => { store(); showUndo(); i.blur(); };
					}
					panel.querySelector('#light-reset').onclick = e => {
						e.preventDefault();
						const fx = game.renderer.fx;
						if (!same(tunes[fx], TUNE0)) { prev[fx] = { ...tunes[fx] }; storePrev(); }   // gardés pour « Mes anciens réglages »
						tunes[fx] = { ...TUNE0 }; game.renderer.tunes = tunes; store(); shown = -1; refresh();
					};
					undo.onclick = e => {
						e.preventDefault();
						const fx = game.renderer.fx; if (!prev[fx]) return;
						tunes[fx] = Object.fromEntries(Object.keys(TUNE0).map(key => {
							const i = inputsAll.find(x => x.dataset.k === key), v = +prev[fx][key];
							return [key, Number.isFinite(v) && i ? Math.min(+i.max, Math.max(+i.min, v)) : TUNE0[key]];
						}));
						game.renderer.tunes = tunes; store(); shown = -1; refresh();
					};
					// lumière changée sur la page Réglages (autre onglet)
					addEventListener('storage', e => {
						if (e.key !== 'kube.light' && e.key !== 'kube.light.prev') return;
						Object.assign(tunes, loadLight());
						try { prev = JSON.parse(localStorage.getItem('kube.light.prev')) || {}; } catch (err) { }
						game.renderer.tunes = tunes; shown = -1; refresh();
					});
					btn.onclick = e => {
						e.preventDefault();
						panel.hidden = !panel.hidden;
						btn.textContent = panel.hidden ? 'Lumière ▾' : 'Lumière ▴';
						shown = -1; refresh();
					};
					refresh();
					btn.hidden = false;
					setInterval(() => { if (!panel.hidden) refresh(); }, 400);   // touche L
				}
				// vitesse de marche (1 = vitesse d'origine)
				const sp = document.getElementById('opt-speed'), spv = document.getElementById('opt-speed-val');
				const showSpeed = () => { spv.textContent = '×' + String(+sp.value).replace('.', ','); };
				if ((game.state.walkSpeed || 1) < 1) game.state.walkSpeed = 1;   // ×1 minimum
				sp.value = game.state.walkSpeed || 1; showSpeed();
				sp.oninput = () => { game.state.walkSpeed = +sp.value; showSpeed(); };
				sp.onchange = () => { if (museum) localStorage.setItem(MUSEUM.speed, sp.value); game.save(); sp.blur(); };
				// musée : vitesse changée sur la page Réglages (autre onglet)
				if (museum) addEventListener('storage', e => { if (e.key === MUSEUM.speed) { sp.value = game.state.walkSpeed = museumPrefs().speed; showSpeed(); } });
				// heure accélérée (admin, essai de la Montre en mode Temps réel) : l'heure de Paris montrée défile plus vite
				{
					const rs = document.getElementById('opt-rtspeed'), rsv = document.getElementById('opt-rtspeed-val');
					rs.onchange = () => { game.renderer.setRtSpeed(+rs.value); rs.blur(); };
					const show = () => {
						const tm = parisTime(game.renderer.rtNow()), on = game.renderer.fx === 4;
						rsv.textContent = tm ? `Paris : ${tm}${on ? '' : ' (choisissez le mode Temps réel avec L)'}` : '';
					};
					show();
					setInterval(() => { if (isAdmin && !document.hidden) show(); }, 250);
				}
				// jetons Muxxu offerts
				// téléportation vers une zone (admin)
				const tx = document.getElementById('tp-x'), ty = document.getElementById('tp-y');
				// zone actuelle par défaut, une fois le joueur posé dans le monde
				const fillZone = () => { const z = game.zoneOf(game.px, game.py); tx.value = z.zx; ty.value = z.zy; };
				const waitTp = setInterval(() => { if (game.ready) { clearInterval(waitTp); fillZone(); } }, 100);
				document.getElementById('tp-go').onclick = e => {
					e.preventDefault();
					if (!isAdmin) return;
					const zx = Math.trunc(+tx.value), zy = Math.trunc(+ty.value);
					if (Number.isFinite(zx) && Number.isFinite(zy)) game.teleportToZone(zx, zy);
				};
				// téléportation vers un joueur (admin) : les joueurs en ligne sont des étiquettes, un clic et on est à côté d'eux ;
				// pour les autres, on tape le début du pseudo et les étiquettes des joueurs trouvés apparaissent (8 au plus), Entrée
				// prend le premier. Liste relue toutes les 30 s et quand on clique dans le champ (2026-12-12 : avant, une longue liste
				// déroulante à parcourir).
				const tpIn = document.getElementById('tp-player'), tpOn = document.getElementById('tp-online'), tpFound = document.getElementById('tp-found'), tpCount = document.getElementById('tp-count');
				let tpList = [];
				const tpChip = p => `<a href="#" class="tpchip ${p.online ? 'on' : 'off'}" data-id="${p.id}" title="Aller à côté de ${p.pseudo.replace(/[<>&"]/g, '')}">${p.online ? '🟢' : '🔴'} ${p.pseudo.replace(/[<>&"]/g, '')} <small>[${Math.floor(p.x / 32)}][${Math.floor(p.y / 32)}]</small></a>`;
				const tpMatch = () => {
					const q = tpIn.value.trim().toLowerCase();
					if (!q) return [];
					const starts = tpList.filter(p => p.pseudo.toLowerCase().startsWith(q));
					return starts.concat(tpList.filter(p => !starts.includes(p) && p.pseudo.toLowerCase().includes(q)));
				};
				const tpDraw = () => {
					const on = tpList.filter(p => p.online);
					tpOn.innerHTML = on.length ? on.map(tpChip).join('') : '<i>aucun</i>';
					tpCount.textContent = on.length;   // (les autres joueurs : vous n'êtes pas dans la liste)
					const l = tpMatch();
					tpFound.innerHTML = !tpIn.value.trim() ? '' : l.length ? l.slice(0, 8).map(tpChip).join('') + (l.length > 8 ? ` <i>+${l.length - 8}</i>` : '') : '<i>aucun joueur</i>';
				};
				const loadPlayers = () => api('admin_positions').then(r => {
					const myId = loadWallet().id;
					tpList = r.players.filter(p => p.id !== myId).sort((a, b) => (b.online - a.online) || a.pseudo.localeCompare(b.pseudo, 'fr'));
					tpDraw();
				}).catch(() => { });
				const tpGo = async id => {
					if (!isAdmin) return;
					await loadPlayers();   // position la plus récente
					const p = tpList.find(q => q.id === id);
					if (!p) { game.ui.warning('Ce joueur n\'est plus dans la liste.'); return; }
					// juste à côté de lui (un kube et demi plus loin en x)
					game.teleportTo(p.x + 1.5, p.y, p.z, p.pseudo);
					tpIn.value = '';
					tpIn.blur();
					tpDraw();
				};
				for (const box of [tpOn, tpFound]) box.addEventListener('click', e => {
					const a = e.target.closest('a.tpchip');
					if (!a) return;
					e.preventDefault();
					tpGo(+a.dataset.id);
				});
				tpIn.addEventListener('input', tpDraw);
				tpIn.addEventListener('keydown', e => {
					if (e.key !== 'Enter') return;
					e.preventDefault();
					const l = tpMatch();
					if (l.length) tpGo(l[0].id);
				});
				if (isAdmin && net.logged) { loadPlayers(); tpIn.addEventListener('focus', loadPlayers); setInterval(() => { if (!document.hidden) loadPlayers(); }, 30000); }
				// kubes offerts (admin) : n'importe quel kube du jeu, ajouté à l'inventaire
				const kubeSel = document.getElementById('opt-kube');
				kubeSel.innerHTML = game.blocks.map((b, id) => b && id ? [id, b.label] : null).filter(Boolean)
					.sort((a, b) => a[1].localeCompare(b[1], 'fr')).map(([id, l]) => `<option value="${id}">${l}</option>`).join('');
				document.getElementById('opt-kube-give').onclick = e => {
					e.preventDefault();
					if (!isAdmin) return;
					const id = +kubeSel.value, n = Math.max(1, Math.min(999, Math.floor(+document.getElementById('opt-kube-n').value) || 0));
					game.state.inv[id] = (game.state.inv[id] || 0) + n;
					if (!game.state.found.includes(id)) game.state.found.push(id);
					game.ui.redraw();
					game.save();
					game.ui.notice(`Vous recevez ${n} kube${n > 1 ? 's' : ''} ${game.blocks[id].label} !`);
				};
				// kubes retirés de l'inventaire (admin) : le nombre choisi, ou tous ceux qu'il a s'il en a moins
				document.getElementById('opt-kube-take').onclick = e => {
					e.preventDefault();
					if (!isAdmin) return;
					const id = +kubeSel.value, n = Math.max(1, Math.min(999, Math.floor(+document.getElementById('opt-kube-n').value) || 0));
					const had = game.state.inv[id] || 0, k = Math.min(had, n);
					if (!k) { game.ui.warning(`Vous n'avez aucun kube ${game.blocks[id].label}.`); return; }
					if (had - k) game.state.inv[id] = had - k; else delete game.state.inv[id];
					game.ui.redraw();
					game.save();
					game.ui.notice(`${k} kube${k > 1 ? 's' : ''} ${game.blocks[id].label} retiré${k > 1 ? 's' : ''} de votre inventaire.`);
				};
				document.getElementById('opt-give').onclick = e => {
					e.preventDefault();
					const n = Math.floor(+document.getElementById('opt-tokens').value);
					if (!(n > 0) || !isAdmin) return;
					const w = loadWallet();
					const shown = tokens => {
						const t = document.querySelector('.mxlogged li.token a');
						if (t) t.firstChild.textContent = tokens + ' ';
						game.ui.notice(`Vous recevez ${n} jeton${n > 1 ? 's' : ''} ! Vous en avez maintenant ${tokens}.`);
					};
					if (net.logged) {
						api('admin_act', { id: w.id, do: 'tokens', n }).then(() => api('me'))
							.then(r => { w.tokens = r.player.tokens; w.history = r.history; saveWallet(w); shown(w.tokens); })
							.catch(err => game.ui.warning(err.message));
						return;
					}
					w.tokens += n;
					w.history.unshift({ date: Date.now(), n, label: 'Jetons offerts (option du portage)' });
					saveWallet(w);
					shown(w.tokens);
				};
				// inventaire, panneau et options sont prêts : on les montre (port.css les gardait invisibles, à leur place)
				document.body.classList.add('playready');
			} catch (e) {
				document.body.classList.add('playready');
				console.error(e);
				if (e.glLost) {
					// 3D coupée par le navigateur au lancement : un rechargement suffit le plus souvent (une fois par minute au plus)
					const last = +sessionStorage.getItem('kube.glRetry') || 0;
					if (Date.now() - last > 60000) { sessionStorage.setItem('kube.glRetry', String(Date.now())); location.reload(); }
					else document.getElementById('swf_kube').innerHTML = `<p>Le navigateur a coupé la 3D, souvent faute de mémoire.<br>Fermez quelques onglets, puis <a href="" onclick="location.reload();return false">rechargez la page</a>.</p>`;
				} else document.getElementById('swf_kube').innerHTML = `<p>Impossible de lancer Kube : ${e.message}<br>Il faut un navigateur récent avec WebGL 2.</p>`;
			}
		}
	}
}
