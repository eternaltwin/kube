// « Jours de location » (récompenses) : jours civils, de minuit à minuit, chacun compté une seule fois par joueur et par zone. Délouer puis
// relouer la même zone avant la fin prévue ne recompte donc pas les mêmes jours. newDays sert aussi au serveur (server/game/rentlog.mjs).
// Un jour est un numéro (jours depuis le 1er janvier 1970) ; une période [début, fin[ : la fin n'en fait pas partie.

// jours de [from, to[ qui ne sont dans aucune des périodes déjà comptées ([début, fin[, dans n'importe quel ordre)
export function newDays(from, to, spans) {
	let n = 0, cur = from;
	for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
		if (a >= to) break;
		n += Math.max(0, a - cur);
		cur = Math.max(cur, b);
	}
	return n + Math.max(0, to - cur);
}

// ------------------------------------------------------------------ jeu solo (sans serveur) : même règle, dans la sauvegarde
// s.rentLog : { « zx,zy » : [[début, fin], …] } ; r.endDay : fin prévue de la location (absente : louée avant cette règle)
const localDay = (ms = Date.now()) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000; };
const log = (s, key, span) => { const l = s.rentLog ??= {}; l[key] = [...(l[key] || []).filter(([, b]) => b > localDay()), span]; };
// location d'avant cette règle : ses jours restants ont déjà été comptés à la location (sauf un exil)
export function soloOld(s, key, r) {
	if (r.endDay !== undefined) return;
	r.endDay = localDay(r.until);
	if (!r.exile) log(s, key, [localDay(), r.endDay]);
}
// location ou prolongation (active : r est en cours, r.until pas encore changé) de days jours ; renvoie les jours à compter (exil : aucun)
export function soloRent(s, key, r, active, days, exile = false) {
	if (active) soloOld(s, key, r);
	const from = active ? r.endDay : localDay();
	r.endDay = from + days;
	if (exile) return 0;
	const n = newDays(from, r.endDay, s.rentLog?.[key] || []);
	log(s, key, [from, r.endDay]);
	return n;
}
