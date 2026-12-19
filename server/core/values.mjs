// Lecture prudente des valeurs envoyées par le navigateur (corps JSON) et des colonnes de la base : nombres, textes, listes.
// Mêmes conversions que l'ancien serveur PHP ((int), (float), (string), empty, is_numeric...), pour que les mêmes requêtes
// donnent les mêmes réponses.

const NUM_RE = /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/;

// nombre à virgule (comme (float) : « 12abc » -> 12, texte illisible -> 0)
export function float(v) {
	if (typeof v === 'number') return v;
	if (typeof v === 'string') { const m = NUM_RE.exec(v); return m ? parseFloat(m[0]) : 0; }
	if (typeof v === 'boolean') return v ? 1 : 0;
	if (v === null || v === undefined) return 0;
	return isObj(v) && !empty(v) ? 1 : 0;
}
// nombre entier (comme (int) : tronqué vers zéro ; infini ou illisible -> 0)
export function int(v) {
	const f = float(v);
	return Number.isFinite(f) ? Math.trunc(f) || 0 : 0;
}
// texte (comme (string) : null -> '', true -> '1', false -> '' ; une liste ou un objet ne donne pas de texte)
export function str(v) {
	if (typeof v === 'string') return v;
	if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
	if (v === true) return '1';
	return '';
}
// vide, comme empty() : null, false, 0, '', '0', liste ou objet vide
export function empty(v) {
	if (v === null || v === undefined || v === false || v === 0 || v === '' || v === '0') return true;
	if (Array.isArray(v)) return v.length === 0;
	if (typeof v === 'object') { for (const _ in v) return false; return true; }
	return Number.isNaN(v);
}
// liste ou objet JSON (is_array de PHP)
export const isObj = v => v !== null && typeof v === 'object';
// valeurs d'une liste ou d'un objet, dans l'ordre (array_values)
export const vals = v => Array.isArray(v) ? v : isObj(v) ? Object.values(v) : [];
// objet JSON (pas une liste) ; une liste devient un objet à clés numériques, comme un tableau PHP
export const obj = v => Array.isArray(v) ? Object.assign({}, v) : isObj(v) ? v : {};
// nombre ou texte numérique (is_numeric)
export const isNumeric = v => typeof v === 'number' || (typeof v === 'string' && /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?[ \t\n\r\v\f]*$/.test(v));
// vrai / faux d'une valeur (comme (bool) en PHP : '0' est faux, un objet vide aussi)
export const bool = v => !empty(v);

// trim() de PHP : espaces, tabulations, retours à la ligne, NUL, tabulation verticale (pas les autres espaces Unicode)
export const trim = s => s.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');
// sous-chaîne en caractères (mb_substr), pas en unités UTF-16 : un emoji n'est jamais coupé en deux
export function mbSubstr(s, start, len) {
	let n = 0, i = 0;
	for (const ch of s) { if (n === start) break; i += ch.length; n++; }
	if (len === undefined) return s.slice(i);
	let j = i, k = 0;
	for (const ch of s.slice(i)) { if (k === len) break; j += ch.length; k++; }
	return s.slice(i, j);
}
export const mbLen = s => { let n = 0; for (const _ of s) n++; return n; };
// comparaison sans tenir compte des majuscules ASCII (strcasecmp de PHP : « É » et « é » restent différents)
export const sameName = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
	&& a.replace(/[A-Z]/g, c => c.toLowerCase()) === b.replace(/[A-Z]/g, c => c.toLowerCase());

// arrondi à d décimales, la moitié loin de zéro (round de PHP)
export function round(v, d = 0) {
	if (!Number.isFinite(v)) return v;
	const m = 10 ** d;
	const x = parseFloat((Math.abs(v) * m).toPrecision(15));   // 1.955 * 100 = 195.4999… -> 195.5, comme PHP
	return Math.sign(v) * Math.floor(x + 0.5) / m || 0;
}
// égalité « large » de deux valeurs JSON (== de PHP sur les nombres, les textes numériques, les listes et objets)
export function looseEq(a, b) {
	if (a === b) return true;
	if (a === undefined) a = null;
	if (b === undefined) b = null;
	if (isObj(a) || isObj(b)) {
		if (!isObj(a) || !isObj(b)) return a === null ? empty(b) : b === null ? empty(a) : false;
		const ka = Object.keys(a), kb = Object.keys(b);
		return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && looseEq(a[k], b[k]));
	}
	if (a === null || b === null) return !bool(a === null ? b : a);
	if (typeof a === 'boolean' || typeof b === 'boolean') return bool(a) === bool(b);
	if (isNumeric(a) && isNumeric(b)) return float(a) === float(b);
	return String(a) === String(b);
}

// JSON de la base : null ou illisible -> valeur par défaut
export function jdec(s, def = []) {
	if (s === null || s === undefined || s === '') return def;
	try { const v = JSON.parse(s); return v === null ? def : v; } catch { return def; }
}
export const jenc = v => JSON.stringify(v);
// même chose sans les caractères que la base refuse en lisant du JSON (caractère nul, moitié d'émoji) : la sauvegarde d'un seul joueur
// qui en contenait un faisait échouer le classement de tout le monde. « \\ » d'abord : une barre oblique écrite par le joueur reste
export const jencDb = v => JSON.stringify(v).replace(/\\\\|\\u(?:0000|d[89a-f][0-9a-f]{2})/g, m => m === '\\\\' ? m : '');

// dates de la base (TIMESTAMP en UTC, texte « 2026-12-03 10:00:00[.123] ») -> secondes Unix (entières, comme strtotime)
export const tsSec = dt => dt ? Math.floor(Date.parse(dt.replace(' ', 'T') + 'Z') / 1000) : null;
// -> millisecondes (dates envoyées au jeu)
export const ts = dt => dt ? tsSec(dt) * 1000 : null;
// -> secondes Unix précises (millisecondes comprises)
export const tsExact = dt => Date.parse(dt.replace(' ', 'T') + 'Z') / 1000;
export const time = () => Math.floor(Date.now() / 1000);
// « 2026-12-03 » d'un instant (secondes Unix), en UTC
export const ymd = sec => new Date(sec * 1000).toISOString().slice(0, 10);
// Le jour du jeu change à minuit heure de Paris (heure d'été comprise), pour tout le monde : énergie, bonus, limites du jour...
const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
export const parisDay = (sec = time()) => PARIS.format(new Date(sec * 1000));   // AAAA-MM-JJ
// décalage de Paris, au format de getTimezoneOffset (minutes, -60 l'hiver, -120 l'été)
export const parisTz = (sec = time()) => Math.round((Date.parse(new Date(sec * 1000).toLocaleString('en-US', { timeZone: 'Europe/Paris' }) + ' UTC') - Math.floor(sec) * 1000) / -60000);
// « 2026-12-03 10:00:00 » (UTC)
export const ymdhis = sec => new Date(sec * 1000).toISOString().slice(0, 19).replace('T', ' ');
// minuit heure de Paris du jour de sec, en « AAAA-MM-JJ HH:MM:SS » UTC (comme les dates de la base) : début du jour du jeu
export const parisDayStart = (sec = time()) => { const d0 = Date.parse(parisDay(sec) + 'T00:00:00Z') / 1000; return ymdhis(d0 + parisTz(d0) * 60); };
