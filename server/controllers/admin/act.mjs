// Admin : actions sur un joueur (jetons, objets, kubes de l'inventaire, téléportation, énergie, rôle, bannissement, mot de passe, message, pseudo,
// avatar, suppression du compte). Ce que le jeu ouvert doit appliquer passe par players.pending (lu à sa prochaine sauvegarde).
import { fail } from '../../core/context.mjs';
import { jdec, jenc, int, isObj, vals, str, mbLen } from '../../core/values.mjs';
import { SHOP, POWER, PASS_MIN } from '../../game/constants.mjs';
import { lockMe, addTokens, hashPassword, itemsOut } from '../../game/players.mjs';
import { invGet, invPut, invOut } from '../../game/anticheat.mjs';
import { offersTrim } from '../../game/marche.mjs';
import { publish } from '../../realtime.mjs';
import { msgCreate } from '../../game/messages.mjs';
import { groupsForget } from '../../game/groupes.mjs';
import { dropPhotoFiles, dropAvatarFile } from '../../game/photos.mjs';

const PSEUDO_RE = /^[\p{L}\p{N}_-]{3,20}$/u;
// tables où le joueur a écrit : vidées à la suppression du compte
const OWN_TABLES = ['photos', 'photo_likes', 'photo_comments', 'forum_threads', 'forum_posts', 'zone_posts', 'chat_messages', 'rentals', 'wallet_history', 'cheat_log', 'dolmen_touched', 'notifs', 'msg_members', 'forum_reads', 'api_tokens', 'market_offers'];

export async function act(ctx, me) {
	const id = ctx.int('id');
	if (!(await ctx.db.val('SELECT 1 FROM players WHERE id = ?', [id]))) fail('Joueur introuvable.', 404);
	// relu sous le verrou du joueur : le jeu ouvert peut écrire pending, jetons ou objets au même moment
	const p = await lockMe(ctx, { id });
	if (!p) fail('Joueur introuvable.', 404);
	const pid = p.id, self = pid === me.id;
	const pending = vals(jdec(p.pending, []));
	switch (ctx.str('do', 20)) {
		case 'tokens': {
			const n = ctx.int('n');
			if (!n) fail('Nombre de jetons ?');
			await addTokens(ctx, pid, n, n > 0 ? 'Cadeau de l\'administration' : 'Retrait par l\'administration');
			break;
		}
		case 'item': {
			const key = ctx.str('key', 20), lv = ctx.int('level');
			if (!Object.hasOwn(SHOP, key)) fail('Objet inconnu.');
			const items = itemsOut(p);
			if (lv <= 0) delete items[key];
			else items[key] = Object.hasOwn(SHOP[key], 0) ? true : Math.min(lv, Math.max(...Object.keys(SHOP[key]).map(Number)));
			await ctx.db.q('UPDATE players SET items = ? WHERE id = ?', [jenc(items), pid]);
			pending.push({ type: 'items' });
			break;
		}
		case 'inv': {   // nombre d'un kube dans l'inventaire (0 : le retirer)
			const kube = ctx.int('kube'), n = ctx.int('n');
			if (kube < 1 || kube > 255) fail('Kube inconnu.');
			if (n < 0 || n > 9999) fail('Nombre : de 0 à 9999.');
			if (p.is_admin) {   // un admin garde l'inventaire de sa sauvegarde
				const s0 = jdec(p.state, {}), s = isObj(s0) && !Array.isArray(s0) ? s0 : {};
				const inv = isObj(s.inv) && !Array.isArray(s.inv) ? { ...s.inv } : {};
				if (n) inv[kube] = n; else delete inv[kube];
				s.inv = inv;
				await ctx.db.q('UPDATE players SET state = ? WHERE id = ?', [jenc(s), pid]);
				pending.push({ type: 'inv', inv: invOut(inv) });
			} else {
				const inv = await invGet(ctx, p);
				inv[kube] = n;
				await offersTrim(ctx, pid, kube, n);   // verrouillés par le Marché : jamais plus que l'inventaire
				await invPut(ctx, p, inv);
				pending.push({ type: 'inv' });   // le jeu ouvert reçoit l'inventaire du serveur à chaque sauvegarde
			}
			break;
		}
		case 'teleport': {
			const zx = ctx.int('zx'), zy = ctx.int('zy');
			pending.push({ type: 'teleport', zx, zy });
			await ctx.db.q('UPDATE players SET tp_grant = ? WHERE id = ?', [jenc([zx, zy]), pid]);   // l'anti-triche laissera passer ce saut
			// joueur hors ligne : on déplace aussi sa sauvegarde
			const s = jdec(p.state, null);
			if (isObj(s) && vals(s).length) {
				const o = Array.isArray(s) ? Object.assign({}, s) : s;
				o.px = zx * 32 + 16.5; o.py = zy * 32 + 16.5; o.pz = 31;
				await ctx.db.q('UPDATE players SET state = ?, px = ?, py = ? WHERE id = ?', [jenc(o), o.px, o.py, pid]);
			}
			break;
		}
		case 'energy':
			pending.push({ type: 'energy' });
			await ctx.db.q('UPDATE players SET power = ?, energy_used = 0 WHERE id = ?', [POWER, pid]);
			break;
		case 'admin':
			if (self) fail('Vous ne pouvez pas changer votre propre rôle.');
			await ctx.db.q('UPDATE players SET is_admin = ? WHERE id = ?', [ctx.int('on') ? 1 : 0, pid]);
			publish({ t: 'relog', pid });   // temps réel : les droits d'avant ne restent pas
			break;
		case 'ban': {
			if (self) fail('Vous ne pouvez pas vous bannir.');
			const on = ctx.int('on') ? 1 : 0;
			await ctx.db.q('UPDATE players SET banned = ?, sess_ver = sess_ver + 1 WHERE id = ?', [on, pid]);
			if (on) publish({ t: 'kick', pid });
			break;
		}
		case 'password': {
			const pass = str(ctx.in.pass);
			if (mbLen(pass) < PASS_MIN) fail(`${PASS_MIN} caractères minimum.`);
			await ctx.db.q('UPDATE players SET pass_hash = ?, sess_ver = sess_ver + 1 WHERE id = ?', [await hashPassword(pass), pid]);
			break;
		}
		case 'message': {   // messagerie : discussion « Message de l'administration », il peut répondre (l'admin reçoit la réponse) ;
			// un visiteur n'a pas de messagerie : message en jeu comme avant
			const text = ctx.str('text', 2000);
			if (!text) fail('Message vide.');
			if (self) fail('Vous ne pouvez pas vous écrire à vous-même.');
			if (p.is_guest) pending.push({ type: 'message', text: text.slice(0, 200) });
			else await msgCreate(ctx, me.id, [me.id, pid], ctx.str('subject', 60) || "Message de l'administration", text, 1);
			break;
		}
		case 'rename': {   // l'admin peut changer le pseudo (le joueur, lui, ne peut pas)
			const pseudo = ctx.str('pseudo', 20);
			if (!PSEUDO_RE.test(pseudo)) fail('Pseudo invalide : 3 à 20 lettres, chiffres, - ou _.');
			if (await ctx.db.val('SELECT id FROM players WHERE LOWER(pseudo) = LOWER(?) AND id <> ?', [pseudo, pid])) fail('Ce pseudo est déjà pris.');
			await ctx.db.q('UPDATE players SET pseudo = ? WHERE id = ?', [pseudo, pid]);
			pending.push({ type: 'rename', pseudo });
			break;
		}
		case 'delete':
			if (self) fail('Vous ne pouvez pas supprimer votre propre compte.');
			await deletePlayer(ctx, pid);
			return { ok: true, deleted: true };
		case 'photos': {   // toutes ses photos masquées d'un coup (comme une suppression par la modération) ; le reste du compte ne change pas
			const ids = (await ctx.db.rows('SELECT id FROM photos WHERE player_id = ? AND hidden = 0', [pid])).map(r => r[0]);
			if (ids.length) {
				await ctx.db.q('UPDATE photos SET hidden = 1 WHERE id = ANY(?::int[])', [ids]);   // images plus accessibles par leur adresse
			}
			await ctx.db.q('UPDATE players SET pending = ? WHERE id = ?', [pending.length ? jenc(pending) : null, pid]);
			return { ok: true, photos: ids.length };
		}
		case 'avatar':
			await ctx.db.q('DELETE FROM avatar_files WHERE player_id = ?', [pid]);
			await ctx.db.q('UPDATE players SET avatar = 0 WHERE id = ?', [pid]);
			await dropAvatarFile(pid);
			break;
		default: fail('Action inconnue.');
	}
	await ctx.db.q('UPDATE players SET pending = ? WHERE id = ?', [pending.length ? jenc(pending) : null, pid]);
	return { ok: true };
}

