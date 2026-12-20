// Page « Réglages » (bouton de Ma page) : contrôles, affichage, Montre Kwatch et sa lumière, chat, musée. Tout est gardé dans ce
// navigateur, sous les mêmes clés que les options sous le jeu (pages/jouer.js) ; le jeu ouvert dans un autre onglet les reprend
// tout de suite (événement « storage »).
import { siteChrome, siteReady, net, api } from '../site.js';
import { CONTROLS, controlPrefs, setControl, MUSEUM, museumPrefs, TUNE0, loadLight, rebaseLight } from '../reglages.js';
import { loadState, loadWallet } from '../save.js';
await siteReady;
siteChrome({ active: 'mapage' });   // ouverte depuis Ma page (bouton Réglages)
// affichage par défaut choisi dans l'admin, pour les options que le joueur n'a jamais changées (comme pages/jouer.js)
let D = { hd: false, players: true, mouse: false, fov: 0, viewdist: 96 };
if (net.online) { try { D = { ...D, ...(await api('defaults')).display }; } catch (e) { } }
const $ = id => document.getElementById(id);
const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };
const saved = () => { $('set-saved').textContent = 'Enregistré.'; clearTimeout(saved.t); saved.t = setTimeout(() => { $('set-saved').textContent = ''; }, 1500); };
const pct = v => Math.round(v * 100) + ' %';
// en solo : les réglages des autres joueurs et du chat se voient, grisés (ils ne servent qu'en ligne)
if (!net.online) {
	document.querySelectorAll('label.sonline').forEach(e => {
		e.classList.add('soff');
		e.querySelector('input').disabled = true;
		e.insertAdjacentHTML('beforeend', ' <small>— en ligne seulement</small>');
	});
	document.querySelectorAll('h2.sonline').forEach(h => { h.insertAdjacentHTML('beforeend', ' <small>(en ligne seulement)</small>'); });
}
// Montre Kwatch : à acheter à la Boutique (en solo et pour les admins, elle est toujours là, comme dans le jeu : game.hasWatch)
{
	let watch = !net.online || !!loadWallet().admin;
	try { watch = watch || !!(loadState().items || {}).kwatch; } catch (e) { }
	if (!watch) {
		document.querySelectorAll('ul.skwatch label').forEach(l => l.classList.add('soff'));
		document.querySelectorAll('ul.skwatch input, ul.skwatch select').forEach(i => { i.disabled = true; });
		document.querySelector('.slinks').hidden = true;
		document.querySelector('h2.skwatch').insertAdjacentHTML('beforeend', ' <small>(à acheter à la <a href="boutique">Boutique</a>)</small>');
	}
}
const x = v => '×' + String(v).replace('.', ',');

function show() {
	const c = controlPrefs();
	$('set-sens').value = c.sens; $('val-sens').textContent = pct(c.sens);
	$('set-keyturn').value = c.keyTurn; $('val-keyturn').textContent = pct(c.keyTurn);
	$('set-invert').checked = !!c.invertY;
	$('set-mouse').checked = (get('kube.clickMode') ?? (D.mouse ? '1' : '0')) === '1';
	$('set-hd').checked = (get('kube.hd') ?? (D.hd ? '1' : '0')) === '1';
	$('set-players').checked = (get('kube.showPlayers') ?? (D.players ? '1' : '0')) !== '0';
	$('set-names').checked = get('kube.showNames') !== '0';
	$('set-chatsound').checked = get('kube.chatSound') === '1';   // coupé par défaut (chat.js)
	$('set-chatnotif').checked = get('kube.chatNotif') !== '0';
	$('set-fov').value = get('kube.fov') ?? String(D.fov);
	if ($('set-fov').selectedIndex < 0) $('set-fov').value = '0';
	let gl = get('kube.glasses');
	if (gl === null) try { gl = String(loadState().glasses || 0); } catch (e) { gl = '0'; }
	$('set-glasses').value = gl; if ($('set-glasses').selectedIndex < 0) $('set-glasses').value = '0';
	$('set-fps').checked = get('kube.showFPS') === '1';
	const m = museumPrefs();
	$('set-view').value = get('kube.viewdist') ?? String(D.viewdist);
	if ($('set-view').selectedIndex < 0) $('set-view').value = '96';
	$('set-mspeed').value = m.speed; $('val-mspeed').textContent = x(m.speed);
	$('set-mfly').checked = m.fly; $('set-mceil').checked = m.noCeiling;
}
for (const [id, k, lbl] of [['set-sens', 'sens', 'val-sens'], ['set-keyturn', 'keyTurn', 'val-keyturn']]) {
	$(id).oninput = () => { $(lbl).textContent = pct(+$(id).value); };
	$(id).onchange = () => { setControl(k, $(id).value); saved(); };
}
$('set-invert').onchange = () => { setControl('invertY', $('set-invert').checked ? 1 : 0); saved(); };
const CHECKS = [['set-mouse', 'kube.clickMode'], ['set-hd', 'kube.hd'], ['set-players', 'kube.showPlayers'], ['set-names', 'kube.showNames'],
	['set-chatsound', 'kube.chatSound'], ['set-chatnotif', 'kube.chatNotif'], ['set-fps', 'kube.showFPS'], ['set-mfly', MUSEUM.fly], ['set-mceil', MUSEUM.noCeiling]];
