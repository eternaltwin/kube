// Montre Kwatch, mode « Temps réel » : la lumière suit l'heure réelle de Paris. Le soleil est placé à sa vraie position dans le
// ciel de Paris pour l'instant donné (calcul astronomique simplifié, à une fraction de degré près : lever, coucher, hauteur à midi
// selon la saison). L'heure d'été n'a pas à être traitée : on part de l'instant universel (Date.now()), l'heure de Paris n'est
// utile que pour l'afficher. Partagé par le jeu (renderer.js) et le serveur (game/temoin.mjs, photo témoin), qui refait la même
// lumière à partir de l'instant envoyé avec la photo.

// les trois éclairages fixes de la Montre (renderer.js, _luxParams ; TUNE_BASE) : base des couleurs du temps réel
const DAY = { sunCol: [2.3, 2.05, 1.75], amb: [0.28, 0.38, 0.62], top: [0.08, 0.24, 0.72], hor: [0.32, 0.5, 0.86], exp: 0.75, bExp: 0.8, bSun: 0.8 };
const DUSK = { sunCol: [1.75, 1.15, 0.72], amb: [0.3, 0.3, 0.48], top: [0.12, 0.12, 0.32], hor: [0.68, 0.46, 0.4], exp: 0.85, bExp: 0.8, bSun: 0.5 };
const NIGHT = { sunCol: [0.42, 0.55, 0.95], amb: [0.07, 0.1, 0.22], top: [0.004, 0.007, 0.03], hor: [0.03, 0.05, 0.13], exp: 1.9, bExp: 1, bSun: 0.5 };

export const PARIS = { lat: 48.8566, lon: 2.3522 };
const RAD = Math.PI / 180;

// position du soleil vue de Paris à l'instant ms (millisecondes depuis 1970, temps universel) : hauteur au-dessus de l'horizon
// et azimut compté depuis le nord vers l'est, en degrés
export function sunPos(ms, { lat, lon } = PARIS) {
	const d = ms / 86400000 + 2440587.5 - 2451545.0;   // jours depuis le 1er janvier 2000 à midi
	const g = (357.529 + 0.98560028 * d) * RAD;        // anomalie moyenne
	const q = 280.459 + 0.98564736 * d;                // longitude moyenne
	const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD;   // longitude vraie
	const e = (23.439 - 0.00000036 * d) * RAD;         // inclinaison de l'axe de la Terre
	const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
	const gmst = 18.697374558 + 24.06570982441908 * d;  // heure sidérale de Greenwich, en heures
	const H = ((gmst * 15 + lon) * RAD - ra), la = lat * RAD;   // angle horaire
	const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
	const az = Math.atan2(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.cos(H) * Math.sin(la));
	return { el: el / RAD, az: ((az / RAD) % 360 + 360) % 360, lon: L };
}

// position de la vraie lune vue de Paris à l'instant ms, et sa phase. Principaux termes de la théorie de la Lune (Meeus,
// « Astronomical Algorithms », chap. 47, tronqué) : à quelques dixièmes de degré près, parallaxe comprise (la Lune est assez
// proche pour paraître jusqu'à 1° plus bas que vue du centre de la Terre). el, az : hauteur et azimut en degrés comme sunPos ;
// k : part éclairée du disque (0 nouvelle lune, 1 pleine lune) ; dist : distance en km
export function moonPos(ms, { lat, lon } = PARIS) {
	const d = ms / 86400000 + 2440587.5 - 2451545.0, T = d / 36525, r = x => (x % 360) * RAD;
	const Lp = r(218.3164477 + 481267.88123421 * T);   // longitude moyenne
	const D = r(297.8501921 + 445267.1114034 * T);     // élongation moyenne
	const M = r(357.5291092 + 35999.0502909 * T);      // anomalie moyenne du Soleil
	const Mp = r(134.9633964 + 477198.8675055 * T);    // anomalie moyenne de la Lune
	const F = r(93.2720950 + 483202.0175233 * T);      // argument de latitude
	const S = Math.sin, C = Math.cos;
	const lonE = Lp + RAD * (6.288774 * S(Mp) + 1.274027 * S(2 * D - Mp) + 0.658314 * S(2 * D) + 0.213618 * S(2 * Mp) - 0.185116 * S(M)
		- 0.114332 * S(2 * F) + 0.058793 * S(2 * D - 2 * Mp) + 0.057066 * S(2 * D - M - Mp) + 0.053322 * S(2 * D + Mp) + 0.045758 * S(2 * D - M)
		- 0.040923 * S(M - Mp) - 0.034720 * S(D) - 0.030383 * S(M + Mp) + 0.015327 * S(2 * D - 2 * F) - 0.012528 * S(Mp + 2 * F)
		+ 0.010980 * S(Mp - 2 * F) + 0.010675 * S(4 * D - Mp) + 0.010034 * S(3 * Mp) + 0.008548 * S(4 * D - 2 * Mp));
	const latE = RAD * (5.128122 * S(F) + 0.280602 * S(Mp + F) + 0.277693 * S(Mp - F) + 0.173237 * S(2 * D - F) + 0.055413 * S(2 * D - F + Mp)
		+ 0.046271 * S(2 * D - F - Mp) + 0.032573 * S(2 * D + F) + 0.017198 * S(2 * Mp + F) + 0.009266 * S(2 * D + Mp - F) + 0.008822 * S(2 * Mp - F));
	const dist = 385000.56 - 20905.355 * C(Mp) - 3699.111 * C(2 * D - Mp) - 2955.968 * C(2 * D) - 569.925 * C(2 * Mp);
	const e = (23.439 - 0.00000036 * d) * RAD;
	const ra = Math.atan2(S(lonE) * C(e) - Math.tan(latE) * S(e), C(lonE)), dec = Math.asin(S(latE) * C(e) + C(latE) * S(e) * S(lonE));
	const gmst = 18.697374558 + 24.06570982441908 * d, H = (gmst * 15 + lon) * RAD - ra, la = lat * RAD;
	let el = Math.asin(S(la) * S(dec) + C(la) * C(dec) * C(H));
	el -= Math.asin(6378.14 / dist * C(el));   // parallaxe : vue de la surface de la Terre, pas de son centre
	const az = Math.atan2(-C(dec) * S(H), S(dec) * C(la) - C(dec) * C(H) * S(la));
	// phase : angle Soleil - Lune vu de la Terre (élongation) ; part éclairée (1 - cos)/2
	const psi = Math.acos(C(latE) * C(lonE - sunPos(ms).lon));
	return { el: el / RAD, az: ((az / RAD) % 360 + 360) % 360, k: (1 - C(psi)) / 2, dist };
}

