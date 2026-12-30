// Corrections uniques : changements de données à faire UNE fois, après une mise à jour (réparer des données après un bug,
// reprendre une ancienne valeur dans une nouvelle colonne…). Une fois hébergé par Eternaltwin, on ne peut plus lancer de script
// sur le serveur : une correction s'écrit ici et part avec la mise à jour. Au démarrage suivant, le serveur fait, dans l'ordre,
// celles qui n'ont pas encore réussi, et le note dans la table once_tasks. L'onglet « Serveur » du panneau admin montre leur état.
//
// Pour en ajouter une : un objet à la FIN de la liste, avec
//   id    : unique et définitif, daté (« 2027-01-15-coffres-en-double ») : c'est lui qui dit si elle a déjà été faite ;
//   label : ce qu'elle fait, en une phrase (affiché dans le panneau) ;
//   run   : async db => résumé (texte affiché dans le panneau), avec db.q / db.all / db.val comme ailleurs ;
//   tx    : false pour une correction longue, par paquets, hors transaction (par défaut : tout ou rien, dans une transaction).
// Une correction en échec est annulée (sauf tx: false), notée avec son erreur, et réessayée au démarrage suivant ; les suivantes
// attendent, car elles peuvent dépendre d'elle. Ne jamais modifier ni retirer une correction déjà publiée : en ajouter une autre.
// Les joueurs peuvent jouer pendant ce temps : pour une grosse correction, mettre le jeu en maintenance avant la mise à jour.
//
// Exemple :
//   { id: '2027-01-15-jetons-negatifs', label: 'Remet à zéro les porte-monnaie passés sous zéro',
//     run: async db => `${(await db.q('UPDATE players SET tokens = 0 WHERE tokens < 0')).rowCount} joueur(s) corrigé(s)` },
import { Db } from '../core/db.mjs';

export const TASKS = [
	// zones louées avant les trois niveaux de confidentialité : cochées « secrètes », elles étaient cachées de la fiche ET de la carte.
	// Elles gardent cette promesse (niveau 2) ; ensuite 1 veut dire « invisible sur le profil » et n'est plus jamais converti
	{ id: '2026-12-29-zones-secretes-niveau-2', label: 'Zones louées déjà secrètes : « Invisible partout »',
		run: async db => `${(await db.q('UPDATE rentals SET secret = 2 WHERE secret = 1')).rowCount} zone(s)` },
];

// au démarrage (index.mjs), après la vérification du schéma
export async function runOnceTasks() {
	if (!TASKS.length) return;
	const db = new Db();
	try {
		const done = new Set((await db.all('SELECT id FROM once_tasks WHERE ok = 1')).map(r => r.id));
		for (const t of TASKS) {
			if (done.has(t.id)) continue;
			const t0 = Date.now();
			let result, error = null;
			try {
				if (t.tx !== false) await db.begin();
				result = String((await t.run(db)) ?? '').slice(0, 2000);
				if (t.tx !== false) await db.commit();
			} catch (e) {
				error = e;
				await db.release();   // transaction annulée
			}
			const ms = Date.now() - t0;
			await db.q(`INSERT INTO once_tasks (id, label, ok, at, ms, result, tries) VALUES (?, ?, ?, ?, ?, ?, 1)
				ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, ok = EXCLUDED.ok, at = EXCLUDED.at, ms = EXCLUDED.ms,
				result = EXCLUDED.result, tries = once_tasks.tries + 1`,
				[t.id, String(t.label ?? ''), error ? 0 : 1, Date.now(), ms, error ? String(error?.message || error).slice(0, 2000) : result]);
			if (error) {
				console.error(`Kube : correction « ${t.id} » en échec (réessayée au prochain démarrage) :`, error?.stack || error);
				break;
			}
			console.log(`Kube : correction « ${t.id} » faite en ${ms} ms${result ? ` : ${result}` : ''}`);
		}
	} finally { await db.release(); }
}

// onglet Serveur : les corrections du code, dans l'ordre, avec leur état (et celles faites autrefois mais retirées du code)
export async function onceTasksStatus(db) {
	const rows = await db.all('SELECT id, label, ok, at, ms, result, tries FROM once_tasks');
	const byId = new Map(rows.map(r => [r.id, r]));
	const out = TASKS.map(t => {
		const r = byId.get(t.id);
		byId.delete(t.id);
		return { id: t.id, label: t.label ?? '', state: !r ? 'attente' : r.ok ? 'faite' : 'echec', at: r ? Number(r.at) : null, ms: r?.ms ?? null, result: r?.result ?? '', tries: r?.tries ?? 0 };
	});
	for (const r of byId.values()) out.push({ id: r.id, label: r.label, state: r.ok ? 'faite' : 'echec', at: Number(r.at), ms: r.ms, result: r.result, tries: r.tries, gone: true });
	return out;
}
