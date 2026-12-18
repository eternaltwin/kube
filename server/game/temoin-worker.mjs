// Fil de travail de la vérification des photos (game/photoverif.mjs) : lecture du JPEG, photo témoin, comparaison. Hors du fil
// principal : le serveur continue de répondre pendant ce temps (quelques dizaines de millisecondes par photo).
import { parentPort } from 'node:worker_threads';
import { decodeJpeg } from './jpeg.mjs';
import { renderTemoin, maskBoxes, judgePhoto, TW, DETAIL_W } from './temoin.mjs';

parentPort.on('message', job => {
	const t0 = performance.now();
	try {
		let img;
		// lue directement réduite (2, 4 ou 8 fois, en gardant au moins DETAIL_W de large, pour le dessin des textures des kubes
		// proches) ; la comparaison se fait sur une image de TW de large
		try { img = decodeJpeg(job.img, { minW: DETAIL_W }); } catch { return parentPort.postMessage({ id: job.id, verdict: 'suspect', why: ['format'] }); }
		const W = TW, H = Math.max(1, Math.round(TW * img.h / img.w));
		const t = renderTemoin(job.vol, job.cam, W, H, { fogD2: job.fogD2, lux: job.fx ? [job.fx] : [], rt: job.rt ?? null });
		const masked = maskBoxes(t, job.cam, job.boxes);
		// une seule lecture : celle de l'éclairage de la photo (sans Montre : la lumière d'origine), puis le dessin des textures
		const r = judgePhoto(t, img, job.fx, job.fx ? job.tune || { exp: 1, sun: 1, amb: 1, sat: 1 } : null);
		parentPort.postMessage({
			id: job.id, verdict: r.verdict, why: r.why, on: r.blobOn, model: r.model, fit: r.fit,
			counted: +r.counted.toFixed(3), frac: +r.frac.toFixed(3), blob: +r.blob.toFixed(3), share: +r.share.toFixed(3),
			fakes: (r.fakes || []).slice(0, 5), detail: r.detail, masked: +masked.toFixed(3), ms: Math.round(performance.now() - t0),
		});
	} catch (e) {
		parentPort.postMessage({ id: job.id, verdict: 'erreur', why: [String(e && e.message || e).slice(0, 200)] });
	}
});