const clamp01 = v => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mixv = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const mix = (a, b, t) => a + (b - a) * t;
const scale = (a, k) => a.map(v => v * k);

// Éclairage de la Montre à l'instant ms, au format de renderer.js (_luxParams) : az et el de l'astre dans le repère du jeu (x vers
// l'est, y vers le sud), couleurs, exposition, part de nuit (0 à 1). La lumière de base de chaque mode (TUNE_BASE) y est déjà
// comprise. Passage sans saut, selon la hauteur h du soleil :
//   h >= 12° : plein jour (le soleil à sa vraie place) ; de 12° à 1° : vers le crépuscule ;
//   de 1° à -12° : vers la nuit. Le soleil et la lune suivent leur vraie course, sans glisser le long de l'horizon : le soleil
//   descend jusqu'à l'horizon en s'éteignant (de 3,5° à 0,3°), la vraie lune (moonPos) prend sa place, encore éteinte, et
//   s'allume de -5° à -12° : quand l'un passe la main à l'autre, aucun n'éclaire, l'ombre ne saute pas. La lune éclaire selon sa
//   phase (rien à la nouvelle lune), seulement levée (de 0,3° à 4° elle s'allume, comme le soleil) ; elle n'est pas montrée de
//   jour (un seul astre éclaire le monde). Nuit sans lune : la lumière du ciel est un peu relevée pour que l'on y voie encore.
export function luxAt(ms) {
	const s = sunPos(ms), h = s.el;
	const D = { ...DAY, sunCol: scale(DAY.sunCol, DAY.bSun), exp: DAY.exp * DAY.bExp };
	const K = { ...DUSK, sunCol: scale(DUSK.sunCol, DUSK.bSun), exp: DUSK.exp * DUSK.bExp };
	const N = { ...NIGHT, sunCol: scale(NIGHT.sunCol, NIGHT.bSun), exp: NIGHT.exp * NIGHT.bExp };
	let amb, top, hor, exp, sunCol, night, azC, elD;
	if (h >= 1) {
		const t = smooth(1, 12, h);
		amb = mixv(K.amb, D.amb, t); top = mixv(K.top, D.top, t); hor = mixv(K.hor, D.hor, t);
		exp = mix(K.exp, D.exp, t); sunCol = mixv(K.sunCol, D.sunCol, t); night = 0;
		azC = s.az; elD = h; sunCol = scale(sunCol, smooth(0.3, 3.5, h));
	} else {
		const t = smooth(1, -12, h);
		amb = mixv(K.amb, N.amb, t); top = mixv(K.top, N.top, t); hor = mixv(K.hor, N.hor, t);
		exp = Math.exp(mix(Math.log(K.exp), Math.log(N.exp), t));
		night = smooth(-2, -10, h);
		if (h > -0.5) { sunCol = scale(K.sunCol, smooth(0.3, 3.5, h)); azC = s.az; elD = h; }
		else {
			const m = moonPos(ms), lit = smooth(-5, -12, h) * m.k * smooth(0.3, 4, m.el);
			sunCol = scale(N.sunCol, lit); azC = m.az; elD = m.el;
			amb = scale(amb, 1 + 0.35 * night * (1 - lit));   // nuit sans lune (ou lune couchée) : ciel un peu plus clair
		}
	}
	// la carte d'ombre a besoin d'un astre au-dessus de l'horizon : sous 0,3° (jusqu'à -0,5°), le soleil déjà éteint y reste
	// à 0,3° ; partout ailleurs, sa vraie hauteur
	const el = Math.max(elD, 0.3) * RAD, A = azC * RAD;
	// repère du jeu : x vers l'est, y vers le sud ; az du jeu : angle de la direction (cos az, sin az) dans le plan
	const az = Math.atan2(-Math.cos(A), Math.sin(A));
	return { az, el, sunCol, amb, top, hor, exp, night, sunEl: h, sunAz: s.az };
}

// heure de Paris lisible (« 14 h 05 »), heure d'été comprise
export function parisTime(ms) {
	try {
		const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
		const g = k => (p.find(x => x.type === k) || {}).value || '00';
		return `${+g('hour')} h ${g('minute')}`;
	} catch (e) { return ''; }
}
