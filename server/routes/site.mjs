// Pages et fichiers du site, construits par Vite dans public/ (npm run build : src/ + src/public/ -> public/). Les pages sont servies à
// des adresses propres à la racine du site (leurs liens assets/, img/... en partent) : <base> (index.html), <base>play
// (jouer.html), <base>joueur (mapage.html), <base>carte (carte.html)... Seul public/ est servi, plus les photos des joueurs
// (uploads/, depuis la base : game/photos.mjs) et le musée (archive/) : jamais server/, src/, tools/, .env, node_modules...
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { ROOT, BASE, ARCHIVE } from '../config.mjs';
import { uploadsHandler } from '../game/photos.mjs';
import { museeLa } from '../game/musee.mjs';

export const DIST = path.join(ROOT, 'public');   // site construit
const ALIASES = { play: 'jouer', joueur: 'mapage' };          // adresse propre -> page
const CLEAN = { index: '', jouer: 'play', mapage: 'joueur' };   // page -> adresse propre (les autres : leur nom)
const YEAR = 'public, max-age=31536000, immutable';
const IMAGES = new Set(['.png', '.gif', '.jpg', '.jpeg', '.svg', '.ico', '.webp']);

// Cache : JS et CSS construits (public/assets/, empreinte du contenu dans le nom : une nouvelle version change d'adresse) et Monde
// d'origine (.bin, ne change jamais) gardés un an, comme la police du menu (les pages l'attendent) ; images un jour, puis montrées
// quand même pendant que le navigateur les vérifie (sinon des dizaines d'allers-retours avant l'affichage) ; le reste (pages,
// textures .json, manifest) revalidé.
function cacheHeaders(res, file) {
	const ext = path.extname(file).toLowerCase();
	if (path.dirname(file) === path.join(DIST, 'assets') || ext === '.bin' || ext === '.ttf') res.setHeader('Cache-Control', YEAR);
	else if (IMAGES.has(ext)) res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=2592000');
	else res.setHeader('Cache-Control', 'no-cache');
}
const files = dir => express.static(dir, { index: false, redirect: false, dotfiles: 'ignore', setHeaders: cacheHeaders });
const query = req => { const i = req.originalUrl.indexOf('?'); return i < 0 ? '' : req.originalUrl.slice(i + 1); };

const pageFile = name => path.join(DIST, `${name}.html`);
const pageExists = name => /^[a-z]+$/.test(name) && fs.existsSync(pageFile(name));
const withQuery = (req, url) => { const q = query(req); return q ? `${url}?${q}` : url; };
// visiteur parti avant la fin de l'envoi (onglet fermé, page rechargée, lien suivi) : rien à signaler, comme le fait Express quand
// sendFile n'a pas de fonction de retour (sinon « Request aborted » dans le journal des erreurs)
function sendPage(res, next, name) {
	res.sendFile(pageFile(name), { cacheControl: false, lastModified: true, headers: { 'Cache-Control': 'no-cache' } }, e => {
		if (e && e.code !== 'ECONNABORTED' && !res.headersSent) next(e.status === 404 ? undefined : e);
	});
}

export function siteRouter() {
	const r = express.Router({ caseSensitive: true, strict: true });

	// photos et avatars des joueurs (en base)
	r.use('/uploads', uploadsHandler);   // req.path sans « /uploads »
	r.use('/archive', files(ARCHIVE));   // Monde d'origine (musée), facultatif
	// grande zone absente de l'archive (jamais visitée) : réponse vide, le jeu y met de la mer. Pas une 404 : en volant vite au bord
	// du monde archivé, le jeu en demande des centaines par minute, qu'un pare-feu (fail2ban) prendrait pour un robot et bannirait.
	// Gardée un an seulement si le musée est là : sinon (pas encore fabriqué), le navigateur verrait de la mer même après.
	r.get(/^\/archive\/w\/-?\d+\/-?\d+_-?\d+\.bin$/, (req, res) => res.set('Cache-Control', museeLa() ? YEAR : 'no-store').status(204).end());

	// anciennes adresses en .html : vers l'adresse propre (les liens partagés marchent toujours)
	r.get(/^\/([a-z]+)\.html$/, (req, res, next) => {
		const name = req.params[0];
		if (!pageExists(name)) return next();
		res.redirect(301, withQuery(req, BASE + (CLEAN[name] ?? name)));
	});
	r.get(/^\/admin\/(?:index\.html)?$/, (req, res) => res.redirect(301, BASE + 'admin'));

	// fiche d'un joueur par son compte Eternaltwin : adresse donnée à Eternaltwin (« user_uri » de l'application, modèle
	// https://kube.eternaltwin.org/joueur/{user_id}) pour aller de son profil Eternaltwin à sa fiche Kube
	r.get(/^\/joueur\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/, (req, res) =>
		res.redirect(302, BASE + 'joueur?etwin=' + req.params[0]));

	// fichiers construits (assets/), images, textures, favicon, manifest : tout public/ sauf les pages (servies ci-dessous)
	r.use(files(DIST));

	// pages
	r.get('/', (req, res, next) => sendPage(res, next, 'index'));
	r.get(/^\/([a-z]+)$/, (req, res, next) => {
		const name = ALIASES[req.params[0]] ?? req.params[0];
		if (!pageExists(name)) return next();
		sendPage(res, next, name);
	});
	return r;
}
