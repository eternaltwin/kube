// Essai de l'aperçu d'un message (src/js/save.js previewPost) : même HTML que le message publié (formatPost), tirages remplacés par
// « ? » pour chaque code que le serveur tire (server/game/jeux.mjs rollGames), ceux déjà faits gardés en modifiant. Sans serveur ni base.
// usage : node tools/test/apercu_test.mjs
import { rollGames } from '../../server/game/jeux.mjs';
// save.js est écrit pour le navigateur : juste de quoi le charger ici
globalThis.document = { baseURI: 'http://localhost/kube/', addEventListener() { } };
globalThis.localStorage = { getItem: () => null, setItem() { } };
const { formatPost, previewPost, GAMES } = await import('../../src/js/save.js');
const { net } = await import('../../src/js/net.js');
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const blind = h => h.replace(/(<span class="fgame"[^>]*>)[^<]*/g, '$1?');   // résultats effacés
const same = (t, before = '') => {
	const pub = blind(formatPost(rollGames(t, before).trim(), true, true, true)), pre = blind(previewPost(t, true, true, true, before));
	ok(pub === pre, `aperçu = publié : ${JSON.stringify(t)}`, { pub, pre });
};
net.online = true;
same('  ## Titre :)\n**g** //i// __s__ ~~b~~ ||c :)||\n> cit\n> > deux\n\nhttps://a.fr/:D {r=chests:20} {photo=3} @abc :jeton:  ');
for (const [c] of GAMES) same(c);
for (const c of ['{D6}', '{dice20}', '{de6}', '{w100}', '{rps}', '{Coin}', '{letter}', '{karte}', '{vocal}', '{d7}', '{d6=4}', '{D6=4}', '{pf=}', '{truc}', '{photo}', '{d6 }', '{pfc3}']) same(c);
ok(previewPost('{d6=6}', true).includes('>?<'), 'résultat écrit à la main : « ? »');
const kept = previewPost('{d6=6} {d6=6} {d8=1}', true, true, true, 'avant {d6=6}');
ok((kept.match(/>6</g) || []).length === 1 && (kept.match(/>\?</g) || []).length === 2, 'en modifiant : seul le résultat déjà là reste', kept);
net.online = false;
ok(previewPost('{d6}', true) === '{d6}', 'solo : pas de tirage, le code reste écrit', previewPost('{d6}', true));
console.log(fails ? `${fails} échec(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
