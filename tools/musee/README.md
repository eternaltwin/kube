# Monde d'origine (« musée ») : fabriquer les données

Le musée montre le monde de Kube tel qu'il était à la fermeture du jeu. Ses données ne sont **pas** dans ce dépôt (1,6 Go,
plus de 300 000 fichiers) : on les fabrique à partir de l'archive publique d'**Eternaltwin**. Sans elles, le site marche,
le musée est seulement indisponible.

## Source et licence

- Archive : <https://gitlab.com/eternaltwin/kube/world-archive> — un `pg_dump` PostgreSQL (format custom, environ 1,8 Go),
  monde français (universe 0). Le fichier utilisé ici s'appelle `kube_db-2022-04-02.pgdump`.
- Format des données documenté par <https://gitlab.com/eternaltwin/kube/tools> (`kube-core/src/region`).
- Licence de l'archive : **CC BY-NC-SA 4.0** (pas d'usage commercial, citer Eternaltwin, même licence pour les données dérivées).
  Elle contient les noms de zones, leurs descriptions et les pseudos des joueurs de l'époque.

## Le plus simple : depuis le panneau admin

Onglet **Serveur**, bloc « Monde d'origine (musée) », bouton **Fabriquer le musée**. Le serveur fait tout lui-même, sans rien
installer (ni PostgreSQL, ni Docker, ni Python) : il télécharge l'archive et la lit au fil de l'eau (`server/game/musee-fabrique.mjs`,
lecteur du format custom de `pg_dump`, rien n'est gardé à part le résultat), puis dessine la carte (`carte.mjs`, 2 threads).
Le résultat va dans `KUBE_ARCHIVE` ; à défaut, dans `archive/` du site s'il y en a déjà un, sinon dans `<KUBE_WORLD_CACHE>/musee`
(hors du dossier du site : il reste d'une mise à jour à l'autre). Il est fabriqué à côté (`<dossier>.nouveau`) et ne remplace
l'ancien qu'une fois fini. Il faut environ 2,6 Go de disque (le double pendant un « Refaire »). Un redémarrage du serveur
arrête la fabrication : la relancer.

Même chose à la main, sans le panneau (fichier déjà téléchargé ou adresse) :

```sh
node server/game/musee-fabrique.mjs kube_db-2022-04-02.pgdump archive
node tools/musee/carte.mjs archive
```

Le résultat est identique, octet pour octet, à celui de la méthode ci-dessous (vérifié le 2026-12-15 : chaque `.bin` et `zones.json`).

## À l'ancienne : PostgreSQL et Python

Il faut Docker et Python 3.

1. Télécharger le dump depuis le dépôt Eternaltwin, dans un dossier à part (par exemple `C:\kube-archive\`).
2. Le restaurer dans une base PostgreSQL 17 (la base est créée à la main : la locale `fr_FR` du dump n'existe pas dans le conteneur) :

   ```sh
   docker run -d --name kube-archive-pg -e POSTGRES_HOST_AUTH_METHOD=trust -v "C:/kube-archive:/dump" postgres:17
   docker exec kube-archive-pg createdb -U postgres kube_db
   docker exec kube-archive-pg pg_restore -U postgres -d kube_db --no-owner --no-acl /dump/kube_db-2022-04-02.pgdump
   ```

3. Vérifier qu'une grande zone se décode bien : `python verifier.py` (kubes les plus fréquents, niveau de l'eau, hauteurs).
4. Exporter : `python export.py out` (quelques minutes) ; puis `python noms.py out` pour contrôler les noms de zones.
5. Mettre le résultat à la place attendue par le site : le contenu de `out/` va dans `archive/` à la racine du site
   (`archive/zones.json` et `archive/w/…/*.bin`). Avec l'environnement Docker de test (`tools/docker`), on peut aussi
   indiquer le dossier dans `tools/docker/.env` : `KUBE_ARCHIVE=chemin/vers/out`.

Le conteneur peut ensuite être supprimé (`docker rm -f kube-archive-pg`).

6. Carte du musée (page `cartemusee`, facultatif) : `node tools/musee/carte.mjs archive` (depuis la racine du site, quelques
   minutes). Il fabrique la vue de loin, `archive/carte/<niveau>/<tx>_<ty>.png` et `archive/carte/index.json` (environ 250 Mo) :
   au niveau 0, un pixel pour 8 × 8 kubes ; chaque niveau suivant est deux fois moins détaillé. De près, la page lit les grandes
   zones elles-mêmes. Sans ces images, seule la vue de près marche.

## Ce que contient l'export

- `w/<cx div 16>/<cx>_<cy>.bin` : une grande zone de 256 × 256 × 32 kubes, telle qu'enregistrée dans la base
  (un octet `0x11`, puis le RLE d'Eternaltwin compressé en deflate brut). Les numéros de kubes 1 à 77 sont ceux du jeu ;
  78 (« Inconnu ») devient 0. Rangement des kubes : x + y × 256 + z × 65 536.
- `zones.json` : les zones nommées, `[x, y, nom, propriétaire, description (texte), année de fin de location]`.
- `carte/` (étape 6) : images de la carte du musée, vue du dessus ; `index.json` liste celles qui existent à chaque niveau.

Le jeu les lit directement (fichiers statiques, sans passer par l'API) dans `src/js/zones.js` : il télécharge `archive/w/…/*.bin` quand le joueur
visite le musée (`play?origine`) et les décode lui-même ; la page du musée (`src/js/pages/musee.js`) lit `archive/zones.json`.
