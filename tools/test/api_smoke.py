#!/usr/bin/env python3
"""Passe sur toutes les actions de l'API avec deux comptes (un admin, un joueur) et signale les erreurs du serveur.

But : vérifier qu'aucune requête SQL ni aucune action du serveur ne casse (tools/docker).
Les refus normaux du jeu (« Trop loin », « Pas assez de jetons »...) ne sont pas des erreurs ; seules comptent les réponses 500
(base de données, erreur du serveur). Le compte « admin » est passé administrateur par la commande --promote
(par exemple : docker compose exec app node tools/make_admin.mjs {pseudo}).
Le serveur doit accepter l'inscription par mot de passe : sans KUBE_ETWIN_* (avec Eternaltwin, les comptes se créent par lui).

À lancer sur une base de TEST : le compte « joueur » est supprimé à la fin avec ses photos (fichiers de uploads/ compris ;
deux bases qui partagent le même dossier uploads/ peuvent donc y perdre une photo de même numéro).

usage : python tools/test/api_smoke.py [--url http://localhost:8090/kube/api/] [--promote "commande shell {pseudo}"]
"""
import argparse, base64, http.cookiejar, json, random, subprocess, sys, urllib.error, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument('--url', default='http://localhost:8090/kube/api/')
ap.add_argument('--promote', help='commande qui passe {pseudo} administrateur (base déjà peuplée)')
args = ap.parse_args()

# petite image JPEG (photos, avatar), faite avec Pillow
def jpeg(w, h):
    from io import BytesIO
    from PIL import Image
    buf = BytesIO(); Image.new('RGB', (w, h), (90, 160, 220)).save(buf, 'JPEG')
    return 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
JPEG, THUMB, AVATAR = jpeg(400, 300), jpeg(100, 75), jpeg(110, 110)

errors = []

class Client:
    def __init__(self, name):
        self.name = name
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.play = None

    def __call__(self, action, body=None, binary=False):
        body = dict(body or {})
        if self.play: body.setdefault('play', self.play)
        url = f'{args.url}?a={action}' if args.url.endswith('.php') else args.url + action   # ancienne adresse : api/index.php?a=
        req = urllib.request.Request(url, json.dumps(body).encode(), {'X-Kube': '1', 'Content-Type': 'application/json'})
        try:
            with self.opener.open(req, timeout=60) as r:
                raw, code = r.read(), r.status
        except urllib.error.HTTPError as e:
            raw, code = e.read(), e.code
        if binary and code == 200: return {}
        try: data = json.loads(raw)
        except ValueError: data = {'error': raw[:300].decode('utf-8', 'replace')}
        if code >= 500:
            errors.append(f'{self.name} {action} -> {code} {data.get("error")}')
            print(f'  !! {self.name:6} {action:16} {code} {data.get("error")}')
        else:
            print(f'     {self.name:6} {action:16} {code} {str(data.get("error", "ok"))[:70]}')
        return data

suffix = random.randint(1000, 9999)
A, B = Client('admin'), Client('joueur')
pa, pb = f'TestAdmin{suffix}', f'TestJoueur{suffix}'

A('register', {'pseudo': pa, 'pass': 'secret123'})
B('register', {'pseudo': pb, 'pass': 'secret123'})
if args.promote: subprocess.run(args.promote.format(pseudo=pa), shell=True, check=True)
A('logout'); A('login', {'pseudo': pa.lower(), 'pass': 'secret123'})   # pseudo sans tenir compte des majuscules
B('login', {'pseudo': pb, 'pass': 'mauvais'})                          # essai raté (login_fails)
B('login', {'pseudo': pb.upper(), 'pass': 'secret123'})
me = A('me')
if not me.get('player', {}).get('admin'): sys.exit('Le compte de test n\'est pas administrateur : utiliser --promote.')
bid = B('me')['player']['id']

# --- administration : jetons, objets
A('admin_act', {'id': bid, 'do': 'tokens', 'n': 5000})
A('admin_act', {'id': me['player']['id'], 'do': 'tokens', 'n': 5000})
A('admin_act', {'id': bid, 'do': 'item', 'key': 'camera', 'level': 3})

# --- jeu
for c in (A, B):
    c.play = c('play', {'tz': 60}).get('play')
    c('save', {'state': {'px': 16.5, 'py': 16.5, 'pz': 20, 'stats': {}, 'inv': {}}, 'menu': 1})
    c('poll', {'pos': [16.5, 16.5, 20, 0], 'since': 0, 'zones': [[0, 0]], 'hide': 0})
    c('poll', {'since': 0, 'zones': [[0, 0]]})
    c('zone', {'bx': 0, 'by': 0}, binary=True)
    c('map_zones'); c('maptop', {'bx': 0, 'by': 0}, binary=True)
    c('bonus'); c('defaults'); c('shop_prices'); c('rewards'); c('kube_shop')
    c('buy', {'id': 'bag', 'level': 1, 'name': 'Sac'}); c('buy', {'id': 'water', 'level': 0, 'name': 'Eau'})
    c('dtc', {'info': 1})
    c('chat_send', {'text': 'bonjour', 'ch': 'g'}); c('chat_send', {'text': 'zone', 'ch': 'z'}); c('chat_history')
    c('dolmen', {'x': 10, 'y': 10, 'z': 10}); c('zone_info', {'zx': 0, 'zy': 0})
    c('sell', {'id': 66, 'n': 1, 'name': 'Rubis'})
    c('rt_token'); c('rt_museum')
