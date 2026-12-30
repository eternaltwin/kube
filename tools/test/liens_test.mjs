// Essai des liens [texte](https://adresse) dans les messages : affichage (src/js/save.js formatPost), aller-retour avec le forum
// d'Eternaltwin (server/game/etforum.mjs), extraits et mentions. Sans serveur ni base.
// usage : node tools/test/liens_test.mjs
import { toMarktwin, fromHtml } from '../../server/game/etforum.mjs';
import { excerpt } from '../../server/game/jeux.mjs';
import { mentionNames } from '../../server/game/notifs.mjs';
// save.js est écrit pour le navigateur : juste de quoi le charger ici
globalThis.document = { baseURI: 'http://localhost/kube/', addEventListener() { } };
globalThis.localStorage = { getItem: () => null, setItem() { } };
const { formatPost } = await import('../../src/js/save.js');
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const same = (got, want, what) => ok(got === want, what, got);
const f = t => formatPost(t, true, true, true);
const A = (href, inner) => `<a class="flink" href="${href}" target="_blank" rel="noopener noreferrer nofollow ugc" title="${href}">${inner}</a>`;

same(f('[play](https://monlien.fr)'), A('https://monlien.fr', 'play'), 'lien simple');
same(f('a [x](http://a.fr/b) b.'), `a ${A('http://a.fr/b', 'x')} b.`, 'http, au milieu d\'une phrase');
same(f('([jeu](https://fr.wiki.org/Kube_(jeu)))'), `(${A('https://fr.wiki.org/Kube_(jeu)', 'jeu')})`, 'parenthèses dans l\'adresse');
same(f('**[a](https://a.fr/x__y__z//w)**'), `<strong>${A('https://a.fr/x__y__z//w', 'a')}</strong>`, 'dans du gras, adresse intacte');
same(f('[**g** //i// :)](https://a.fr/:D)'), A('https://a.fr/:D', '<strong>g</strong> <em>i</em> <img src="img/smile/smile.gif" alt=":)" class="smiley">'), 'gras, italique et smiley dans le texte');
same(f('**x [y** z](https://a.fr)'), `**x ${A('https://a.fr', 'y** z')}`, 'gras à cheval sur le lien : pas de balises croisées');
same(f('[a](https://a.fr?x=1&y=2)'), A('https://a.fr?x=1&amp;y=2', 'a'), '& échappé');
for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', '//a.fr', 'ftp://a.fr', '/reglages', ' https://a.fr', 'https://nodomaine'])
	ok(!/<a /.test(f(`[x](${bad})`)) || bad === ' https://a.fr', `pas de lien : ${bad}`, f(`[x](${bad})`));
for (const evil of ['[x](https://a.fr/"onmouseover="alert(1))', '[<img src=x onerror=alert(1)>](https://a.fr)', '["><script>alert(1)</script>](https://a.fr)', '[x](https://a.fr/<b>)',
	'[a](https://a.fr/\u0001\u00020\u0002)', '[\u00020\u0002](https://a.fr)', '[{photo=1}](https://a.fr)', '[[a](https://a.fr)](https://b.fr)', '[x](https://a.fr/\'onclick=\'x)', '||[a||b](https://a.fr)||', '[a](https://a.fr)](https://b.fr)']) {
	const h = f(evil), tags = h.match(/<[^>]*>/g) || [];
	let depth = 0, max = 0;
	for (const t of tags) { if (/^<a\s/.test(t)) max = Math.max(max, ++depth); if (t === '</a>') depth--; }
	ok(!/<script|<img src=x|<b>/.test(h) && tags.every(t => !/ on\w+=/.test(t.replace(/"[^"]*"/g, '""'))) && depth === 0 && max < 2 && !/[\u0001-\u0004]/.test(h), `sûr : ${JSON.stringify(evil)}`, h);
}
const shown = (t, host) => ok(f(t).includes(`<small class="fhost">(${host})</small>`), `vrai site montré : ${JSON.stringify(t)}`, f(t));
shown('[https://google.com](https://evil.fr/x)', 'evil.fr');
shown('[goo**gle.c**om](https://evil.fr)', 'evil.fr');
shown('[www.google。com](https://evil.fr)', 'evil.fr');
shown('[goo\u200bgle.com/compte](https://evil.fr)', 'evil.fr');
shown('[evil.fr ou google.com](https://evil.fr)', 'evil.fr');
shown('[clic](https://google.com@evil.fr/)', 'evil.fr');
shown('[xn](https://google.com@xn--ggle-0nda.com/)', 'xn--ggle-0nda.com');
ok(!f('[www.monlien.fr/x](https://monlien.fr/x)').includes('fhost'), 'même site : rien d\'ajouté');
ok(!f('[\u202emoc.elgoog](https://evil.fr)').includes('\u202e'), 'sens du texte non retourné');
ok(!/<a /.test(f('[\u200b](https:/x)')) && !f('[\u200b](https://a.fr)').includes('>\u200b<'), 'texte invisible : pas de lien caché');
same(formatPost('[x](https://a.fr)'), '[x](https://a.fr)', 'sans liens (chat, description de zone) : texte tel quel');
const t0 = Date.now(); f('['.repeat(2000)); f('[a](https://a.fr' + '('.repeat(2000)); f('[a](https://' + 'a.'.repeat(1000)); f('[' + 'a.'.repeat(99) + '](https://a.fr)'); f('[' + 'a'.repeat(199) + '](https://a.fr)');
ok(Date.now() - t0 < 300, 'pas de lenteur sur un texte piégé', Date.now() - t0);

// Eternaltwin : Marktwin a la même écriture, l'adresse s'y arrête à la première parenthèse fermante
same(toMarktwin('voir [play](https://a.fr/x_y_z) ici'), 'voir [play](https://a.fr/x_y_z) ici', 'envoi : lien gardé, adresse sans échappement');
same(toMarktwin('[j_e **u**](HTTPS://a.fr/K_(j))'), '[j\\_e **u**](https://a.fr/K_(j%29)', 'envoi : parenthèse, protocole en minuscules');
same(toMarktwin('[x](javascript:a)'), '\\[x](javascript:a)', 'envoi : pas un lien, crochet échappé');
same(fromHtml('<p>voir <a href="https://a.fr/?a=1&amp;b=2">pl<strong>ay</strong></a></p>'), 'voir [pl**ay**](https://a.fr/?a=1&b=2)', 'retour : lien gardé');
same(fromHtml('<a href="https://a.fr/K_(j)">k</a>'), '[k](https://a.fr/K_(j))', 'retour : parenthèses');
same(fromHtml('<a href="https://a.fr/K)">k</a>'), '[k](https://a.fr/K%29)', 'retour : parenthèse seule');
same(fromHtml('<a href="https://a.fr/">https://a.fr/</a>'), 'https://a.fr/', 'retour : adresse nue');
same(fromHtml('<a href="https://a.fr/">a [b]</a>'), 'a [b] (https://a.fr/)', 'retour : crochets dans le texte');
same(fromHtml('<a href="javascript:x">k</a>'), 'k', 'retour : autre protocole retiré');
same(excerpt('voir [play](https://a.fr/x) !', 70), 'voir play !', 'extrait : seulement le texte');
same(JSON.stringify(mentionNames('[@abc](https://a.fr/@def) @ghi')), '["ghi"]', 'mentions : pas celles d\'un lien');
console.log(fails ? `${fails} échec(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
