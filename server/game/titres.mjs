// Titres des joueurs : gagnés à un palier d'un compteur (les mêmes que ceux des récompenses). La liste se règle dans l'admin (onglet Titres,
// réglage « titles ») ; sans réglage, TITLES. Gagné, un titre le reste, même si l'admin remonte son palier (players.titles_won).
// Quatre viennent des succès de Kube sur Twinoid (WebGamesArchives, TwinoidGoals/muxxu_kube/fr/goals.xml, mêmes seuils) : le même succès
// de l'ancien Kube les donne aussi, une fois ses stats récupérées (game/twinoid.mjs).
// Sur Ma page, le joueur choisit un titre et, s'il veut, une icône parmi celles de ses récompenses. Affichés au-dessus de son pseudo sur
// sa fiche, dans les forums et les commentaires des photos. title_key et title_icon sont vérifiés quand ils sont écrits.
import { randomBytes } from 'node:crypto';
import { fail } from '../core/context.mjs';
import { jdec, jenc, vals, obj, isObj } from '../core/values.mjs';
import { cleanText } from './insultes.mjs';
import { REWARDS, rewardKey } from './constants.mjs';
import { setting, setSetting } from './settings.mjs';
import { needMember, lockMe, rewardStats } from './players.mjs';

// compteurs à choisir dans l'admin (rewardStats, players.mjs)
export const TITLE_STATS = {
	discovered: 'Zones découvertes', found: 'Kubes découverts', edits: 'Kubes pris/posés', chests: 'Coffres ouverts', megakubes: 'Mégakubes transmutés',
	photos: 'Photos enregistrées', rentDays: 'Jours de location', teleports: 'Téléportations', distance: 'Kubes parcourus', playTime: 'Minutes de jeu',
	drowned: 'Morts par noyade', waters: 'Eau Vitale bue', posts: 'Messages au forum', sold: 'Jetons gagnés en ventes', exiles: 'Exils', beton: 'Kubes béton posés',
};
// [clé, titre, compteur, palier, succès de Twinoid]
const TITLES = [
	['touriste', 'Touriste', 'discovered', 25], ['explorateur', 'Explorateur', 'discovered', 250], ['globekubeur', 'Globe-kubeur', 'discovered', 2500], ['cartographe', 'Cartographe', 'discovered', 25000, 'zones_3'],
	['curieux', 'Curieux', 'found', 20], ['collec', 'Collectionneur', 'found', 40], ['kubes', 'kubes', 'found', 60, 'kubes_2'], ['encyclokube', 'Encyclokube', 'found', 76],
	['apprenti', 'Apprenti maçon', 'edits', 500], ['macon', 'Maçon', 'edits', 5000], ['maitre', 'Maître d\'œuvre', 'edits', 50000], ['architecte', 'Architecte', 'edits', 500000, 'action_3'],
	['fouineur', 'Fouineur', 'chests', 20], ['crocheteur', 'Crocheteur', 'chests', 500], ['pilleur', 'Pilleur de coffres', 'chests', 5000],
	['alchimiste', 'Alchimiste', 'megakubes', 10], ['megalo', 'Mégalokube', 'megakubes', 250], ['megakubiste', 'Mégakubiste', 'megakubes', 2500],
	['photographe', 'Photographe', 'photos', 10], ['paparazzi', 'Paparazzi', 'photos', 100],
	['locataire', 'Locataire modèle', 'rentDays', 100], ['chatelain', 'Châtelain', 'rentDays', 1000], ['baron', 'Baron de l\'immobilier', 'rentDays', 10000],
	['courantdair', 'Courant d\'air', 'teleports', 100], ['passemuraille', 'Passe-muraille', 'teleports', 1000],
	['randonneur', 'Randonneur', 'distance', 100000], ['marathonien', 'Marathonien', 'distance', 1000000], ['forrest', 'Forrest Kube', 'distance', 10000000],
	['habitue', 'Habitué', 'playTime', 300], ['insomniaque', 'Insomniaque', 'playTime', 3000], ['meubles', 'Fait partie des kubes', 'playTime', 30000],
	['nage', 'Nage comme un kube', 'drowned', 1], ['sousmarin', 'Sous-marin', 'drowned', 100], ['poissons', 'Nourriture à poissons', 'drowned', 500],
	['buveur', 'Buveur', 'waters', 100, 'water_0'], ['fontaine', 'Pilier de fontaine', 'waters', 1000], ['eponge', 'Éponge', 'waters', 10000],
	['bavard', 'Bavard', 'posts', 20], ['moulin', 'Moulin à paroles', 'posts', 500], ['plume', 'Plume du forum', 'posts', 2000],
	['marchand', 'Marchand', 'sold', 1000], ['negociant', 'Négociant', 'sold', 10000], ['magnat', 'Magnat du kube', 'sold', 50000],
	['ermite', 'Ermite', 'exiles', 1], ['radars', 'Disparu des radars', 'exiles', 10],
	['betonneur', 'Bétonneur', 'beton', 100], ['betonarme', 'Béton armé', 'beton', 5000],
].map(([k, name, stat, n, gain]) => ({ k, name, stat, n, ...(gain ? { gain } : {}) }));
const MAX = 300, NAME_MAX = 25;

const titlesList = async ctx => { const set = await setting(ctx, 'titles', null); return Array.isArray(set) ? set.filter(isObj) : TITLES; };
// ce qui s'affiche avec un joueur : fonction qui donne { title, titleIcon } pour sa ligne (title_key, title_icon), ou {} s'il n'en montre pas.
// titleIcon : la récompense dont c'est l'icône (src/js/save.js, titleLine)
export async function titleOf(ctx) {
	const names = new Map((await titlesList(ctx)).map(t => [t.k, t.name]));
	return p => names.has(p?.title_key) ? { title: names.get(p.title_key), ...(p.title_icon ? { titleIcon: p.title_icon } : {}) } : {};
}

