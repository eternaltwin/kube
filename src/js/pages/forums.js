// Page « Forum » (forums.html) : sujets et messages du forum de Kube (js/forum-view.js).
import { siteChrome, siteReady } from '../site.js';
import { forumPrefetch, mountForum } from '../forum-view.js';
forumPrefetch();
// compte à jour (site.js) ; les requêtes de la page sont déjà parties
await siteReady;
siteChrome({ active: 'forums' });
mountForum(document.getElementById('forum'));
