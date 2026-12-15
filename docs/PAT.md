# Jetons d'accès personnels (PAT) — branche `feat/pat-auth`

But : laisser une application faite par un joueur, non officielle (par exemple le client natif `kube-rs`), jouer sans passer par la connexion
OAuth Eternaltwin, qui demande un navigateur. Le joueur crée un jeton sur « Ma page », le colle une fois dans l'application,
qui l'envoie ensuite avec chaque requête.

## Ce qui change

| Fichier | Changement |
|---|---|
| `server/schema.sql` | Nouvelle table `api_tokens` (id, player_id, hash SHA-256, name, created_at, last_used_at, revoked_at) + index. `CREATE … IF NOT EXISTS` : créée par `npm run db:sync` (le serveur refuse de démarrer tant que le schéma n'est pas à jour), sans perte sur une base existante. |
| `server/core/pat.mjs` | Nouveau : format du jeton, lecture de l'en-tête `Authorization: Bearer`, contrôle en base, essais ratés, « dernière utilisation », jeton de dev (voir plus bas). |
| `server/core/context.mjs` | `ctx.session()` : avec un en-tête Bearer, session du jeton (sinon le cookie, comme avant). `ctx.pat` dit si la requête vient d'un jeton. |
| `server/core/session.mjs` | `patSession()` : session sans cookie, jamais enregistrée ; ses données volatiles (`undo`, `rate`) restent en mémoire avec le jeton. |
| `server/controllers/pat.mjs` | Nouveau : actions `pat_list`, `pat_create`, `pat_revoke`. |
| `server/routes/api.mjs` | Les trois actions ; les actions `admin_*` refusées avec un jeton (`403 site_only`). |
| `server/controllers/admin/act.mjs` | Suppression d'un compte : ses jetons aussi. |
| `src/mapage.html`, `src/js/pages/mapage.js`, `src/css/port.css` | Section « Jetons d'accès (applications non officielles) » de Ma page : créer (jeton montré une seule fois, bouton Copier), lister, révoquer. |
| `tools/test/pat_test.mjs` | Nouveau test (22 vérifications). |

## Règles

- Jeton : `kube_pat_` + 32 octets au hasard en base64url (43 caractères). Montré une seule fois, à la création. La base ne garde
  que son empreinte SHA-256.
- `Authorization: Bearer <jeton>` remplace le cookie de session pour **toute** action de l'API ; `X-Kube: 1` reste obligatoire.
  Mêmes contrôles qu'avec le cookie : compte banni (401), partie ouverte ailleurs (`409 other_game`), Dématérialisateur (`409 dtc`),
  anti-triche, etc. `rt_token` marche avec un jeton : le WebSocket (`hello{token}`) suit sans changement.
- Jeton inconnu, révoqué ou mal formé : `401 { code: "bad_token" }` (l'application revient alors à l'écran de saisie).
- Essais ratés : 10 par adresse IP en 15 minutes (table `login_fails`, pseudo `#pat`, nettoyée par le ménage quotidien),
  ensuite `429 { code: "too_many" }` pour les jetons inconnus. Un bon jeton passe toujours (même adresse IP qu'un autre qui se
  trompe), et ne coûte aucune lecture de plus.
- Compte administrateur : pas de jeton. `pat_create` est refusé (`403 admin`), et un jeton d'un joueur devenu admin depuis est
  refusé (`403 site_only`) : les droits d'un admin (béton, modération, inventaire tenu par le jeu, pas d'anti-triche…) ne
  passent pas par un jeton qu'on peut se faire voler. Ma page ne montre pas la section aux admins.
- « Dernière utilisation » écrite au plus une fois par minute et par jeton.
- Le jeton ne dépend pas du mot de passe (changer de mot de passe ne le révoque pas) ; seuls la révocation et le bannissement
  l'arrêtent.
- Un jeton ne gère pas les jetons (`pat_*` : `403 site_only`) et n'ouvre pas l'administration : un jeton volé ne peut ni s'en
  créer d'autres, ni effacer ceux du joueur.
- 20 jetons actifs au plus par joueur.
- Limite connue : révoquer un jeton n'arrête pas tout de suite une connexion WebSocket déjà ouverte (son jeton du relais vaut
  12 h) ; la requête API suivante de l'application (poll toutes les 2 s, set, save…) est refusée, et l'application se déconnecte.

### Jeton de développement

Aucun jeton fixe dans le code. Pour un jeton de test facile à taper, l'écrire à la main dans la base **de dev** (jamais en
production) ; seule son empreinte y est gardée :

```sql
INSERT INTO api_tokens (player_id, name, hash)
VALUES (<id du joueur>, 'dev', encode(sha256(convert_to('<texte choisi>', 'UTF8')), 'hex'));
```

Le serveur accepte donc un jeton de n'importe quel format (200 caractères au plus) s'il est dans `api_tokens` ; ceux qu'il
crée restent au format `kube_pat_…`.

## Actions de l'API

| Action | Entrée | Sortie |
|---|---|---|
| `pat_list` | — | `{ tokens: [{ id, name, created, used }], max }` (dates en ms) |
| `pat_create` | `{ name }` (1 à 40 caractères, « Application » si vide) | `{ ok, token, tokens }` |
| `pat_revoke` | `{ id }` | `{ ok, tokens }` |

## Déploiement

1. Mettre à jour le code du serveur (branche fusionnée) ; `npm run build` (page Ma page).
2. `npm run db:sync` (crée la table `api_tokens`), puis redémarrer le serveur.
3. Derrière nginx : rien à changer (l'en-tête `Authorization` est transmis par défaut).
4. Test sur un serveur de test : `docker compose exec app node tools/test/pat_test.mjs`.
