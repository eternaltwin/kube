// Page « Réglages » (bouton de Ma page) : contrôles, affichage, Montre Kwatch et sa lumière, chat, musée. Tout est gardé dans ce
// navigateur, sous les mêmes clés que les options sous le jeu (pages/jouer.js) ; le jeu ouvert dans un autre onglet les reprend
// tout de suite (événement « storage »).
import { siteChrome, siteReady, net, api, groupsHref, prefetch } from '../site.js';
import { CONTROLS, controlPrefs, setControl, MUSEUM, museumPrefs, TUNE0, loadLight, rebaseLight, KEY_ACTIONS, KEYS_KEY, keyBindings, keyName, keyLayout, learnKey, BAR_KEY, BAR_ITEMS, BAR_DEF, barItems } from '../reglages.js';
import { loadState, loadWallet } from '../save.js';
import { FLASH_LOAD } from '../flashload.js';
prefetch('defaults');
await siteReady;
// affichage par défaut choisi dans l'admin, pour les options que le joueur n'a jamais changées (comme pages/jouer.js)
let D = { hd: false, players: true, mouse: false, fov: 0, viewdist: 96 };
let hideSelf = false;
if (net.online) { try { const d = await api('defaults'); D = { ...D, ...d.display }; hideSelf = !!d.hideSelf; } catch (e) { } }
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
		$('set-glasses').disabled = true;
		$('watch-note').innerHTML = '— les autres heures avec la Montre Kwatch, à acheter à la <a href="boutique">Boutique</a>';
	}
}
const x = v => '×' + String(v).replace('.', ',');
// Baskets : vitesse maximale de celles du joueur (game.js : Konverse ×1,8, Kuma Turbo ×3, Kuma Éclair ×4)
{
	let shoes = 0;
	try { shoes = +(loadState().items || {}).baskets || 0; } catch (e) { }
	const top = [0, 1.8, 3, 4][Math.min(3, shoes)];
	if (!shoes) {
		$('set-runmax').disabled = true; $('set-runmax').closest('label').classList.add('soff');
		$('run-note').innerHTML = '— avec des Baskets, à acheter à la <a href="boutique">Boutique</a>';
	} else {
		$('run-note').textContent = `(vos Baskets : jusqu'à ${x(top)})`;
		[...$('set-runmax').options].forEach(o => { if (+o.value > top) o.disabled = true; });
	}
}

