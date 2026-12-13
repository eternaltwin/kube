// Écran de maintenance : remplace la page (habillage du site) et bloque le clavier. Un administrateur s'y connecte ; la page se recharge toute
// seule quand le jeu rouvre.
import { esc } from './text.js';

let shown = false;
export function showMaintenance({ text, etwin }) {
	if (shown) return;
	shown = true;
	try { document.exitPointerLock?.(); if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { }
	// même habillage que le reste du site (muxxu.css) : bannière Kube, cadre en pierre, pied de page ; le reste de la page est masqué
	const el = document.createElement('div');
	el.className = 'mxtophead mxmaintenance';
	const field = 'display:block;width:190px;margin:6px auto;padding:5px 8px;font:12px Verdana,sans-serif';
	const login = etwin === true ? '<a href="auth/etwin">Administration</a>' : '<a href="#" data-admin>Administration</a>';
	el.innerHTML = `
	<style>
		.mxmaintenance .mt { text-align: center; padding: 46px 10px 52px; color: #0b376e; font: 12px/1.6 Verdana, sans-serif; }
		.mxmaintenance .mt h1 { margin: 0 0 8px; padding: 0; background: none; border: 0; color: #0b376e; font: bold 21px/1.3 Verdana, sans-serif; }
		.mxmaintenance .mt p { margin: 0 auto 10px; max-width: 520px; padding: 0; font: 12px/1.6 Verdana, sans-serif; }
		.mxmaintenance .mt p.msg { font: bold 14px/1.6 Verdana, sans-serif; white-space: pre-line; }
		.mxmaintenance .mt .auto { display: inline-block; margin-top: 8px; padding: 7px 16px; background: #776688; border: 2px solid #4a3d5c; color: #fff; }
		.mxmaintenance form { margin: 16px auto 0; }
		.mxmaintenance form button { padding: 4px 16px; cursor: pointer; }
	</style>
	<div class="mxtopmenu"><div class="mxtopmenucontent"><a href="./" class="mxminilogo" title="Muxxu"><img src="img/pixel.gif" alt="Muxxu"></a><ul class="mxdirectnav"></ul>
		<ul class="mxlogged"></ul></div></div>
	<div class="mxhead">
		<span class="logo"><img src="img/pixel.gif" alt="Kube"></span>
		<div class="mxmainmenu"><ul></ul></div>
		<div class="mxtopmaincontent"><div class="mxbottommaincontent"><div class="mxbordermaincontent">
			<div class="mxcontent"><div class="mt">
				<h1>Le Monde de Kube est en travaux</h1>
				<p class="msg">${esc(text)}</p>
				<p>Vos constructions, votre inventaire et votre progression sont en sécurité.</p>
				<p><span class="auto">Cette page se rechargera toute seule dès la réouverture.</span></p>
				<form hidden><input name="pseudo" placeholder="Pseudo" autocomplete="username" style="${field}">
					<input name="pass" type="password" placeholder="Mot de passe" autocomplete="current-password" style="${field}">
					<button>Se connecter</button><p data-err></p></form>
			</div></div>
		</div></div></div>
	</div>
	<div class="mxbottom">${login} · &copy; 2010 <img src="img/muxxu/basic/logo_mt.gif" alt="Motion Twin">
		<div class="portnote">Portage HTML5 non officiel et non commercial de Kube.</div></div>`;
	for (const other of document.body.children) other.style.display = 'none';
	document.body.appendChild(el);
	const admin = el.querySelector('[data-admin]');
	if (admin) admin.onclick = e => { e.preventDefault(); el.querySelector('form').hidden = !el.querySelector('form').hidden; };
	for (const type of ['keydown', 'keyup', 'keypress']) addEventListener(type, e => { if (!el.contains(e.target)) e.stopImmediatePropagation(); }, true);
	const call = (action, data) => fetch(new URL('api/' + action, document.baseURI), {
		method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Kube': '1' }, body: JSON.stringify(data),
	}).then(r => r.json());
	const form = el.querySelector('form');
	if (form) form.onsubmit = async e => {
		e.preventDefault();
		const err = form.querySelector('[data-err]');
		try {
			const r = await call('login', { pseudo: form.pseudo.value, pass: form.pass.value });
			if (r.error) { err.textContent = r.error; return; }
			if ((await call('me', {})).maintenance) { err.textContent = 'Ce compte n\'est pas administrateur.'; return; }
			location.reload();
		} catch (x) { err.textContent = 'Le serveur ne répond pas.'; }
	};
	setInterval(async () => {
		try { if (!(await call('me', {})).maintenance) location.reload(); } catch (e) { }
	}, 30000);
}
