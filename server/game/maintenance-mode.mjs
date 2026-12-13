// Mode maintenance (panneau admin, onglet « Annonce et maintenance ») : tant qu'il est actif, seuls les administrateurs peuvent
// jouer et agir. Les autres ne gardent que « me » (pour afficher l'écran de maintenance) et la connexion, par laquelle un
// administrateur entre. Réglage « maintenance » : { text, at }, absent = jeu ouvert.
import { isObj } from '../core/values.mjs';
import { setting } from './settings.mjs';

export const MAINTENANCE_TEXT = 'Kube est en maintenance. Revenez dans un moment !';
export const MAINTENANCE_OPEN = new Set(['me', 'login', 'logout']);

export async function maintenanceGet(ctx) {
	const m = await setting(ctx, 'maintenance', null);
	return isObj(m) ? { text: String(m.text || MAINTENANCE_TEXT), at: Number(m.at) || 0 } : null;
}
