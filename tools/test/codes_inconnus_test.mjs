// Essai des codes entre accolades des messages (server/game/jeux.mjs) : un nom que tout objet JavaScript possède ({constructor}...)
// n'est pas un tirage ; les vrais codes se tirent toujours. Sans serveur ni base.
// usage : node tools/test/codes_inconnus_test.mjs
import { hasGames, rollGames } from '../../server/game/jeux.mjs';
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const essai = f => { try { return f(); } catch (e) { return String(e); } };

for (const t of ['{constructor}', '{Constructor}', '{toString}', '{valueOf}', '{hasOwnProperty}', '{__proto__}', '{constructor6}', '{inconnu}']) {
	const r = essai(() => rollGames(`a ${t} b`)), g = essai(() => hasGames(t));
	ok(r === `a ${t} b` && g === false, `${t} : laissé tel quel, pas un tirage`, [r, g]);
}
for (const [t, re] of [['{d6}', /^\{d6=[1-6]\}$/], ['{Pile} {pf}', /^\{Pile\} \{pf=(Pile|Face)\}$/], ['{carte}', /^\{carte=.+ de .+\}$/], ['{rps}', /^\{pfc=(Ciseaux|Pierre|Papier)\}$/]]) {
	const r = essai(() => rollGames(t));
	ok(re.test(r) && hasGames(t), `${t} : tiré`, r);
}
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
