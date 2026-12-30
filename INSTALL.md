# Mettre Kube en ligne (ex. example.com/kube)

Le site est un seul serveur **Node.js** (`server/`, Express) : il sert les pages, l'API du jeu, le temps réel (WebSocket) et fait
lui-même son ménage quotidien. Les données sont dans **PostgreSQL**. Les pages, le JS et le CSS (`src/`) sont construits par
**Vite** dans `public/` (`npm run build`), le seul dossier du site que le serveur envoie aux navigateurs ; la même commande
copie le serveur dans `build/`, d'où il est lancé (`npm start`, `npm run db:sync`).

Il faut **Node.js 20.19+** (22 conseillé), **PostgreSQL 12+**, et devant, un serveur web (nginx ou Apache) pour HTTPS.
Pour essayer en local, `tools/docker/` monte tout cela d'un coup (voir le README).

## 1. Installer

```sh
git clone … /srv/kube && cd /srv/kube
npm ci                   # ou : yarn install   (Vite compris, pour la construction)
npm run build            # ou : yarn build     (src/ + src/public/ -> public/ ; server/ -> build/)
cp .env.example .env     # puis le remplir (étape 3)
npm run db:sync          # ou : yarn db:sync   (tables de la base, étape 2)
```

Après la construction, Vite n'est plus utile au serveur : `npm prune --omit=dev` le retire si l'on veut. On peut aussi
construire ailleurs et n'envoyer que `public/` et `build/` avec le reste.

Le site marche à la racine du domaine comme dans n'importe quel sous-dossier (`example.com/`, `example.com/kube/`…) : seul
`KUBE_BASE_PATH` dépend de l'adresse choisie.

## 2. Base de données

```sql
CREATE USER kube WITH PASSWORD 'un-vrai-mot-de-passe';
CREATE DATABASE kube OWNER kube ENCODING 'UTF8';
```

Les tables sont créées par **`npm run db:sync`** (ou `yarn db:sync`), à lancer après `npm run build` et la configuration,
puis à chaque mise à jour, **avant** de (re)démarrer le serveur. Il ajoute aussi ce qui manque à une base plus ancienne
(`server/schema.sql`, tout en « IF NOT EXISTS » : une base existante ne perd rien). Le serveur ne touche pas au schéma : le
compte qui le fait tourner peut n'avoir que le droit de lire et d'écrire les données, et seul `db:sync` a besoin du droit de
changer le schéma (même configuration de base, avec un compte qui l'a). Le serveur refuse de démarrer sur une base vide ou
dont le schéma n'est pas à jour (empreinte du dernier `schema.sql` appliqué, table `schema_sync`). Pour les tests locaux,
`KUBE_DB_AUTO_SYNC=true` lui fait appliquer le schéma lui-même à son démarrage, comme avant.

**Reprendre un Kube existant** (sauvegarde `kube.dump` faite par `pg_dump -Fc`) : la charger dans la base vide, avant le
premier démarrage. Elle contient tout : comptes, monde modifié, photos, avatars, forum, messages, et `u0.keep`.

```sh
pg_restore --no-owner --role=kube -d kube kube.dump
```

Reprendre aussi le même `KUBE_WORLD_SECRET` que l'ancien serveur (étape 3) : sans lui, le monde n'est plus le même. Rien
d'autre à copier : le cache du monde se refait tout seul.

### Venir de l'ancien serveur PHP

- **Avec PostgreSQL** : la même base sert telle quelle. Les mots de passe des comptes restent valables.
- **Avec MySQL / MariaDB** : copier d'abord toutes les données vers une base PostgreSQL vide. Le script de copie
  (`tools/mysql_to_pgsql.mjs`) n'est plus dans le dépôt, car il ne sert qu'une fois : il reste dans l'historique git
  (`git show 245f0f0:tools/mysql_to_pgsql.mjs`).
- **Dans les deux cas** : reprendre le même secret du monde (`world_secret` de `api/config.php` → `KUBE_WORLD_SECRET`), sinon
  le monde n'est plus le même. Puis mettre en base les images et le fichier des îles gardées de l'ancien monde (`u0.keep`), que
  l'ancien serveur gardait sur le disque :

  ```sh
  node tools/import_uploads.mjs /chemin/de/l/ancien/uploads --keep /chemin/de/l/ancien/cache/world/u0.keep --go
  ```

  Le reste du cache du monde n'est pas à copier : il se refait tout seul (`u0-v1/`, l'ancien monde des îles gardées, se
  recalcule à l'identique). Les sessions ne sont pas reprises : chacun se reconnecte une fois, avec Eternaltwin (les anciens
  comptes se relient à ce moment, voir plus bas).

## 3. Configuration

Variables d'environnement, ou fichier `.env` à la racine du site (les variables du système passent avant lui). Liste complète et
explications : `.env.example`. Au minimum :

