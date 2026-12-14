// fil à part qui construit les tronçons (chunkbuild.js) : ceux qui arrivent au loin en marchant, pour que leur construction
// ne fasse plus saccader le jeu sur un processeur lent (voir Renderer.update). Reçoit la copie de la zone (G) et les tables du
// rendu (T, une fois, puis à chaque changement) ; renvoie les sommets, envoyés à la carte graphique par le jeu (_finish).
import { buildChunk } from './chunkbuild.js';

let T = null;
const pack = b => ({ a: b.a.slice(0, b.n), n: b.n });   // (les tampons de chunkbuild.js servent à la construction suivante)
onmessage = e => {
	const m = e.data;
	if (m.T) T = m.T;
	if (!m.G) return;
	const o = buildChunk(m.G, { ...T, fx: m.fx, xray: m.xray });
	const r = { id: m.id, fx: m.fx, xray: m.xray, opaque: pack(o.opaque), alpha: pack(o.alpha), special: pack(o.special), ghost: o.ghost ? pack(o.ghost) : null,
		rO: o.rO, rA: o.rA, mirage: o.mirage };
	postMessage(r, [r.opaque.a.buffer, r.alpha.a.buffer, r.special.a.buffer, ...(r.ghost ? [r.ghost.a.buffer] : [])]);
};
