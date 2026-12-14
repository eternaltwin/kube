// Photos du joueur : enregistrées dans le navigateur (IndexedDB, assez de place pour les grandes images),
// visibles sur « Ma page » et sur leur propre page (photo), avec commentaires et « J'aime ».
// En ligne, les photos sont sur le serveur (uploads/photos) et visibles de tous.
import { net, api } from './net.js';
const DB = 'kube.photos', STORE = 'photos';

function open() {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

function tx(mode, fn) {
	return open().then(db => new Promise((resolve, reject) => {
		const t = db.transaction(STORE, mode);
		const st = t.objectStore(STORE);
		let out;
		Promise.resolve(fn(st, v => { out = v; })).catch(reject);
		t.oncomplete = () => { db.close(); resolve(out); };
		t.onerror = () => { db.close(); reject(t.error); };
	}));
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// photo : { id, img (dataURL), thumb (dataURL 100x75), w, h, zx, zy, title, author, date, likes: [pseudo], comments: [{ author, date, text }] }
// renvoie { id, state } : en ligne, le serveur répond après avoir vérifié la photo (server/controllers/photos.mjs, photoAdd) :
// 'ok' publiée, 'refused' refusée par la vérification, 'held' retenue pour la modération, 'check' pas encore vérifiée
export function addPhoto(p) {
	if (net.logged) return api('photo_add', { img: p.img, thumb: p.thumb, w: p.w, h: p.h, zx: p.zx, zy: p.zy, title: p.title, private: p.private ? 1 : 0, shot: p.shot || null })
		.then(r => ({ id: r.id, state: r.state || 'ok', gap: r.gap || 0 }));
	const { shot, ...keep } = p;   // (hors ligne : rien à vérifier)
	return tx('readwrite', (st, set) => req2p(st.add({ likes: [], comments: [], ...keep })).then(id => set({ id, state: 'ok' })));
}
export function getPhoto(id) {
	// en ligne, connecté ou non : un visiteur sans compte peut ouvrir une photo (lien partagé)
	if (net.online) return api('photo_get', { id }).then(r => r.photo);
	return tx('readonly', (st, set) => req2p(st.get(id)).then(p => set(p && { ...p, comments: p.comments.map((c, i) => ({ id: i, ...c })) })));
}
// liste : { id, title, thumb, likes (nombre), comments (nombre) }
export function listPhotos(player) {
	if (net.logged) return api('photo_list', player ? { player } : {}).then(r => r.photos);
	return tx('readonly', (st, set) => req2p(st.getAll()).then(all => set(all.sort((a, b) => b.date - a.date)
		.map(p => ({ ...p, likes: p.likes.length, comments: p.comments.length })))));
}
// actions de la page d'une photo : renvoient la photo à jour
export function likePhoto(id, me) {
	if (net.logged) return api('photo_like', { id }).then(r => r.photo);
	return updatePhoto(id, q => { const i = q.likes.indexOf(me); if (i >= 0) q.likes.splice(i, 1); else q.likes.push(me); }).then(() => getPhoto(id));
}
export function commentPhoto(id, me, text) {
	if (net.logged) return api('photo_comment', { id, text }).then(r => r.photo);
	return updatePhoto(id, q => q.comments.push({ author: me, date: Date.now(), text })).then(() => getPhoto(id));
}
export function uncommentPhoto(id, commentId) {
	if (net.logged) return api('photo_uncomment', { id, comment: commentId }).then(r => r.photo);
	return updatePhoto(id, q => q.comments.splice(commentId, 1)).then(() => getPhoto(id));
}
export function renamePhoto(id, title) {
	if (net.logged) return api('photo_rename', { id, title }).then(r => r.photo);
	return updatePhoto(id, q => { q.title = title; }).then(() => getPhoto(id));
}
export function updatePhoto(id, fn) {
	return tx('readwrite', (st, set) => req2p(st.get(id)).then(p => { if (!p) return; fn(p); return req2p(st.put(p)).then(() => set(p)); }));
}
export function deletePhoto(id) {
	if (net.logged) return api('photo_delete', { id });
	return tx('readwrite', st => req2p(st.delete(id)));
}

// anciennes vignettes gardées dans la sauvegarde (avant les photos en grand) : on les reprend une fois
export async function migrateOldPhotos(state, pseudo) {
	const old = state.photos || [];
	if (!old.length) return false;
	for (const p of old.slice().reverse())
		await addPhoto({ img: p.img, thumb: p.img, w: 100, h: 75, zx: p.zx, zy: p.zy, title: `Zone [${p.zx}][${p.zy}]`, author: pseudo, date: p.date });
	state.photos = [];
	return true;
}