| Variable | Rôle |
|---|---|
| `PORT` | port du serveur (8080 par défaut), à relayer par le serveur web |
| `KUBE_BASE_PATH` | dossier du site sur le domaine : `/kube/` pour example.com/kube/, `/` à la racine |
| `KUBE_DB_URL` | `postgres://kube:MOT_DE_PASSE@127.0.0.1:5432/kube` |
| `KUBE_WORLD_SECRET` | long texte au hasard (`openssl rand -hex 32`), **avant le premier joueur** |
| `ETERNALTWIN_*` | connexion avec Eternaltwin (étape 6) |

**Secret du monde** : tout le monde en ligne en dérive (relief, îles, biomes, filons, Coffres). Le navigateur ne le génère pas :
le serveur envoie seulement les grandes zones autour du joueur, et la carte du site seulement les zones qu'il a découvertes ; la
carte du monde ne peut donc pas être calculée chez soi. Chaque grande zone est générée une fois (~25 Ko dans
`KUBE_WORLD_CACHE`, par défaut `cache/world/`). Changer le secret crée un autre monde : `node tools/reset_world.mjs --go`,
serveur arrêté. Après une mise à jour depuis une version sans fichiers `.bin.gz` : `node tools/world_compact.mjs --go` (une fois).

**Données** : tout ce qui doit durer est dans la base, photos et avatars compris. Sur le disque, il n'y a que le cache du
monde (`cache/world/`, modifiable par le serveur ; ailleurs avec `KUBE_WORLD_CACHE`), qui peut être vidé à chaque mise en
ligne : il se refait tout seul, et `u0.keep` (îles gardées de l'ancien monde) y est recopié depuis la base au démarrage.

**Administrateur** : sans `KUBE_ADMINS`, le compte Eternaltwin de l'auteur du portage (`6969408d-8faa-4884-b1d1-7bf9a3b7bff0`)
est administrateur ; `KUBE_ADMINS=aucun` n'en nomme aucun. Mettre son identifiant Eternaltwin (UUID, dans l'adresse de son
profil : `eternaltwin.org/users/<UUID>`) dans `KUBE_ADMINS` (plusieurs : séparés par des virgules) : ce compte est administrateur
dès sa connexion au site. Rien à lancer sur le serveur. Un administrateur peut ensuite en nommer d'autres depuis le panneau
(onglet Joueurs). Sans passer par Eternaltwin, `node tools/make_admin.mjs VOTRE_PSEUDO` sur le serveur, après s'être connecté une fois.

**Béton de départ** : un kube béton ne se pose que contre un autre (diagonales comprises). Le serveur en pose un dans chaque zone de départ tout seul,
une fois, dès qu'il y a un administrateur (au démarrage, ou à la première connexion d'un compte de `KUBE_ADMINS`).
`node tools/seed_beton.mjs --go` le refait à la main si besoin.

## 4. Lancer

```sh
npm start                # ou : yarn start   (= node build/index.mjs)
```

Il écoute sur `HOST:PORT` (127.0.0.1:8080 par défaut) ; le temps réel est à l'adresse `<site>ws` du même port, ou sur son propre
port si `WSS_PORT` est donné. Arrêt propre sur SIGTERM (les requêtes en cours se terminent). Comme service : exemple systemd
prêt à copier dans `tools/serveur/kube.service` (`systemctl enable --now kube`, journal : `journalctl -u kube -f`).

## 5. Serveur web

Il ne fait que relayer : le serveur Node s'occupe lui-même des pages, du cache navigateur, de la compression et des en-têtes de
sécurité, et ne sert que ce qui doit l'être : `public/`, les photos des joueurs et le musée (jamais `.env`, `server/`, `build/`,
`src/`, `tools/`...). Exemples prêts à copier, WebSocket compris :

- **nginx** : `tools/serveur/nginx-kube.conf` ;
- **Apache** (modules `proxy`, `proxy_http`, `proxy_wstunnel`, `headers`) : `tools/serveur/apache-kube.conf`.

Le serveur web doit transmettre `X-Forwarded-For` (adresse du joueur : anti-triche, limites) et `X-Forwarded-Proto` (cookie de
session `Secure` en HTTPS). Ces en-têtes ne sont crus que venant de la machine elle-même ou d'un réseau privé.

**Hébergement façon Eternaltwin** (Katal : le dépôt est cloné, `yarn build` met le serveur dans `build/` et le site dans
`public/`, `yarn db:sync` applique le schéma avec un compte qui en a le droit, puis le processus est lancé avec `PORT`,
`WSS_PORT` et les variables `ETERNALTWIN_*`, nginx relayant le site vers `PORT` et `/ws` vers `WSS_PORT`) : c'est exactement ce
que fait le serveur, avec `KUBE_BASE_PATH=/`.

