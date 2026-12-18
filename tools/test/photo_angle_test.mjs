// Essai : une photo prise après de nombreux tours sur soi-même (angle du jeu bien au-delà de ±100) garde sa caméra (2026-12-18,
// photos honnêtes retenues « envoyée sans sa caméra »). Sans base ni serveur.
// usage : node tools/test/photo_angle_test.mjs
import { parseShot } from '../../server/game/photoverif.mjs';
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const shot = a => parseShot({ x: -32000.5, y: 32000.5, z: 12.4, a, p: 0.3, fov: 0, fx: 1 });
for (const [a, want] of [[1, 1], [150, 150 % (2 * Math.PI)], [-150, 2 * Math.PI - (150 % (2 * Math.PI))], [1e6, 1e6 % (2 * Math.PI)]]) {
	const s = shot(a);
	ok(s && Math.abs(s.a - want) < 1e-9 && s.a >= 0 && s.a < 2 * Math.PI, `angle ${a} : caméra gardée, ramenée à ${want.toFixed(3)}`, s && s.a);
}
ok(shot(NaN) === null && shot(Infinity) === null && shot('3') === null, 'angle invalide : refusé');
console.log(fails ? `${fails} RATÉ(S)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