// suppression définitive du compte et de tout ce qu'il a publié (ses kubes posés restent dans le monde, sans auteur)
async function deletePlayer(ctx, pid) {
	const photos = (await ctx.db.rows('SELECT id FROM photos WHERE player_id = ?', [pid])).map(r => r[0]);
	await ctx.transaction(async () => {
		if (photos.length) {
			await ctx.db.q('DELETE FROM photo_likes WHERE photo_id = ANY(?::int[])', [photos]);
			await ctx.db.q('DELETE FROM photo_comments WHERE photo_id = ANY(?::int[])', [photos]);
			await ctx.db.q('DELETE FROM photo_files WHERE photo_id = ANY(?::int[])', [photos]);
		}
		await ctx.db.q('DELETE FROM forum_posts WHERE thread_id IN (SELECT id FROM forum_threads WHERE player_id = ?)', [pid]);
		for (const t of OWN_TABLES) await ctx.db.q(`DELETE FROM ${t} WHERE player_id = ?`, [pid]);
		await ctx.db.q('DELETE FROM notifs WHERE actor_id = ?', [pid]);
		await ctx.db.q('DELETE FROM msg_blocks WHERE player_id = ? OR blocked_id = ?', [pid, pid]);
		await ctx.db.q('DELETE FROM msg_reports WHERE reporter_id = ?', [pid]);
		// ses messages restent dans les discussions des autres (comme sur le forum), sans lui comme participant
		await ctx.db.q('DELETE FROM msg_posts WHERE player_id = ? AND thread_id IN (SELECT t.id FROM msg_threads t WHERE NOT EXISTS (SELECT 1 FROM msg_members m WHERE m.thread_id = t.id))', [pid]);
		await ctx.db.q('UPDATE world_edits SET player_id = NULL WHERE player_id = ?', [pid]);
		await ctx.db.q('UPDATE edit_log SET player_id = NULL WHERE player_id = ?', [pid]);
		// l'historique public du Marché garde ses ventes, sans son nom
		await ctx.db.q('UPDATE market_sales SET seller_id = NULL WHERE seller_id = ?', [pid]);
		await ctx.db.q('UPDATE market_sales SET buyer_id = NULL WHERE buyer_id = ?', [pid]);
		await ctx.db.q('DELETE FROM avatar_files WHERE player_id = ?', [pid]);
		await groupsForget(ctx, pid);   // ses groupes passent à un autre membre
		await ctx.db.q('DELETE FROM players WHERE id = ?', [pid]);
	});
	await dropPhotoFiles(photos);
	await dropAvatarFile(pid);
	publish({ t: 'kick', pid });
}
