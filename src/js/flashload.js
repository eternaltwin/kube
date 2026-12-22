// « Chargements à l'ancienne » (page Réglages, kube.flashLoad) : les pauses « Chargement du Monde... » du Kube Flash, pour le plaisir.
// Règles de kube3d.swf : le jeu gardait un carré de 256 x 256 kubes, recentré par pas de 32 dès que le joueur était à plus de 32 kubes
// du centre, et les 2 x 2 grandes zones (256 x 256) à partir du coin de ce carré ; les autres étaient oubliées aussitôt. Une zone
// manquante était demandée à ce moment-là, et la partie s'arrêtait jusqu'à son arrivée. Ici le monde est déjà là : l'attente est jouée.
const STEP = 32, CENTER = 128;
export const FLASH_LOAD = 'kube.flashLoad';
export class FlashLoad {
	constructor(x, y) {
		this.x = Math.floor(x) - CENTER; this.y = Math.floor(y) - CENTER;   // coin du carré
		this.zones = this.around();
		this.until = 0;
	}
	around() {
		const bx = this.x >> 8, by = this.y >> 8;
		return [`${bx},${by}`, `${bx + 1},${by}`, `${bx},${by + 1}`, `${bx + 1},${by + 1}`];
	}
	// joueur en x, y : true tant que la partie est arrêtée
	wait(x, y, now) {
		if (this.until) {
			if (now < this.until) return true;
			this.until = 0;
			return false;
		}
		const shift = d => d < CENTER - STEP ? -Math.ceil((CENTER - STEP - d) / STEP) * STEP : d > CENTER + STEP ? Math.ceil((d - CENTER - STEP) / STEP) * STEP : 0;
		const dx = shift(x - this.x), dy = shift(y - this.y);
		if (!dx && !dy) return false;
		this.x += dx; this.y += dy;
		const old = this.zones;
		this.zones = this.around();
		const missing = this.zones.filter(k => !old.includes(k));
		if (!missing.length) return false;
		// demandées en même temps : la plus lente décide (de 0,8 à 2,5 s chacune)
		this.until = now + Math.max(...missing.map(() => 800 + Math.random() * 1700));
		return true;
	}
}
