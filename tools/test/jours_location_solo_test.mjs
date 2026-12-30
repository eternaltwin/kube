// « Jours de location » du jeu solo (src/js/rentdays.js) : mêmes règles que le serveur (tools/test/delouer_test.mjs), dans la sauvegarde.
// usage : node tools/test/jours_location_solo_test.mjs
import { soloOld, soloRent, newDays } from '../../src/js/rentdays.js';
let fails = 0;
const ok = (got, want, what) => { console.log((got === want ? 'OK   ' : 'RATÉ ') + what + (got === want ? '' : ` -> ${got} au lieu de ${want}`)); if (got !== want) fails++; };
const DAY = 86400000, real = Date.now, t0 = new Date(2027, 0, 10, 12).getTime();
let now = t0;
Date.now = () => now;
const K = '3,4', fresh = () => { now = t0; return { rentals: {} }; };
const rent = (s, n, exile) => {   // comme louer.js et game.js
	const old = s.rentals[K], active = !!old && old.until > now, r = active ? old : { name: '' };
	const d = soloRent(s, K, r, active, n, exile);
	r.until = Math.max(now, r.until || 0) + n * DAY; if (exile) r.exile = true;
	s.rentals[K] = r;
	return d;
};
const end = s => { soloOld(s, K, s.rentals[K]); delete s.rentals[K]; };
let s = fresh(); ok(rent(s, 7), 7, '7 jours'); end(s); ok(rent(s, 7), 0, 'déloue, reloue 7 jours');
s = fresh(); rent(s, 7); end(s); now += 4 * DAY; ok(rent(s, 7), 4, 'reloue 4 jours plus tard');
s = fresh(); rent(s, 7); end(s); ok(rent(s, 30), 23, 'reloue 30 jours'); ok(rent(s, 7), 7, 'prolonge de 7 jours');
s = fresh(); s.rentals[K] = { until: now + 5 * DAY }; end(s); ok(rent(s, 7), 2, 'location d\'avant la règle : 5 jours déjà comptés');
s = fresh(); ok(rent(s, 100, true), 0, 'exil'); ok(rent(s, 7), 7, 'exil prolongé'); end(s); ok(rent(s, 30), 30, 'exil déloué, reloué 30 jours');
s = fresh(); rent(s, 7); now += 8 * DAY; ok(rent(s, 7), 7, 'relouée après la fin'); ok(s.rentLog[K].length, 1, 'périodes passées oubliées');
ok(newDays(0, 10, [[8, 20], [2, 4], [3, 5]]), 5, 'périodes mélangées');
Date.now = real;
console.log(fails ? `${fails} essai(s) raté(s)` : 'tout est bon');
process.exit(fails ? 1 : 0);
