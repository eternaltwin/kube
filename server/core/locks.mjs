// Verrous nommés, en mémoire (un seul processus sert le jeu) : les requêtes qui touchent au même joueur ou au monde partagé
// passent l'une après l'autre, dans l'ordre d'arrivée. Une requête qui attend ne tient ni processus ni connexion à la base.
// (Ordre toujours le même : joueur puis monde ; jamais l'inverse, donc pas d'attente sans fin entre deux requêtes.)
const locks = new Map();   // nom -> file d'attente (le premier tient le verrou)

export const isLocked = name => locks.has(name);
// true si le verrou est pris, false s'il est toujours tenu par un autre après waitMs
export function acquire(name, waitMs = 10000) {
	const q = locks.get(name);
	if (!q) { locks.set(name, []); return Promise.resolve(true); }
	return new Promise(resolve => {
		const w = { resolve, timer: null };
		w.timer = setTimeout(() => { q.splice(q.indexOf(w), 1); resolve(false); }, waitMs);
		q.push(w);
	});
}
export function release(name) {
	const q = locks.get(name);
	if (!q) return;
	const w = q.shift();
	if (!w) { locks.delete(name); return; }
	clearTimeout(w.timer);
	w.resolve(true);
}
