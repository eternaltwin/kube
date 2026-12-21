// Ancien Kube de Twinoid, montré sur la fiche en souvenir (sans effet sur le jeu), d'après les archives publiques d'Eternaltwin :
// api/v1/users/<id> donne le compte Twinoid relié, api/v1/archive/twinoid/users/<id>/rewards/<site> ses stats et ses gains.
import { etwinCfg } from '../config.mjs';
import { jdec, jenc, str, int, isObj } from '../core/values.mjs';

const SITES = [18, 20];   // kube.muxxu.com, kube.en.muxxu.com
const TW_STATS = [
	['action', 'Kube pris/posés', 'pose1.png'], ['zones', 'Zones découvertes', 'map1.png'], ['chest', 'Coffres ouverts', 'play.gif'],
	['telep', 'Téléportations', 'home.gif'], ['build', 'Mégakubes transmutés', 'unlocked.gif'], ['photo', 'Photos enregistrées', 'photo.gif'],
	['swim', 'Morts par noyade', 'bouee.png'], ['dtc', 'DTC utilisés', null], ['kubes', 'Kubes découverts', 'decouverte1.png'],
	['lava', 'Morts par lave', null], ['days', 'Jours de location', 'locked.gif'], ['water', 'Eaux Vitales bues', null],
];
// gains : statistique, seuil, poids (49 en tout pour 1000 points), icône ou titre
const TW_GAINS = [
	['action_0', 'action', 500, 1, 'pose1.png'], ['action_1', 'action', 5000, 2.5, 'pose2.png'],
	['action_2', 'action', 50000, 5, 'pose3.png'], ['action_3', 'action', 500000, 7.5, null, 'Architecte'],
	['build_0', 'build', 10, 1, 'unlocked.gif'], ['chest_0', 'chest', 20, 2.5, 'play.gif'],
	['days_0', 'days', 100, 1, 'locked.gif'], ['kubes_0', 'kubes', 20, 1, 'decouverte1.png'],
	['kubes_1', 'kubes', 40, 2.5, 'decouverte2.png'], ['kubes_2', 'kubes', 60, 5, null, 'kubes'],
	['photo_0', 'photo', 10, 1, 'photo.gif'], ['swim_0', 'swim', 100, 1, 'bouee.png'],
	['telep_0', 'telep', 100, 1, 'home.gif'], ['water_0', 'water', 100, 1, null, 'Buveur'],
	['zones_0', 'zones', 25, 1, 'map1.png'], ['zones_1', 'zones', 250, 2.5, 'map2.png'],
	['zones_2', 'zones', 2500, 5, 'map3.png'], ['zones_3', 'zones', 25000, 7.5, null, 'Cartographe'],
];
const STAT_KEYS = new Set(TW_STATS.map(s => s[0])), GAIN_KEYS = new Set(TW_GAINS.map(g => g[0]));

// players.twinoid -> { name, points, stats, gains } pour la fiche, ou null
const statName = k => TW_STATS.find(s => s[0] === k)[1];
const twRead = v => { const t = jdec(v ?? null, null); return isObj(t) && isObj(t.stats) ? t : null; };
const gainsOf = t => TW_GAINS.filter(g => Array.isArray(t.gains) && t.gains.includes(g[0]));
const pointsOf = got => Math.round(got.reduce((n, g) => n + g[3], 0) * 1000 / 49);
export function twinoidOut(v) {
	const t = twRead(v);
	if (!t) return null;
	const got = gainsOf(t);
	return {
		name: str(t.name).slice(0, 40),
		points: pointsOf(got),
		stats: TW_STATS.filter(([k]) => Object.hasOwn(t.stats, k)).map(([k, label, icon]) => ({ label, icon, n: int(t.stats[k]) })),
		gains: got.map(([, k, n, , icon, title]) => ({ label: `${statName(k)} ×${n.toLocaleString('fr-FR')}`, ...(icon ? { icon } : { title }) })),
	};
}

// classement (profile.mjs) : { n: points, tie: compteurs dans l'ordre de Twinoid, pour départager les ex aequo }, ou null
export function twinoidRank(v) {
	const t = twRead(v);
	return t && { n: pointsOf(gainsOf(t)), tie: TW_STATS.map(([k]) => int(t.stats[k] ?? 0)) };
}

export class TwinoidError extends Error {
	constructor(code, msg) { super(msg); this.code = code; }
}
async function get(E, path) {
	let res;
	try {
		res = await fetch(E.api + path, { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { Accept: 'application/json' } });
	} catch (e) { throw new TwinoidError('down', 'Eternaltwin ne répond pas : réessayez dans un instant.'); }
	if (res.status === 404) return null;
	if (!res.ok) throw new TwinoidError('down', 'Eternaltwin ne répond pas : réessayez dans un instant.');
	try { return await res.json(); } catch (e) { throw new TwinoidError('down', 'Réponse illisible d\'Eternaltwin.'); }
}

// stats de Kube du compte Twinoid relié à ce compte Eternaltwin, en JSON pour players.twinoid
export async function twinoidFetch(etwinId) {
	const E = etwinCfg();
	if (!E) throw new TwinoidError('off', 'La connexion avec Eternaltwin n\'est pas active sur ce serveur.');
	const user = await get(E, `api/v1/users/${encodeURIComponent(etwinId)}`);
	const tw = user?.links?.twinoid?.current?.user;
	const id = str(tw?.id);
	if (!/^\d{1,12}$/.test(id))
		throw new TwinoidError('no_link', 'Votre compte Eternaltwin n\'est relié à aucun compte Twinoid. Reliez-le dans vos réglages sur eternaltwin.org, puis recommencez.');
	const name = str(tw?.display_name?.current?.value ?? tw?.display_name).slice(0, 40);
	for (const site of SITES) {
		const r = await get(E, `api/v1/archive/twinoid/users/${id}/rewards/${site}`);
		const stats = {};
		for (const s of Array.isArray(r?.stats) ? r.stats : []) if (STAT_KEYS.has(s?.stat_key)) stats[s.stat_key] = Math.max(0, int(s.score));
		if (!Object.keys(stats).length) continue;
		const gains = (Array.isArray(r?.rewards) ? r.rewards : []).map(g => str(g?.achievement_key).replace(/^\d+_/, '')).filter(k => GAIN_KEYS.has(k));
		return jenc({ id, name, site, stats, gains: [...new Set(gains)], at: Date.now() });
	}
	throw new TwinoidError('empty', `Les archives d'Eternaltwin n'ont aucune statistique de Kube pour votre compte Twinoid${name ? ` « ${name} »` : ''}.`);
}
