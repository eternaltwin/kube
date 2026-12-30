// Petits jeux des forums, comme sur Hordes : {d6}, {lettre}, {pfc}, {pf}, {carte}... Le tirage est fait ici, par le serveur, quand
// le message est enregistré, et écrit dans le texte : {d6} devient {d6=4}. Un résultat tapé à la main ({d6=6}) est retiré puis
// tiré à nouveau ; en modifiant un message, on ne garde que les résultats qui y étaient déjà.
// Codes et résultats d'après MyHordes (reprise de Hordes par Eternaltwin) ; l'affichage est dans src/js/save.js (formatPost).
import { randomInt } from 'node:crypto';
import { REWARDS, rewardKey } from './constants.mjs';
import { jdec, vals } from '../core/values.mjs';

// Récompenses montrées dans un message : {r=chests:500} (forums, forums de zone, commentaires de photos). On ne garde que celles
// que l'auteur a débloquées (players.rewards_paid) et qui existent encore, 20 au plus ; l'affichage est dans src/js/save.js.
// Photos du site montrées en miniature : {photo=123}, 10 au plus.
const REWARD_KEYS = new Set(REWARDS.map(rewardKey));
export function rewardCodes(text, author) {
	const paid = new Set(vals(jdec(author?.rewards_paid ?? null, [])));
	let n = 0;
	let photos = 0;
	return String(text).replace(/\{r=([a-zA-Z]+:\d+)\}/g, (m, k) => REWARD_KEYS.has(k) && paid.has(k) && ++n <= 20 ? m : '')
		.replace(/\{photo=\d{1,9}\}/g, m => ++photos <= 10 ? m : '').trim();
}

const pick = s => s[randomInt(s.length)];
const COLORS = ['Trèfle', 'Pique', 'Cœur', 'Carreau'], HIGH = ['Valet', 'Dame', 'Roi', 'As'];
const ROLL = {
	lettre: () => pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
	consonne: () => pick('BCDFGHJKLMNPQRSTVWXZ'),
	voyelle: () => pick('AEIOUY'),
	pfc: () => pick(['Ciseaux', 'Pierre', 'Papier']),
	pf: () => pick(['Pile', 'Face']),
	carte: () => { const v = randomInt(13); return `${v < 9 ? v + 2 : HIGH[v - 9]} de ${pick(COLORS)}`; },
};
const NAMES = {
	letter: 'lettre', lettre: 'lettre', letra: 'lettre',
	consonant: 'consonne', consonne: 'consonne', consonante: 'consonne',
	vowel: 'voyelle', voyelle: 'voyelle', vocal: 'voyelle',
	pfc: 'pfc', rps: 'pfc', ssp: 'pfc', ppt: 'pfc',
	flip: 'pf', coin: 'pf', ht: 'pf', pf: 'pf', mw: 'pf', moneda: 'pf', zk: 'pf',
	carte: 'carte', card: 'carte', skat: 'carte', blatt: 'carte', carta: 'carte', karte: 'carte',
};
const DICE = ['dice', 'dc', 'de', 'des', 'd', 'w', 'dado'], SIDES = ['4', '6', '8', '10', '12', '20', '100'];
// lien [texte](https://adresse) d'un message (même règle que src/js/save.js MDLINK_RE)
export const MDLINK_RE = /\[([^\[\]\n]{1,200})\]\((https?:\/\/(?:[^\s<>"{}|()]|\([^\s<>"{}|()]*\))+)\)/gi;
// début d'un message, sans les codes de mise en forme, ni les récompenses (une photo devient « [photo] »), ni le contenu des spoilers (messagerie, notifications)
export function excerpt(text, max) {
	const t = String(text ?? '').replace(MDLINK_RE, '$1').replace(/\|\|[\s\S]+?\|\|/g, '[spoiler]').replace(/\{photo=\d+\}/g, '[photo]').replace(/\{r=[^}]*\}|\*\*|\/\/|~~|__|^> /gm, '').replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max) + '…' : t;
}
// nom canonique d'un code ({D6} -> d6, {rps} -> pfc), ou null
function kind(name, n) {
	name = name.toLowerCase();
	if (n !== undefined) return DICE.includes(name) && SIDES.includes(n) ? 'd' + n : null;
	return NAMES[name] || null;
}
const roll = k => k[0] === 'd' ? String(1 + randomInt(+k.slice(1))) : ROLL[k]();
const DONE = /\{(d(?:4|6|8|10|12|20|100)|lettre|consonne|voyelle|pfc|pf|carte)=([^{}\n]{0,20})\}/g;

// le texte contient-il un tirage (fait, ou code qui serait tiré) ? Un joueur ne peut ni modifier ni effacer un message qui a
// des tirages, ni en ajouter en modifiant : sinon il pourrait relancer jusqu'à avoir le résultat voulu (l'admin, lui, peut).
export function hasGames(text) {
	text = String(text);
	if (text.match(DONE)) return true;
	for (const m of text.matchAll(/\{([a-zA-Z]+)(\d+)?\}/g)) if (kind(m[1], m[2])) return true;
	return false;
}

// résultats rendus inoffensifs ({d6=4} -> [d6 : 4]) : texte venu d'ailleurs (écrit sur eternaltwin.org), dont les tirages ne
// sont pas ceux du serveur et ne doivent pas s'afficher comme tels
export const unrollGames = text => String(text).replace(DONE, (m, k, v) => `[${k} : ${v}]`);

// texte à enregistrer ; before : texte du message avant modification (ses résultats sont gardés)
export function rollGames(text, before = '') {
	const keep = new Map();
	for (const m of String(before).matchAll(DONE)) keep.set(m[0], (keep.get(m[0]) || 0) + 1);
	text = String(text).replace(/\u0000/g, '').replace(DONE, (m, k) => {
		if (keep.get(m)) { keep.set(m, keep.get(m) - 1); return m.replace('=', '\u0000'); }   // mis de côté le temps du tirage
		return `{${k}}`;
	});
	return text.replace(/\{([a-zA-Z]+)(\d+)?\}/g, (m, name, n) => {
		const k = kind(name, n);
		return k ? `{${k}=${roll(k)}}` : m;
	}).replace(/\u0000/g, '=');
}