## 6. Connexion avec Eternaltwin

Avec les variables `ETERNALTWIN_*`, les joueurs se connectent avec leur compte [Eternaltwin](https://eternaltwin.org)
(OAuth 2, adresse `<site>auth/etwin`) ; le site ne propose plus d'inscription ni de jeu sans compte :

- « Connexion » mène directement à Eternaltwin ; nouveau joueur : un compte Kube est créé, avec le nom d'Eternaltwin comme
  pseudo (un nombre au bout s'il est déjà pris) ;
- partie de visiteur commencée avant (clé de reprise dans le navigateur) : elle n'est plus une connexion au site ; le bouton
  orange « Relier ma partie » la relie à un compte Eternaltwin qui n'a pas encore de joueur Kube (sinon refusé : pas de
  doublon), et le joueur n'est connecté qu'une fois la liaison faite ;
- ancien compte Kube (pseudo + mot de passe, d'avant Eternaltwin) : aucune connexion par mot de passe. À la première
  connexion Eternaltwin, tant qu'il reste des anciens comptes à relier, le site demande « Je suis nouveau » ou « J'avais déjà
  un compte » : le pseudo et le mot de passe servent une dernière fois, puis le compte est relié à Eternaltwin, son mot de
  passe effacé, et il ne se connecte plus que par Eternaltwin ;
- un compte Eternaltwin = un joueur Kube (`players.etwin_id`, unique).

En ligne, l'application est enregistrée par un administrateur d'Eternaltwin, qui donne le secret. Ce sont les variables que
Katal (l'outil de mise en ligne d'Eternaltwin) écrit lui-même :

```sh
ETERNALTWIN_URL=https://eternaltwin.org/
ETERNALTWIN_CLIENT_ID=kube@clients
ETERNALTWIN_CLIENT_SECRET=…
```

L'adresse de retour déclarée chez Eternaltwin est `<site>auth/etwin` (`https://example.com/kube/auth/etwin` ; l'ancienne
adresse `…/api/etwin.php` est toujours acceptée). Le serveur la déduit de la requête (hôte et `X-Forwarded-Proto` transmis par
le serveur web) ; `KUBE_ETWIN_CALLBACK` la fixe si besoin. Les anciennes variables `KUBE_ETWIN_URI`, `KUBE_ETWIN_CLIENT` et
`KUBE_ETWIN_SECRET` sont encore comprises quand les `ETERNALTWIN_*` sont absentes ; `KUBE_ETWIN_API` donne une autre adresse
d'Eternaltwin vue par le serveur (par défaut, la même).

En local, `docker compose` lance aussi un Eternaltwin de test (<http://localhost:50320/>, service `etwin`, application
`kube@clients` déclarée dans `tools/docker/etwin/eternaltwin.toml`, configuration dans `tools/docker/docker-compose.yml`).
Il a ses propres comptes de démonstration, et n'est joignable que depuis la machine (ports sur 127.0.0.1).
Ses données sont en mémoire : elles repartent de zéro à chaque redémarrage du service (les joueurs Kube liés restent).

## 7. Monde d'origine (facultatif)

Le « musée » montre le monde de 2010 tel qu'il était à la fermeture du jeu. Il est lu dans `archive/` (ou `KUBE_ARCHIVE` :
`zones.json` et `w/…/*.bin`), fichiers produits à partir de l'export de la base d'origine ; sans ce dossier, le musée est
simplement indisponible. Le plus simple : panneau admin, onglet Serveur, « Fabriquer le musée » (le serveur télécharge l'archive
publique d'Eternaltwin et fait tout lui-même ; sans `KUBE_ARCHIVE` ni `archive/`, le résultat va dans `<KUBE_WORLD_CACHE>/musee`).
Autres façons : voir `tools/musee/README.md`.
La carte du musée (page `cartemusee`) utilise en plus `archive/carte/`, fabriqué par `node tools/musee/carte.mjs archive`.

## 8. Vérifier

1. `https://example.com/kube/` → **Connexion** → Eternaltwin → retour sur le site, connecté (administrateur si son identifiant
   Eternaltwin est dans `KUBE_ADMINS`).
2. Le lien **Admin** apparaît dans la barre du haut → `https://example.com/kube/admin`.
3. `https://example.com/kube/.env` et `https://example.com/kube/server/config.mjs` doivent répondre **404**.

## Panneau d'administration (`admin`)

- **Tableau de bord** : inscrits, joueurs en ligne / du jour / de la semaine, kubes modifiés, locations, photos, messages,
  jetons en circulation, courbes sur 30 jours, classement des bâtisseurs.
- **Joueurs** : recherche, filtres (en ligne, admins, bannis), tri, fiche complète (position, stats, inventaire, objets,
  locations, historique des jetons) et actions : donner/retirer des jetons, donner/retirer un objet, téléporter,
  remplir l'énergie, envoyer un message en jeu, changer le mot de passe, passer admin, bannir.
- **Carte** : position de tous les joueurs (en direct, toutes les 5 s), zones louées, zones de départ.
- **Modération** : messages du forum, forums de zone, photos, commentaires — masquer / rétablir.

Les options de triche du jeu (énergie et oxygène illimités, vol, sans plafond, vitesse, jetons, téléportation) ne sont
visibles que des administrateurs, et le serveur les refuse aux autres comptes.

## Joueurs en ligne et anti-triche

- **Autres joueurs visibles en jeu** : chaque partie envoie sa position au temps réel ~10 fois par seconde et reçoit les joueurs à
  moins de 160 kubes ; sans WebSocket, le jeu se rabat sur l'API toutes les 2 s (`poll`).
- **Une seule partie à la fois** par compte : ouvrir le jeu ailleurs arrête l'autre fenêtre (message « Jouer ici »).
- **Anti-triche** (`server/game/anticheat.mjs`) : le serveur compte lui-même l'énergie (125 actions/jour, + Eau Vital),
  vérifie la portée et la cadence des actions, la vitesse et la montée des déplacements, les téléports (un kube Téléport doit
  être à l'arrivée), les mégakubes (refaits par le serveur), les Coffres (plafond par jour), la taille de l'inventaire. Les
  déplacements refusés remettent le joueur à sa place. Tout est noté dans l'onglet **Anti-triche** de l'administration.
  Bannissement automatique : `KUBE_ANTICHEAT_AUTOBAN=30` (0 = jamais, recommandé au début pour vérifier qu'il n'y a pas de
  fausses alertes).
- Le monde est généré par le serveur à partir de `KUBE_WORLD_SECRET` : la carte ne peut pas être calculée chez soi, et le
  navigateur ne reçoit que les grandes zones autour du joueur. Limite : un jeu modifié peut toujours « planer » à hauteur
  constante au-dessus du vide ou voir à travers les murs des zones déjà reçues ; les montées en vol et les grands
  déplacements, eux, sont bloqués.

## Beaucoup de joueurs en même temps

Chaque joueur en jeu envoie une requête `poll` toutes les 2 secondes (position, anti-triche, kubes des autres) et sa position au
temps réel ~10 fois par seconde. Mesures sur la configuration Docker de `tools/docker/` (machine de bureau, un seul processus) :

- **API** : 200 joueurs = ~100 `poll` par seconde, réponse médiane 9 ms (99 % sous 150 ms, arrivée des 200 joueurs comprise) ;
  ~0,35 cœur pour le serveur et ~0,2 cœur pour la base.
- **Temps réel** : 200 joueurs au même endroit (pire cas : chacun voit tous les autres) = ~0,4 cœur ; chacun reçoit au plus
  les 40 joueurs les plus proches.
- Les mots de passe (bcrypt, ~70 ms de calcul chacun) sont vérifiés dans des threads à part : une vague de connexions ne
  ralentit pas les parties en cours.

Réglages : `KUBE_DB_POOL` (20 connexions à la base par défaut ; `max_connections` de PostgreSQL au-dessus), `KUBE_WORLD_MEM`
(grandes zones gardées en mémoire, 2 Mo chacune). Le serveur web doit laisser passer autant de WebSockets ouverts que de joueurs.
**Tests de charge** : `tools/test/charge_api.mjs` (partie complète : tuiles, `poll`, sauvegardes, temps réel),
`tools/test/load_poll.py` (API) et `tools/test/load_rt.py` (temps réel), sur une base de test avec des comptes `Charge001`,
`Charge002`… (voir l'en-tête des scripts).

## Mettre à jour le code

```sh
git pull && npm ci && npm run build && npm run db:sync && systemctl restart kube
```

Les fichiers JS et CSS construits portent l'empreinte de leur contenu dans leur nom (`public/assets/site-Dppyk2XC.js`) : le
navigateur les garde un an, et une nouvelle version change de nom, donc d'adresse. Les pages, elles, sont toujours revalidées.
Le serveur peut tourner pendant `npm run build` ; les joueurs ont la nouvelle version au rechargement de la page.

## Sauvegardes et ménage

Tout est dans la base de données, photos, avatars et `u0.keep` compris (le cache du monde se refait).
Exemple de sauvegarde quotidienne (cron) :

```sh
pg_dump -U kube kube | gzip > /backup/kube-$(date +%F).sql.gz
```

Le ménage est fait par le serveur lui-même, quelques minutes après son démarrage puis une fois par jour : journal des kubes
posés / pris (`edit_log`) de plus de 30 jours (l'état du monde est dans `world_edits`), essais de connexion ratés, sessions
finies, anciens fichiers bruts du cache du monde.
