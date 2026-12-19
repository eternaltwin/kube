// Page du jeu (jouer.html), Monde d'origine : barre du musée et lieux célèbres (setupMuseum, appelée par jouer.js).
// ------------------------------------------------------------------ Monde d'origine (musée)
import { net } from '../net.js';
import { loadWallet } from '../save.js';
import { esc } from '../text.js';
import { museeVersion } from '../zones.js';
export async function setupMuseum(game) {
	document.title = "Kube - Monde d'origine";
	const box = document.createElement('div');
	box.className = 'museumbar';
	box.innerHTML = `<p><b>Monde d'origine</b> : le monde français de Kube tel que les joueurs l'avaient construit, archivé entre 2020 et 2022.
		C'est un musée : promenez-vous, rien ne se pose ni ne se prend. <a href="choisir">Revenir à ma partie</a></p>
		<p class="lieux">Lieux célèbres : <input type="search" id="museum-find" class="find" placeholder="Rechercher un nom ou un joueur" autocomplete="off">
		<select id="museum-zones"><option value="">Chargement…</option></select>
		· <span class="nobr">Zone [<input type="number" id="museum-x" class="tp">][<input type="number" id="museum-y" class="tp">] <a href="#" id="museum-xy">Y aller</a></span>
		· <a href="cartemusee" id="museum-map" title="Tout le Monde d'origine vu du dessus, avec les lieux célèbres">Voir la carte du musée</a>
		· <a href="https://thetoto.github.io/kube-photos-heatmap/" target="_blank" rel="noopener" title="Les photos de l'ancien Kube sur une carte, par thetoto (nouvel onglet)">Voir l'archive des photos</a></p>
		<p class="credits">Source : <a href="https://gitlab.com/eternaltwin/kube/world-archive" target="_blank" rel="noopener">Eternaltwin</a></p>`;
	document.querySelector('.portopts').before(box);
	// les options de triche et de jetons n'ont pas de sens ici : seules la vue et l'affichage restent
	document.querySelectorAll('.portopts.adminonly .give').forEach(el => { el.style.display = 'none'; });
	// options du musée (pour tout le monde, rien n'y est enregistré sur le serveur) : un second cadre, juste sous celui du musée ;
	// les options générales (plein écran, HD, vue...) viennent ensuite, sous les deux cadres
	const mopts = document.createElement('div');
	mopts.className = 'portopts museumopts';
	mopts.innerHTML = '<b class="admintitle">Options du musée :</b>';
	box.after(mopts);
	for (const id of ['opt-view', 'opt-fly', 'opt-ceiling', 'opt-speed']) {
		const label = document.getElementById(id).closest('label');
		label.classList.remove('adminonly');
		label.style.display = '';
		mopts.appendChild(label);
	}
	// plein écran : un second bouton « Musée » ouvre les lieux célèbres et les options du musée (sous l'inventaire)
	{
		const root = document.getElementById('game');
		const btn = document.createElement('a');
		btn.href = '#'; btn.className = 'fsoptsbtn fsmuseumbtn'; btn.textContent = '🏛 Musée';
		const panel = document.createElement('div');
		panel.className = 'fsopts fsmuseum';
		root.append(btn, panel);
		const other = () => root.querySelector('.fsopts:not(.fsmuseum)');
		btn.onclick = e => { e.preventDefault(); panel.classList.toggle('open'); if (other()) other().classList.remove('open'); btn.blur(); };
		const first = root.querySelector('.fsoptsbtn:not(.fsmuseumbtn)');
		if (first) first.addEventListener('click', () => panel.classList.remove('open'));
		const lieux = box.querySelector('.lieux'), credits = box.querySelector('.credits');
		document.addEventListener('fullscreenchange', () => {
			const fs = document.fullscreenElement === root;
			if (fs) panel.append(lieux, mopts);
			// en sortant : les options générales reprennent d'abord leur place, puis le bloc du musée se remet juste après
			else { credits.before(lieux); box.after(mopts); }
			panel.classList.remove('open');
		});
	}
	await Promise.resolve();   // après le masquage des options d'administration par la page
	// bloc d'administration : seulement pour les admins, et sans ce qui est déjà dans le cadre
	const blk = document.querySelector('.portopts.adminonly');
	if (blk && !(!net.online || !!loadWallet().admin)) blk.style.display = 'none';
	// téléportation : seulement vers une zone conservée dans l'archive (sinon : coordonnées hors du monde, ou mer vide)
	const ZMAX = 20000;
	const go = async (zx, zy) => {
		if (Math.abs(zx) > ZMAX || Math.abs(zy) > ZMAX) { game.ui.warning(`La zone [${zx}][${zy}] est hors du monde archivé.`); return; }
		const bx = Math.floor(zx / 8), by = Math.floor(zy / 8);
		const r = await fetch(`archive/w/${Math.floor(bx / 16)}/${bx}_${by}.bin?m=${await museeVersion()}`, { method: 'HEAD' }).catch(() => null);
		// 204 : grande zone absente de l'archive (r.ok serait vrai)
		if (!r || r.status !== 200) { game.ui.warning(`Rien n'a été conservé en zone [${zx}][${zy}] : choisissez un lieu célèbre ou une zone plus proche.`); return; }
		game.teleportTo(zx * 32 + 16, zy * 32 + 16, null, `la zone [${zx}][${zy}]`);
	};
	try {
		const zones = await fetch('archive/zones.json').then(r => r.json());
		// noms « techniques » laissés par certains joueurs (codes comme \x03) : illisibles, remplacés par « Zone de … »
		const junk = /\\x[0-9a-f]{2}|\\\\|[\u0000-\u001f]/i;
		for (const z of zones) if (junk.test(z[2])) { z[2] = `Zone de ${z[3] || 'un joueur'}`; z.junk = true; }
		game.archiveZones = new Map(zones.map(z => [z[0] + ',' + z[1], z]));
		game.ui.zoneKey = null;
		// plusieurs zones voisines portent souvent le même nom : une entrée par nom et par propriétaire
		const seen = new Set(), list = [];
		for (const z of zones) { const k = z[2] + '|' + z[3]; if (!z.junk && !seen.has(k)) { seen.add(k); list.push(z); } }
		list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);   // par coordonnées : x puis y, du plus négatif au plus positif
		const sel = document.getElementById('museum-zones');
		// recherche : chaque mot tapé doit se trouver dans le nom du lieu ou le pseudo du joueur (sans casse ni accents)
		const norm = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
		for (const z of list) z.key = norm(z[2] + ' ' + z[3]);
		const fill = q => {
			const words = norm(q).split(/\s+/).filter(Boolean);
			const found = words.length ? list.filter(z => words.every(w => z.key.includes(w))) : list;
			const n = found.length, s = n > 1 ? 's' : '';
			const head = !words.length ? '— choisir —' : n ? `— ${n} lieu${n > 1 ? 'x' : ''} trouvé${s} —` : '— aucun lieu trouvé —';
			sel.innerHTML = `<option value="">${head}</option>` + found.map(z => `<option value="${z[0]},${z[1]}">[${z[0]}][${z[1]}] ${esc(z[2])} (${esc(z[3])})</option>`).join('');
			return found;
		};
		fill('');
		const find = document.getElementById('museum-find');
		find.oninput = () => fill(find.value);
		// Entrée : un seul lieu trouvé, on y va ; plusieurs, la liste prend la main (flèches pour choisir)
		find.onkeydown = e => {
			if (e.key !== 'Enter') return;
			e.preventDefault();
			const found = fill(find.value);
			if (found.length === 1) { go(found[0][0], found[0][1]); find.blur(); }
			else if (found.length) sel.focus();
		};
		// choisir un lieu suffit : téléportation directe
		sel.onchange = () => { if (sel.value) { const [x, y] = sel.value.split(',').map(Number); go(x, y); sel.blur(); } };
	} catch (e) { console.warn(e); }
	// arrivée depuis la carte du musée (cartemusee, « Y aller ») : play?origine&zone=x,y ; retiré de l'adresse ensuite
	const zq = /^(-?\d+),(-?\d+)$/.exec(new URLSearchParams(location.search).get('zone') || '');
	if (zq) { history.replaceState(null, '', 'play?origine'); go(+zq[1], +zq[2]); }
	const goXY = e => {
		if (e) e.preventDefault();
		const sx = document.getElementById('museum-x').value, sy = document.getElementById('museum-y').value;
		const x = Math.trunc(+sx), y = Math.trunc(+sy);
		if (sx !== '' && sy !== '' && Number.isFinite(x) && Number.isFinite(y)) { go(x, y); document.activeElement.blur(); }
	};
	document.getElementById('museum-xy').onclick = goXY;
	// Entrée dans une case de coordonnées : téléportation
	for (const id of ['museum-x', 'museum-y']) document.getElementById(id).addEventListener('keydown', e => { if (e.key === 'Enter') goXY(e); });
}
