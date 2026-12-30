# Kube — portage HTML5

Portage non officiel de **Kube** (Motion Twin, Muxxu, 2010) en HTML5/WebGL2, avec le site d'origine refait et un monde
partagé en ligne. Aucun Flash : du HTML, du CSS et des modules JavaScript côté navigateur (`src/`, construits par Vite dans
`public/`), et un seul serveur Node.js (Express + PostgreSQL) qui sert le site construit, l'API du jeu, le temps réel (WebSocket)
et fait son ménage.

> **Projet de fan, non officiel.** Ce portage n'est ni fait, ni soutenu, ni approuvé par Motion Twin, qui reste titulaire
> de Kube et de Muxxu. Il s'appuie sur le code et les graphismes que Motion Twin a publiés sous licence libre (voir
> [Licence](#licence)) et se connecte aux comptes d'[Eternaltwin](https://eternaltwin.org/).

## Lancer

**Version complète en local** (comptes, boutique, monde partagé, chat, admin) avec Docker :

```sh
cd tools/docker
docker compose up -d
```

puis ouvrir <http://localhost:8090/kube/dev/login> (connexion de test locale, sans mot de passe, qui n'existe qu'avec
`KUBE_DEV_LOGIN=1`), ou se connecter avec un compte de démonstration de l'Eternaltwin de test. Pour passer son compte administrateur : `docker compose exec app node tools/make_admin.mjs PSEUDO`, ou son identifiant Eternaltwin dans `KUBE_ADMINS` (voir `.env.example`).
Le site est construit au démarrage du conteneur ; pendant qu'on modifie `src/`, `npm run watch` (sur sa machine, dans ce
dossier) le reconstruit à chaque enregistrement. Après une modification de `server/` : `docker compose restart app`. `docker compose down` arrête tout (les données restent),
`docker compose down -v` repart de zéro.
Services : nginx (comme en ligne), le serveur Node (`server/`), PostgreSQL et un Eternaltwin de test (<http://localhost:50320/>) ;
toute la configuration passe par des variables d'environnement (`tools/docker/docker-compose.yml`, liste complète :
`.env.example`).
`python tools/test/api_smoke.py` passe sur toutes les actions de l'API et signale les erreurs du serveur (il crée ses comptes par
l'inscription : sur un serveur sans Eternaltwin). `node tools/test/rt_bot.mjs` fait jouer un bot sur le temps réel.

**Sans Docker** : Node.js 20.19+ et PostgreSQL 12+ ; `cp .env.example .env` (le remplir), puis `npm ci`, `npm run build`
`npm run db:sync` et `npm start` (ou `yarn install`, `yarn build`, `yarn db:sync` et `yarn start`), et ouvrir <http://localhost:8080/>.

**Mode solo** (sans base de données : pas de comptes, tout est enregistré dans le navigateur) : double-cliquer sur
`lancer-serveur.bat` (il faut Node.js), ou `npm ci`, `npm run build` puis `npm run solo`, et ouvrir <http://localhost:8080/>.

**Mise en ligne** : voir [INSTALL.md](INSTALL.md).

**Construction** : `npm run build` (Vite) prend les pages, le JS et le CSS de `src/`, les assemble et les écrit dans `public/`
avec l'empreinte de leur contenu dans le nom (`public/assets/jouer-0viF8NVP.js`), plus une copie de `src/public/` ; puis il
copie le serveur (`server/`) dans `build/`, que lancent `npm start` et `npm run db:sync` (schéma de la base, à lancer avant le
serveur). `public/` et `build/` ne sont pas dans le dépôt : à reconstruire après chaque modification (`npm run watch` refait
`public/` tout seul ; `npm run dev` lance le serveur depuis `server/`).

## Organisation

