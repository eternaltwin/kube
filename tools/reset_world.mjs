// Remet le monde en ligne à zéro, par exemple après avoir changé KUBE_WORLD_SECRET (le relief n'est plus le même).
// Sur le serveur, avec la même configuration que lui (.env ou variables d'environnement), SERVEUR ARRÊTÉ (il garde le terrain
// en mémoire et des joueurs écriraient dans l'ancien monde pendant le ménage) :
//   node tools/reset_world.mjs           -> montre ce qui serait fait
//   node tools/reset_world.mjs --go      -> le fait
// Gardé : comptes, jetons, objets, inventaires, kubes découverts (reconstitués AVANT d'effacer l'historique), photos, forum.
// Effacé : kubes posés / pris (world_edits, edit_log), positions et points de réveil (tout le monde repart d'une île de départ),
// zones découvertes par les Dolmens (elles étaient dans l'ancien monde), cache du monde (<KUBE_WORLD_CACHE>/u0/).
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from '../server/config.mjs';
import { jdec, jenc, isObj } from '../server/core/values.mjs';
import { foundGet } from '../server/game/anticheat.mjs';
import { fixState } from '../server/game/players.mjs';
import { DIR } from '../server/game/world.mjs';
import { flag, toolCtx, stop, run } from './lib/cli.mjs';

await run(async () => {
	const go = flag('--go');
	if (String(cfg('world_secret', '')) === '') stop('KUBE_WORLD_SECRET est vide : le nouveau monde serait public. Arrêt.');
	const ctx = toolCtx(), db = ctx.db;
	try {
		const [edits, logs] = await Promise.all([db.val('SELECT COUNT(*) FROM world_edits'), db.val('SELECT COUNT(*) FROM edit_log')]);
		console.log(`kubes modifiés : ${edits}, historique : ${logs}`);
		const players = await db.all('SELECT * FROM players ORDER BY id');
		for (const p of players) {
			const n = p.is_admin ? '-' : (await foundGet(ctx, p)).length;   // reconstitue les kubes découverts tant que l'historique existe
			console.log(`  ${p.pseudo.padEnd(20)} kubes découverts gardés : ${n}`);
		}
		let files = [];
		try { files = await fs.promises.readdir(DIR); } catch { }
		console.log(`${files.length} fichiers dans le cache du monde (${DIR})`);
		if (!go) { console.log('\nRien n\'a été changé. Arrêter le serveur, puis relancer avec --go pour remettre le monde à zéro.'); return; }

		await db.begin();
		await db.q('DELETE FROM world_edits');
		await db.q('DELETE FROM edit_log');
		for (const t of ['dolmen_moved', 'dolmen_megas', 'dolmen_mega_seen']) await db.q(`DELETE FROM ${t}`);
		await db.q('DELETE FROM zone_forums');   // les kubes Forum étaient dans l'ancien monde
		for (const p of players) {
			const s0 = jdec(p.state, {}), s = isObj(s0) && !Array.isArray(s0) ? s0 : {};
			for (const k of ['px', 'py', 'pz', 'dayStart', 'discovered']) delete s[k];
			await db.q('UPDATE players SET px = NULL, py = NULL, pz = NULL, pos_at = NULL, discovered = NULL, state = ? WHERE id = ?', [jenc(fixState(s)), p.id]);
		}
		await db.commit();
		let gone = 0;
		for (const f of files) { try { await fs.promises.unlink(path.join(DIR, f)); gone++; } catch { } }
		console.log(`Monde remis à zéro (${gone} fichiers du cache effacés). Le serveur peut redémarrer.`);
	} finally { await db.release(); }
});
