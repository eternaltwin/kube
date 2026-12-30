// Délouer une zone (rent_end), depuis sa page (louer) ou « Mes zones » (meszones) : le locataire seulement, après confirmation.
import { sitePopup, net, api } from './site.js';
import { loadState, saveState, applySync } from './save.js';
import { esc, dateTime } from './text.js';
import { soloOld } from './rentdays.js';

let busy = false;
// key : « zx,zy » ; r : la location ; done() : une fois la réponse arrivée, la page se redessine
export function askEnd(key, r, done) {
	const [zx, zy] = key.split(',');
	sitePopup(`<p><b>Délouer [${zx}][${zy}]${r.name ? ' ' + esc(r.name) : ''} ?</b></p>
		<p>La location, payée jusqu'au <b>${dateTime(r.until)}</b>, s'arrête <b>tout de suite</b> et <b>sans aucun remboursement</b>.</p>
		<p>Son nom, sa description et les droits donnés sont effacés. Vos kubes restent sur place, mais tout le monde pourra les prendre,
			construire ici et louer la zone. Vous ne pourrez plus y dormir.</p>
		<p>Vos « Jours de location » sont gardés, mais relouer cette zone avant la fin prévue ne recompte pas les mêmes jours.</p>
		<p><b>C'est définitif.</b></p>`, [['Délouer', () => { end(key, done); }], ['Annuler', null]]);
}
async function end(key, done) {
	if (busy) return;
	busy = true;
	const [zx, zy] = key.split(',').map(Number);
	try {
		if (net.logged) applySync(await api('rent_end', { zx, zy }));
		else {   // jeu solo
			const s = loadState();
			soloOld(s, key, s.rentals[key]);
			delete s.rentals[key];
			saveState(s);
		}
		sitePopup(`<p>La zone <b>[${zx}][${zy}]</b> n'est plus louée.</p>`);
	} catch (e) { sitePopup(`<p>${esc(e.message)}</p>`); }
	busy = false;
	done();
}