A('set', {'edits': [[20, 20, 25, 1], [21, 20, 25, 2], [22, 20, 25, 66]]})
A('set', {'edits': [[22, 20, 25, 0]]})   # prend un kube racheté par la boutique
A('sell', {'id': 66, 'n': 1, 'name': 'Rubis'})
A('set', {'edits': [[20, 20, 25, 0]]})
B('set', {'edits': [[16, 17, 19, 1]]})
A('mk', {'x': 20, 'y': 20, 'z': 25, 'id': 1})
A('poll', {'since': 0, 'zones': [[0, 0]]})

# --- locations (zone collée à une zone de départ, au hasard : celles des passages précédents restent louées une semaine)
sx, sy = random.choice([(-25, 11), (-1, -3), (-2, 25), (17, 7)])
dx, dy = random.choice([(1, 0), (-1, 0), (0, 1), (0, -1)])
RZ = {'zx': sx + dx, 'zy': sy + dy}
A('rent', {**RZ, 'offer': 'week'})
A('rent', {**RZ, 'offer': 'week'})
A('rent_update', {**RZ, 'name': 'Test', 'desc': 'd', 'secret': True,
                  'rights': [{'name': pb, 'put': True, 'take': True, 'sleep': True, 'manage': True}]})
B('rent_update', {**RZ, 'name': 'Par B', 'desc': '', 'rights': []})
B('rent', {**RZ, 'offer': 'week'})   # gérant : prolonge
ex = random.randint(20, 200) * 32 + 4
A('exile', {'x': ex, 'y': ex, 'z': 10})
for c in (A, B): c('dtc', {'price': 0}); c('chat_send', {'text': 'après DTC', 'ch': 'g'})   # partie arrêtée : refus attendu

# --- forum, forum de zone
t = A('forum_new', {'title': 'Sujet de test', 'text': 'Premier message'})
tid = t.get('id') or t.get('thread') or 0
A('forum_list'); A('forum_thread', {'id': tid}); B('forum_thread', {'id': tid})
B('forum_reply', {'id': tid, 'text': 'Réponse'})
th = A('forum_thread', {'id': tid}); posts = th.get('posts') or []
if posts: B('forum_delete', {'id': posts[-1].get('id')})
A('zforum_post', {'zx': 0, 'zy': 0, 'text': 'Message de zone'}); A('zforum', {'zx': 0, 'zy': 0})

# --- photos, avatar
p = B('photo_add', {'img': JPEG, 'thumb': THUMB, 'zx': 0, 'zy': 0, 'title': '', 'private': 0})
pid = p.get('id', 0)
B('photo_list', {'player': bid}); A('photo_gallery', {'sort': 'likes', 'page': 0}); A('photo_gallery', {'sort': 'comments', 'page': 0})
A('photo_get', {'id': pid}); A('photo_like', {'id': pid}); A('photo_comment', {'id': pid, 'text': 'Jolie'})
B('photo_rename', {'id': pid, 'title': 'Renommée'}); A('photo_get', {'id': pid})
B('avatar_set', {'img': AVATAR}); B('avatar_remove')
A('player_page', {'u': pb.lower()}); A('player_page', {'u': pa})

# --- compte
B('rename', {'pseudo': pb + 'x'}); B('password', {'old': 'secret123', 'pass': 'secret456'})
G = Client('visit'); G('guest'); G('me')

# --- administration
for act in ('stats', 'positions', 'shop', 'prices', 'game', 'rewards', 'gifts'):
    A('admin_' + act)
A('admin_players', {'q': 'testjoueur'}); A('admin_players', {'filter': 'online', 'sort': 'kubes'})
A('admin_player', {'id': bid}); A('admin_cheats'); A('admin_cheat_clear', {'id': bid})
for typ in ('forum', 'zone', 'photos', 'comments', 'chat'):
    A('admin_mod_list', {'type': typ, 'hidden': 0})
A('admin_mod_set', {'type': 'chat', 'id': 1, 'hidden': 1})
A('admin_gifts_land', {'zx': 0, 'zy': 0, 'r': 1})
A('admin_act', {'id': bid, 'do': 'message', 'text': 'Bonjour'})
A('admin_act', {'id': bid, 'do': 'rename', 'pseudo': pb + 'y'})
A('admin_act', {'id': bid, 'do': 'ban', 'on': 1}); A('admin_act', {'id': bid, 'do': 'ban', 'on': 0})
A('admin_act', {'id': bid, 'do': 'delete'})
A('admin_act', {'id': A('me')['player']['id'], 'do': 'energy'})

print('\n' + (f'{len(errors)} ERREUR(S) :\n  ' + '\n  '.join(errors) if errors else 'Aucune erreur serveur.'))
sys.exit(1 if errors else 0)