const paidOf = p => vals(jdec(p.rewards_paid ?? null, []));
// titres débloqués (stats : ses compteurs) : gagnés avant, palier atteint, récompense du même palier, ou succès de Twinoid
async function unlocked(ctx, p, stats) {
	const paid = paidOf(p), won = vals(jdec(p.titles_won ?? null, [])), old = vals(obj(jdec(p.twinoid ?? null, {})).gains);
	const rewards = new Set(REWARDS.filter(r => paid.includes(rewardKey(r))).map(r => `${r[0]}:${r[1]}`));
	return (await titlesList(ctx)).filter(t => won.includes(t.k) || stats[t.stat] >= t.n || rewards.has(`${t.stat}:${t.n}`) || (t.gain && old.includes(t.gain)));
}
// titres débloqués et choix du joueur, pour Ma page (les icônes : ses récompenses)
export async function titlesOut(ctx, p, stats = null) {
	return { title: p.title_key ?? '', titleIcon: p.title_icon ?? '', titles: (await unlocked(ctx, p, stats ?? await rewardStats(ctx, p))).map(({ k, name }) => ({ k, name })) };
}
// paliers atteints, notés pour toujours (à chaque sauvegarde, avec les récompenses) ; renvoie les noms des nouveaux
export async function titlesWin(ctx, p, stats) {
	const won = vals(jdec(p.titles_won ?? null, [])), add = (await titlesList(ctx)).filter(t => !won.includes(t.k) && stats[t.stat] >= t.n);
	if (add.length) await ctx.db.q('UPDATE players SET titles_won = ? WHERE id = ?', [jenc([...won, ...add.map(t => t.k)]), p.id]);
	return add.map(t => t.name);
}

// choisir son titre (k ; vide : aucun) et son icône (icon : clé d'une de ses récompenses ; vide : aucune) ; absent : inchangé
export async function titleSet(ctx) {
	const me = await lockMe(ctx, await needMember(ctx, 'choisir un titre.'));
	const k = 'k' in ctx.in ? ctx.str('k', 16) : me.title_key ?? '', icon = 'icon' in ctx.in ? ctx.str('icon', 24) : me.title_icon ?? '';
	const stats = await rewardStats(ctx, me);
	if ('k' in ctx.in && k !== '' && !(await unlocked(ctx, me, stats)).some(t => t.k === k)) fail('Vous n\'avez pas débloqué ce titre.');
	if (icon !== '' && !paidOf(me).includes(icon)) fail('Vous n\'avez pas gagné cette icône.');
	await ctx.db.q('UPDATE players SET title_key = ?, title_icon = ? WHERE id = ?', [k || null, icon || null, me.id]);
	return { ok: true, ...await titlesOut(ctx, { ...me, title_key: k, title_icon: icon }, stats) };
}
// stats de Twinoid relues ou retirées : un titre qui ne venait que d'elles ne s'affiche plus
export async function titleCheck(ctx, me) {
	const p = await lockMe(ctx, me);
	if (p?.title_key && !(await unlocked(ctx, p, await rewardStats(ctx, p))).some(t => t.k === p.title_key)) await ctx.db.q('UPDATE players SET title_key = NULL WHERE id = ?', [p.id]);
}

// ------------------------------------------------------------------ onglet « Titres » de l'admin
export async function adminTitles(ctx) {
	const used = Object.fromEntries((await ctx.db.all('SELECT title_key AS k, COUNT(*) AS n FROM players WHERE title_key IS NOT NULL GROUP BY title_key')).map(r => [r.k, Number(r.n)]));
	return { list: (await titlesList(ctx)).map(t => ({ ...t, used: used[t.k] ?? 0 })), defaults: TITLES, stats: TITLE_STATS };
}
// toute la liste, dans l'ordre d'affichage. Un titre garde sa clé (k) quand on le renomme : ceux qui le portent suivent ; sans clé connue :
// un nouveau. Supprimé, il ne s'affiche plus chez personne
export async function adminTitlesSet(ctx) {
	const known = new Map([...TITLES, ...await titlesList(ctx)].map(t => [t.k, t])), out = [], names = new Set(), keys = new Set();
	if (!Array.isArray(ctx.in.list)) fail('Liste de titres invalide.');
	if (ctx.in.list.length > MAX) fail(`${MAX} titres au plus.`);
	for (const t of ctx.in.list) {
		const name = cleanText(String(t?.name ?? '')).trim(), n = Number(t?.n), low = name.toLowerCase();
		if (name.length < 2 || name.length > NAME_MAX) fail(`Un titre a de 2 à ${NAME_MAX} caractères${name ? ` (« ${name.slice(0, 40)} »)` : ''}.`);
		if (names.has(low)) fail(`Le titre « ${name} » est deux fois dans la liste.`);
		if (!Object.hasOwn(TITLE_STATS, String(t.stat))) fail(`« ${name} » : compteur inconnu.`);
		if (!Number.isInteger(n) || n < 1 || n > 1e9) fail(`« ${name} » : le palier est un nombre entier, 1 au moins.`);
		const old = known.get(String(t.k ?? '')), k = old && !keys.has(old.k) ? old.k : 't' + randomBytes(6).toString('hex');
		names.add(low); keys.add(k);
		out.push({ k, name, stat: t.stat, n, ...(old?.gain && old.k === k ? { gain: old.gain } : {}) });
	}
	await setSetting(ctx, 'titles', out);
	return { ok: true, ...await adminTitles(ctx) };
}
