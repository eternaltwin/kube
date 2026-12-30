// Historique des locations (table rent_history) : une ligne par location ou prolongation, au nom de celui qui l'a payée. Il sert à compter les
// « Jours de location » des récompenses (players.st_rent) : jours civils de Paris, de minuit à minuit, chacun une seule fois par joueur et par
// zone (src/js/rentdays.js). Jamais envoyé aux joueurs. À appeler sous lockWorld.
import { parisDay, time, tsSec } from '../core/values.mjs';
import { newDays } from '../../src/js/rentdays.js';

// numéro du jour (heure de Paris) d'un instant ; le jour en cours n'est pas écoulé : une location qui commence aujourd'hui le compte
export const rentDay = (sec = time()) => Date.parse(parisDay(sec) + 'T00:00:00Z') / 86400000;
// fin prévue d'une location en cours (ligne de rentals), en jour. Elle est tenue en jours (end_day) et pas lue dans until : 7 jours de
// 86400 s finissent un jour civil trop tôt ou trop tard quand l'heure change entre les deux
const endDay = r => r.end_day ?? rentDay(tsSec(r.until));

const add = (ctx, pid, r, from, to, days) => ctx.db.q('INSERT INTO rent_history (player_id, zx, zy, start_day, end_day, days) VALUES (?, ?, ?, ?, ?, ?)', [pid, r.zx, r.zy, from, to, days]);

// location en cours d'avant l'historique (end_day NULL) : ses jours restants ont été comptés quand elle a été payée (sauf un exil). À noter
// avant tout ce qui la change ou l'arrête
export async function rentKeep(ctx, r) {
	if (!r || r.end_day !== null || tsSec(r.until) <= time()) return;
	const from = rentDay(), to = endDay(r);
	await add(ctx, r.player_id, r, from, to, r.exile ? 0 : Math.max(0, to - from));
	await ctx.db.q('UPDATE rentals SET end_day = ? WHERE zx = ? AND zy = ?', [to, r.zx, r.zy]);
	r.end_day = to;
}
// location (cur null) ou prolongation (cur : location en cours) de days jours, payée par pid ; free : ne compte pas (exil, cadeau d'un admin).
// Renvoie la nouvelle fin prévue et les jours à compter
export async function rentSpan(ctx, pid, zx, zy, cur, days, free = false) {
	await rentKeep(ctx, cur);
	const from = cur ? endDay(cur) : rentDay(), to = from + days;
	const n = free ? 0 : newDays(from, to, await ctx.db.rows('SELECT start_day, end_day FROM rent_history WHERE player_id = ? AND zx = ? AND zy = ? AND days > 0 AND end_day > ?', [pid, zx, zy, from]));
	await add(ctx, pid, { zx, zy }, from, to, n);
	return { end: to, days: n };
}
// location arrêtée avant sa fin (délouée, terminée ou donnée par un admin)
export async function rentClose(ctx, r) {
	await rentKeep(ctx, r);
	await ctx.db.q('UPDATE rent_history SET ended_at = CURRENT_TIMESTAMP WHERE zx = ? AND zy = ? AND ended_at IS NULL AND end_day >= ?', [r.zx, r.zy, rentDay()]);
}