| Dossier / fichier | Contenu |
|---|---|
| `src/` | **Le site côté navigateur (sources).** Les pages (`src/boutique.html`...), servies à des adresses courtes (`/kube/boutique`, `/kube/play` → `jouer.html`, `/kube/joueur` → `mapage.html`) |
| `src/js/pages/` | Le code de chaque page (`src/boutique.html` → `src/js/pages/boutique.js`) |
| `src/js/game.js` | Le jeu : déplacements, physique, actions, inventaire, sauvegarde |
| `src/js/renderer.js` | Rendu WebGL2 (monde, personnages, eau, ciel, lunettes) |
| `src/js/worldgen.js`, `src/js/zones.js`, `src/js/genworker.js` | Génération du monde (port de `World.hx` / `Generator.hx`, partagée avec le serveur) et chargement des zones |
| `src/js/ui.js`, `src/js/chat.js`, `src/js/site.js` | Interface du jeu, chat, barre et menus du site |
| `src/js/touch.js` | Jeu sur téléphone et tablette : plein écran, stick, boutons, menu (styles : `body.touchplay` dans `src/css/port.css`) |
| `src/js/save.js` | Sauvegarde locale, boutique, zones de départ, récompenses |
| `src/js/net.js`, `src/js/realtime.js` | Accès à l'API et au temps réel |
| `src/js/admin.js` | Panneau d'administration |
| `src/js/text.js` | Petits outils communs (texte sûr pour le HTML, dates) |
| `src/css/` | Styles (`muxxu.css` et `kube.css` d'origine, `port.css` pour le portage) |
| `src/public/` | Fichiers copiés tels quels dans le site : images (`img/`), textures (`tex/`), `favicon.ico`, `manifest.json` |
| `public/` | Le site construit (`npm run build`), seul dossier servi par le serveur ; pas dans le dépôt |
| `build/` | Le serveur construit (copie de `server/` par `npm run build`), lancé par `npm start` ; pas dans le dépôt |
| `server/` | Le serveur Node : démarrage (`index.mjs`), configuration (`config.mjs`), application Express (`app.mjs`), temps réel (`realtime.mjs`), ménage quotidien (`maintenance.mjs`), schéma PostgreSQL (`schema.sql`, appliqué par `dbsync.mjs` : `npm run db:sync`) |
| `server/routes/` | Adresses : pages et fichiers du site (`site.mjs` : `public/`, photos des joueurs, musée), API `<base>api/<action>` et connexion Eternaltwin `<base>auth/etwin` (`api.mjs`) |
| `server/controllers/` | Un fichier par partie de l'API : comptes, partie, boutique, monde, chat, locations, forums, photos, Eternaltwin, administration (`admin/`) |
| `server/game/` | Règles du jeu : joueurs, anti-triche, monde partagé, zones, photos, réglages, constantes |
| `server/core/` | Base de données, sessions, verrous, contexte d'une requête, conversions de valeurs |
| `server/gen/` | Génération du monde en ligne à partir du secret (`world.mjs`, lancé à part) |
| `tools/` | Scripts lancés à la main, rien n'est servi : administration du serveur, Docker local, exemples de configuration, mode solo, tests, fabrication des textures et du musée. Détail : [`tools/README.md`](tools/README.md) |
| `vite.config.mjs` | Configuration de la construction |

## Pages

| Page | Contenu |
|---|---|
| `src/index.html` | Accueil « Découvrez le Monde de Kube », diaporama, connexion |
| `src/choisir.html` | La machine de télétransportation : choix de la zone de départ |
| `src/jouer.html` | Le jeu : inventaire, vue dans son cadre, panneau (jauge, mini-carte, infos de zone), tutoriel, chat |
| `src/carte.html` | Carte personnelle : zones visitées + zones révélées par les dolmens |
| `src/boutique.html` | Objets en jetons Muxxu (prix d'origine pour les objets d'origine) |
| `src/jetons.html` | Porte-monnaie : cadeau de bienvenue et bonus quotidien |
| `src/louer.html` | Location d'une zone : nom, description, droits des autres joueurs (poser, prendre, dormir, gérer) |
| `src/meszones.html` | Toutes mes zones louées, et leur confidentialité (publique, invisible sur mon profil, invisible partout) |
| `src/mapage.html` | Fiche du joueur : statistiques, récompenses, équipement, collection des kubes, photos |
| `src/photos.html`, `src/photo.html` | Photos des joueurs, commentaires et « J'aime » |
| `src/forums.html`, `src/forum.html` | Forum de Kube et forums de zone (ouverts par un kube Forum) |
| `src/aide.html` | Le guide d'origine |
| `src/admin.html` | Administration (joueurs, carte, modération, anti-triche, réglages) |

## Ce qui vient du jeu d'origine

- **Code source** ([WebGamesArchives › Muxxu/Kube](https://github.com/motion-twin/WebGamesArchives/tree/main/Muxxu/Kube)) :
  générateur d'îles et de biomes (`World.hx`, `Generator.hx`), physique (`Kube.doMove`), règles des clics,
  téléporteurs, ombrages, kubes spéciaux. Le rendu imite le moteur logiciel de 2010 (`Render.hx`) : image 400×300,
  champ de 60°, brouillard opaque à 90 kubes. Le relief utilise le même bruit que Flash (turbulence, port de Ruffle).
- **Règles serveur** (non publiées), d'après [Twinpedia](https://twin.tithom.fr/muxxu/kube) : Coffres, mégakubes 3×3×3,
  dolmens qui révèlent 5×5 zones, énergie de 125 kubes remise à zéro à minuit, zones de départ, boutique et prix,
  récompenses, noms officiels des kubes.
- **Smileys** : ceux des forums Motion Twin et le :calim: de Muxxu, tirés de la même archive (`src/public/img/smile/`).
- **Graphismes** : textures extraites de `client/gfx.swf` (`tools/extract.py`, `tools/atlas.py`) ; images du site
  (`www/img`, `client/game_gfx`). Les petites images du site Muxxu (barre du haut, forum : `src/public/img/muxxu/`) ne font pas
  partie de l'archive sous licence : elles viennent du site d'origine via web.archive.org.
- **Pages** : reconstruites d'après le HTML et le CSS d'origine archivés sur web.archive.org et une vidéo de 2011.

## Ajouts du portage

- Monde partagé en ligne : tous les joueurs construisent dans le même monde, généré par le serveur avec un secret
  (la carte ne peut pas être calculée chez soi), anti-triche côté serveur, joueurs visibles en temps réel, chat.
- Objets : Palmes Kubéa (3 niveaux, nage jusqu'à ×4), Baskets (3 niveaux, course jusqu'à ×4), Bétonneuse (5 niveaux),
  Gants de terrassier, Montre Kwatch (jour, crépuscule, nuit). Leurs icônes sont dessinées en SVG (`tools/items/`).
- Photos en grand avec commentaires, forum de Kube, forums de zone, droits partagés sur les zones louées.
- Jouable sur téléphone et tablette, debout ou couché, avec des commandes tactiles ; ajouté à l'écran d'accueil
  (`src/public/manifest.json`, icônes `src/public/img/app/`), il s'ouvre sans les barres du navigateur.
- Options (sous le jeu) : vue large, zoom, vitesse de marche ; pour les administrateurs : vol, énergie illimitée, etc.
- Choix propres au portage : chances des Coffres (Or 30 %, Caisse 20 %, Rubix 15 %, Ressort 15 %, Sombre 15 %, Forum 5 %),
  durée de nage, jetons gratuits.

## Licence

Kube © Motion Twin. Code et graphismes d'origine publiés sous
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.fr) ; ce portage est distribué
sous la même licence (voir [LICENSE](LICENSE)) : usage non commercial, attribution à Motion Twin, partage dans les mêmes conditions.
