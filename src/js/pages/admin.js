// Page « Administration » (admin.html) : vérifie le compte, puis charge le panneau (js/admin.js).
import { siteChrome, requireRegistered, siteReady, net } from '../site.js';
await siteReady;
if (requireRegistered()) {
	siteChrome({ active: 'admin' });
	net.busy++;   // panneau en chargement : page pas encore complète (reveal.js)
	import('../admin.js').finally(() => { net.busy--; });
}