function show() {
	const c = controlPrefs();
	$('set-sens').value = c.sens; $('val-sens').textContent = pct(c.sens);
	$('set-keyturn').value = c.keyTurn; $('val-keyturn').textContent = pct(c.keyTurn);
	$('set-invert').checked = !!c.invertY;
	$('set-runmax').value = String(c.runMax);
	if ($('set-runmax').selectedIndex < 0) $('set-runmax').value = '0';
	$('set-mouse').checked = (get('kube.clickMode') ?? (D.mouse ? '1' : '0')) === '1';
	$('set-hd').checked = (get('kube.hd') ?? (D.hd ? '1' : '0')) === '1';
	$('set-players').checked = (get('kube.showPlayers') ?? (D.players ? '1' : '0')) !== '0';
	if (hideSelf) $('set-players-note').textContent = '(masqués, ils ne vous voient plus non plus)';
	$('set-names').checked = get('kube.showNames') !== '0';
	$('set-chatsound').checked = get('kube.chatSound') === '1';   // coupé par défaut (chat.js)
	$('set-chatnotif').checked = get('kube.chatNotif') !== '0';
	$('set-fov').value = get('kube.fov') ?? String(D.fov);
	if ($('set-fov').selectedIndex < 0) $('set-fov').value = '0';
	let gl = get('kube.glasses');
	if (gl === null) try { gl = String(loadState().glasses || 0); } catch (e) { gl = '0'; }
	$('set-glasses').value = gl; if ($('set-glasses').selectedIndex < 0 || $('set-glasses').disabled) $('set-glasses').value = '0';
	$('set-fps').checked = get('kube.showFPS') === '1';
	$('set-photook').checked = get('kube.photoConfirm') === '1';
	$('set-flashload').checked = get(FLASH_LOAD) === '1';
	$('set-groupdirect').checked = get('kube.groupDirect') === '1';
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
$('set-runmax').onchange = () => { setControl('runMax', $('set-runmax').value); saved(); };
const CHECKS = [['set-mouse', 'kube.clickMode'], ['set-hd', 'kube.hd'], ['set-players', 'kube.showPlayers'], ['set-names', 'kube.showNames'],
	['set-chatsound', 'kube.chatSound'], ['set-chatnotif', 'kube.chatNotif'], ['set-fps', 'kube.showFPS'], ['set-photook', 'kube.photoConfirm'], ['set-flashload', FLASH_LOAD], ['set-groupdirect', 'kube.groupDirect'], ['set-mfly', MUSEUM.fly], ['set-mceil', MUSEUM.noCeiling]];
const SELECTS = [['set-fov', 'kube.fov'], ['set-glasses', 'kube.glasses'], ['set-view', 'kube.viewdist']];
for (const [id, k] of CHECKS)
	$(id).onchange = () => { set(k, $(id).checked ? '1' : '0'); saved(); };
// lien « Groupes » de la barre du haut : changé tout de suite, sans recharger la page
$('set-groupdirect').addEventListener('change', () => { const a = document.querySelector('.glink a'); if (a) a.setAttribute('href', groupsHref()); });
for (const [id, k] of SELECTS) $(id).onchange = () => { set(k, $(id).value); saved(); };
$('set-mspeed').oninput = () => { $('val-mspeed').textContent = x(+$('set-mspeed').value); };
$('set-mspeed').onchange = () => { set(MUSEUM.speed, $('set-mspeed').value); saved(); };
// annonces du chat général (noyades et brûlures, succès) : gardées sur le compte, pas dans ce navigateur (players.chat_quiet)
const SAY = [['set-saydeath', 1], ['set-saysucces', 2]];
let quiet = net.me ? net.me.chatQuiet | 0 : 0;
const showSay = () => { for (const [id, bit] of SAY) $(id).checked = !(quiet & bit); };
if (!net.me || net.me.guest) document.querySelectorAll('label.sacc').forEach(l => { l.classList.add('soff'); l.querySelector('input').disabled = true; });
const saySave = async v => {
	try { const r = await api('chat_quiet', { quiet: v }); quiet = r.quiet; net.me.chatQuiet = quiet; saved(); } catch (e) { }
	showSay();
};
for (const [id, bit] of SAY) $(id).onchange = () => saySave($(id).checked ? quiet & ~bit : quiet | bit);
showSay();
$('set-reset').onclick = e => {
	e.preventDefault();
	// (pas l'heure de la Montre : c'est un choix de jeu, pas un réglage)
	for (const k of [...Object.values(CONTROLS).map(c => c.key), ...CHECKS.map(c => c[1]), 'kube.fov', 'kube.viewdist', MUSEUM.speed, KEYS_KEY, BAR_KEY])
		try { localStorage.removeItem(k); } catch (err) { }
	show(); showKeys(); showBar(); saved();
	if (quiet && net.me && !net.me.guest) saySave(0);
};
// Lumière : un jeu de curseurs par heure, mêmes clés que le panneau « Lumière » sous le jeu (kube.light, kube.light.prev)
rebaseLight();   // anciens réglages convertis à la lumière de base actuelle (une seule fois par navigateur), avant de les lire
const lInputs = [...document.querySelectorAll('input[data-l]')];
const lmode = () => $('set-glasses').disabled ? 0 : +$('set-glasses').value;
const readPrev = () => { try { return JSON.parse(localStorage.getItem('kube.light.prev')) || {}; } catch (e) { return {}; } };
const sameL = (a, b) => Object.keys(TUNE0).every(k => +a?.[k] === +b?.[k]);
function showLight() {
	const t = loadLight()[lmode()];
	for (const i of lInputs) { i.value = t[i.dataset.l]; i.nextElementSibling.textContent = pct(+i.value); }
	document.querySelectorAll('li.sfx').forEach(l => { l.hidden = !lmode(); });
	document.querySelectorAll('li.sorig').forEach(l => { l.hidden = !!lmode(); });
	const p = readPrev()[lmode()];
	$('set-lundo').hidden = !p || sameL(p, t);
}
$('set-glasses').addEventListener('change', showLight);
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
// Raccourcis sous le jeu : ceux cochés, dans l'ordre de la liste (kube.bar)
const BAR_NAME = Object.fromEntries(BAR_ITEMS.map(([id, short]) => [id, short]));
const barPreview = id => ({
	fs: '<u>Plein écran (Entrée)</u>', settings: '<u>Réglages</u>', light: '<u>Lumière ▾</u>',
	fov: 'Vue <select tabindex="-1"><option>Originale (60°)</option></select>', runmax: 'Course <select tabindex="-1"><option>Celle des Baskets</option></select>',
	sens: 'Souris <input type="range" tabindex="-1">',
})[id] || `<input type="checkbox" tabindex="-1"> ${BAR_NAME[id]}`;
const saveBar = on => {
	if (on.length === BAR_DEF.length && on.every((k, i) => k === BAR_DEF[i])) try { localStorage.removeItem(BAR_KEY); } catch (e) { }
	else set(BAR_KEY, JSON.stringify(on));
	showBar(); saved();
};
function showBar() {
	const on = barItems();
	$('bar').innerHTML = BAR_ITEMS.map(([id, , label]) => `<li><label class="scheck"><input type="checkbox" data-bar="${id}"`
		+ `${on.includes(id) ? ' checked' : ''}> ${label}</label></li>`).join('');
	$('bar-prev').innerHTML = on.length ? on.map(id => `<span data-id="${id}" title="Glissez pour changer sa place">${barPreview(id)}</span>`).join('') : '<small>Aucun raccourci sous le jeu.</small>';
}
$('bar').onchange = e => {
	const id = e.target.dataset.bar, on = barItems().filter(k => k !== id);
	if (e.target.checked) on.push(id);
	saveBar(on);
};
// aperçu : glisser un raccourci pour changer sa place
{
	const prev = $('bar-prev');
	let drag = null;
	prev.onpointerdown = e => {
		drag = e.target.closest('span[data-id]'); if (!drag) return;
		e.preventDefault();
		drag.classList.add('sdrag'); prev.setPointerCapture(e.pointerId);
	};
	prev.onpointermove = e => {
		if (!drag) return;
		const items = [...prev.children];
		const over = items.find(el => { const r = el.getBoundingClientRect(); return el !== drag && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
		if (over) prev.insertBefore(drag, items.indexOf(drag) < items.indexOf(over) ? over.nextSibling : over);
	};
	prev.onpointerup = prev.onpointercancel = () => {
		if (!drag) return;
		drag.classList.remove('sdrag'); drag = null;
		const on = [...prev.children].map(el => el.dataset.id);
		if (on.join() !== barItems().join()) saveBar(on);
	};
}
$('bar-reset').onclick = e => { e.preventDefault(); try { localStorage.removeItem(BAR_KEY); } catch (err) { } showBar(); saved(); };
showBar();
// Touches : seules les actions changées sont gardées (kube.keys)
let waiting = null;
const DEF = Object.fromEntries(KEY_ACTIONS.map(([a, , d]) => [a, d]));
const LABEL = Object.fromEntries(KEY_ACTIONS.map(([a, l]) => [a, l]));
const sameKeys = (x, y) => x.length === y.length && x.every((k, i) => k === y[i]);
function saveKeys(b) {
	const mine = Object.fromEntries(Object.entries(b).filter(([a, l]) => !sameKeys(l, DEF[a])));
	if (Object.keys(mine).length) set(KEYS_KEY, JSON.stringify(mine)); else try { localStorage.removeItem(KEYS_KEY); } catch (e) { }
	saved();
}
function showKeys() {
	const b = keyBindings();
	// une touche prise par deux actions (sauf si c'est déjà le cas d'origine, comme Maj) : signalée
	const clash = (a, code) => KEY_ACTIONS.map(([o]) => o).filter(o => o !== a && b[o].includes(code) && !(DEF[a].includes(code) && DEF[o].includes(code)));
	$('keys').innerHTML = KEY_ACTIONS.map(([a, label]) => {
		const chips = b[a].map(code => {
			const other = clash(a, code);
			const t = other.length ? ` title="Aussi utilisée pour : ${other.map(o => LABEL[o]).join(', ')}"` : '';
			return `<span class="skey${other.length ? ' sclash' : ''}"${t}>${keyName(code)}<a href="#" data-rm="${a}|${code}" title="Retirer">×</a></span>`;
		}).join('');
		const add = waiting === a ? '<span class="skey swait">Appuyez sur une touche… (Échap : annuler)</span>'
			: `<a href="#" class="skeyadd" data-add="${a}" title="Ajouter une touche">+</a>`;
		const def = sameKeys(b[a], DEF[a]) ? '' : ` <a href="#" class="skeydef" data-def="${a}">par défaut</a>`;
		return `<li><span class="sname">${label}</span><span class="skeys">${chips}${add}${def}</span></li>`;
	}).join('');
}
$('keys').onclick = e => {
	const t = e.target.closest('a'); if (!t) return;
	e.preventDefault();
	const b = keyBindings();
	if (t.dataset.rm) { const [a, code] = t.dataset.rm.split('|'); b[a] = b[a].filter(k => k !== code); saveKeys(b); }
	else if (t.dataset.def) { b[t.dataset.def] = DEF[t.dataset.def].slice(); saveKeys(b); }
	else if (t.dataset.add) waiting = t.dataset.add;
	showKeys();
};
addEventListener('keydown', e => {
	learnKey(e);
	if (!waiting) return;
	e.preventDefault(); e.stopPropagation();
	if (e.code === 'Escape' || !e.code) { waiting = null; showKeys(); return; }
	const b = keyBindings();
	if (!b[waiting].includes(e.code)) { b[waiting].push(e.code); saveKeys(b); }
	waiting = null; showKeys();
}, true);
$('keys-reset').onclick = e => { e.preventDefault(); waiting = null; try { localStorage.removeItem(KEYS_KEY); } catch (err) { } showKeys(); saved(); };
keyLayout(showKeys);
showKeys();
// changés dans un autre onglet (sous le jeu) : la page suit
addEventListener('storage', () => { show(); showLight(); showKeys(); showBar(); });
show();
showLight();
siteChrome({ active: 'mapage' });   // page affichée une fois remplie (ouverte depuis Ma page, bouton Réglages)
