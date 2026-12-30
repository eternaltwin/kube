// Avatar du joueur, une image par taille affichée (Ma page) : 110 (sa page ; image principale, qui sert partout où il n'y en a pas
// d'autre), 40 (forums, messages, commentaires) et 24 (barre du haut, classement, groupes). Le serveur vérifie et range (game/photos.mjs).
import { api } from './net.js';
import { sitePopup } from './site.js';
import { esc } from './text.js';

const SIZES = [
	[110, 'avatar', 'Grande', 'Votre page. Sert aussi pour les autres tailles sans image à elles.'],
	[40, 'avatar40', 'Moyenne', 'Forums, messages, commentaires des photos.'],
	[24, 'avatar24', 'Petite', 'Barre du haut, classement, groupes.'],
];
// image envoyée pour cette taille-là (et non l'image principale) ?
export const ownAvatar = url => /_\d+\.png\?/.test(url || '');

const dataUrl = blob => new Promise((ok, ko) => {
	const r = new FileReader();
	r.onload = () => ok(r.result); r.onerror = () => ko(new Error('Ce fichier ne peut pas être lu.'));
	r.readAsDataURL(blob);
});
const load = url => new Promise((ok, ko) => {
	const img = new Image();
	img.onload = () => ok(img); img.onerror = () => ko(new Error('Cette image ne peut pas être lue.'));
	img.src = url;
});
// fichier choisi -> image à envoyer, carrée, à la taille voulue. Un PNG déjà à la bonne taille part tel quel ; un PNG ou un GIF
// plus petit d'un nombre entier de fois est agrandi sans lissage ; sinon, recadré au centre et réduit
async function prepare(f, size) {
	const url = URL.createObjectURL(f);
	try {
		const img = await load(url), s = Math.min(img.width, img.height);
		const sharp = /^image\/(png|gif)$/.test(f.type) && size % s === 0 && img.width === img.height;
		// (entrelacé, octet 28 : le serveur n'en veut pas, il est réécrit par le navigateur ; trop lourd, de même)
		if (sharp && s === size && f.type === 'image/png' && f.size < 300000 && new Uint8Array(await f.slice(28, 29).arrayBuffer())[0] === 0) return await dataUrl(f);
		const c = document.createElement('canvas'), g = c.getContext('2d');
		c.width = c.height = size;
		g.imageSmoothingEnabled = !sharp;
		g.imageSmoothingQuality = 'high';
		g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
		return sharp || size !== 110 ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88);
	} finally { URL.revokeObjectURL(url); }
}
// choix d'un fichier puis envoi : réponse du serveur
export const pickAvatar = size => new Promise((ok, ko) => {
	const i = document.createElement('input');
	i.type = 'file'; i.accept = 'image/*';
	i.onchange = () => { if (i.files[0]) prepare(i.files[0], size).then(img => api('avatar_set', { format: size, img })).then(ok, ko); };
	i.click();
});

// fenêtre « Une image par taille » ; done : appelé à la fermeture si quelque chose a changé
export function avatarSizes(cur, done) {
	let changed = false;
	const ov = sitePopup(`<p>Pour un pixel art, envoyez un PNG à la taille exacte : il est gardé tel quel, sans perte.</p>
		<table class="avsizes"></table><p class="averr" style="color:#a00c0c;font-weight:bold"></p>`, [['Fermer', () => { if (changed) done(); }]]);
	const tbl = ov.querySelector('.avsizes'), err = ov.querySelector('.averr');
	const run = p => { err.textContent = ''; p.then(r => { cur = r; changed = true; draw(); }, e => { err.textContent = e.message; }); };
	function draw() {
		tbl.innerHTML = SIZES.map(([n, k, name, where]) => {
			const own = n === 110 ? cur[k] : ownAvatar(cur[k]);
			return `<tr><td><img class="a${n}" src="${esc(cur[k] || 'img/muxxu/basic/avatar.gif')}" width="${n}" height="${n}" alt=""></td>
				<td><b>${name} : ${n} × ${n}</b><small>${where}</small>
				<a href="#" data-set="${n}">${own ? 'Changer' : 'Choisir une image'}</a>${own ? ` · <a href="#" data-rm="${n}">Retirer</a>` : ''}</td></tr>`;
		}).join('');
		tbl.querySelectorAll('[data-set]').forEach(a => a.onclick = e => { e.preventDefault(); run(pickAvatar(+a.dataset.set)); });
		tbl.querySelectorAll('[data-rm]').forEach(a => a.onclick = e => { e.preventDefault(); run(api('avatar_remove', { format: +a.dataset.rm })); });
	}
	draw();
}