const SELECTS = [['set-fov', 'kube.fov'], ['set-glasses', 'kube.glasses'], ['set-view', 'kube.viewdist']];
for (const [id, k] of CHECKS)
	$(id).onchange = () => { set(k, $(id).checked ? '1' : '0'); saved(); };
for (const [id, k] of SELECTS) $(id).onchange = () => { set(k, $(id).value); saved(); };
$('set-mspeed').oninput = () => { $('val-mspeed').textContent = x(+$('set-mspeed').value); };
$('set-mspeed').onchange = () => { set(MUSEUM.speed, $('set-mspeed').value); saved(); };
$('set-reset').onclick = e => {
	e.preventDefault();
	// (pas l'heure de la Montre : c'est un choix de jeu, pas un réglage)
	for (const k of [...Object.values(CONTROLS).map(c => c.key), ...CHECKS.map(c => c[1]), 'kube.fov', 'kube.viewdist', MUSEUM.speed])
		try { localStorage.removeItem(k); } catch (err) { }
	show(); saved();
};
// Lumière de la Montre : un jeu de curseurs par heure (Jour, Crépuscule, Nuit, Temps réel), comme le panneau « Lumière » sous le
// jeu (pages/jouer.js), mêmes clés : kube.light, et kube.light.prev pour « Mes anciens réglages » (gardés par « par défaut »)
rebaseLight();   // anciens réglages convertis à la lumière de base actuelle (une seule fois par navigateur), avant de les lire
const lInputs = [...document.querySelectorAll('input[data-l]')];
const lmode = () => +$('set-lmode').value;
const readPrev = () => { try { return JSON.parse(localStorage.getItem('kube.light.prev')) || {}; } catch (e) { return {}; } };
const sameL = (a, b) => Object.keys(TUNE0).every(k => +a?.[k] === +b?.[k]);
function showLight() {
	const t = loadLight()[lmode()];
	for (const i of lInputs) { i.value = t[i.dataset.l]; i.nextElementSibling.textContent = pct(+i.value); }
	const p = readPrev()[lmode()];
	$('set-lundo').hidden = !p || sameL(p, t);
}
$('set-lmode').onchange = showLight;
$('set-glasses').addEventListener('change', () => { const g = +$('set-glasses').value; if (g >= 1) { $('set-lmode').value = String(g); showLight(); } });
for (const i of lInputs) {
	i.oninput = () => { i.nextElementSibling.textContent = pct(+i.value); };
	i.onchange = () => {
		const all = loadLight();
		all[lmode()][i.dataset.l] = +i.value;
		set('kube.light', JSON.stringify(all)); showLight(); saved();
	};
}
$('set-lreset').onclick = e => {
	e.preventDefault();
	const all = loadLight(), fx = lmode();
	if (!sameL(all[fx], TUNE0)) { const p = readPrev(); p[fx] = { ...all[fx] }; set('kube.light.prev', JSON.stringify(p)); }
	all[fx] = { ...TUNE0 };
	set('kube.light', JSON.stringify(all)); showLight(); saved();
};
$('set-lundo').onclick = e => {
	e.preventDefault();
	const p = readPrev()[lmode()]; if (!p) return;
	const all = loadLight(); all[lmode()] = { ...TUNE0, ...p };
	set('kube.light', JSON.stringify(all));   // remis dans les limites des curseurs à la lecture (loadLight)
	showLight(); saved();
};
// changés dans un autre onglet (sous le jeu) : la page suit
addEventListener('storage', () => { show(); showLight(); });
show();
// l'heure dont on règle la lumière : d'abord celle choisie pour la Montre
{ const g = +$('set-glasses').value; if (g >= 1) $('set-lmode').value = String(g); }
showLight();
