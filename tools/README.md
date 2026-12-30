# tools/ : tout ce qui n'est pas le jeu ni le serveur

Rien ici n'est servi aux navigateurs ni chargé par le serveur du jeu. Ce sont des scripts qu'on lance à la main, depuis la
racine du dépôt. Chaque fichier explique son usage en tête. La construction du site, elle, est faite par Vite
(`npm run build`, réglages dans `vite.config.mjs`).

## Administration d'un serveur (même configuration `.env` que le serveur)

| Fichier | Rôle |
|---|---|
| `make_admin.mjs PSEUDO` | Nomme un administrateur sans passer par `KUBE_ADMINS` ni le panneau ; `--remove` pour retirer. |
| `seed_beton.mjs --go` | Repose le kube béton des zones de départ (le serveur le fait déjà tout seul une fois, `server/game/beton.mjs`). |
| `reset_world.mjs --go` | Remet le monde à zéro, après un changement de `KUBE_WORLD_SECRET` (serveur arrêté). |
| `import_uploads.mjs [DOSSIER] [--keep u0.keep] --go` | Met en base les photos, avatars et `u0.keep` d'une ancienne installation, qui les gardait sur le disque (une fois). |
| `world_compact.mjs --go` | Range le cache du monde d'une ancienne installation (une fois). |
| `lib/cli.mjs` | Code commun à ces outils (arguments, connexion à la base, messages d'erreur). |

## Faire tourner le site

| Dossier / fichier | Rôle |
|---|---|
| `docker/` | Tout en local d'un coup : `cd tools/docker && docker compose up -d` (nginx, serveur Node, PostgreSQL, Eternaltwin de test). |
| `serveur/` | Exemples prêts à copier pour un vrai serveur : systemd (`kube.service`), nginx, Apache. |
| `build-server.mjs` | Copie le serveur (`server/`) dans `build/` : seconde moitié de `npm run build`, après le site (Vite). |
| `serve.mjs [port]` | Jeu en **solo** (`npm run solo`), sans base de données ni comptes : sert le site construit (`public/`). |

## Tests

| Fichier | Rôle |
|---|---|
| `test/api_smoke.py` | Passe sur toutes les actions de l'API et signale les erreurs du serveur. |
| `test/cdp.mjs` | Pilote un Chrome/Edge sans fenêtre : erreurs JavaScript, clics, captures d'écran. |
| `test/rt_bot.mjs` | Joueur automatique pour tester le temps réel (chat, déplacements, kubes). |
| `test/charge_api.mjs` | Test de charge au plus près du jeu : ouverture de la partie, tuiles, `poll`, sauvegardes et temps réel, temps de réponse par action. |
| `test/load_poll.py`, `test/load_rt.py` | Tests de charge (API, temps réel) avec N joueurs. |
| `test/anticheat_sim.py` | Simule des tricheurs et des joueurs honnêtes pour régler l'anti-triche. |
| `test/*_test.mjs` | Essais ciblés d'une règle (forum, messagerie, notifications, vision, anti-triche...) sur un serveur de test local ; le but de chacun est écrit en tête du fichier. |
| `test/gen-search.mjs` | Cherche des structures dans le monde généré (piliers de gemmes, hélices), pour vérifier le générateur. |

## Fabriquer des fichiers du dépôt (déjà faits, rarement relancés)

| Fichier / dossier | Rôle |
|---|---|
| `swf.py`, `extract.py`, `atlas.py` | Textures des kubes : lues dans le Flash d'origine (`client/gfx.swf`), assemblées dans `src/public/tex/atlas.png`. |
| `items/` | Icônes des objets et récompenses ajoutés au portage (SVG, `reward_icons.py`). |
| `simule_monde.mjs` | Génère un monde de 1000 x 1000 zones et compte chaque kube (quelques minutes ; `--centre 15000,0` : loin du centre ; `--echantillon N` pour aller vite). |
| `musee/` | Données du « Monde d'origine » à partir de l'archive Eternaltwin (voir `musee/README.md`). |
