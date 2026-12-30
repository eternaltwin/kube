// Rendu WebGL2 des kubes — inspiré de Render3D.hx (Motion Twin, CC BY-NC-SA 4.0)
import { K_SOLID, K_ALPHA, K_SPECIAL, K_INVISIBLE, NAMES, B } from './blocks.js';
import { ZSIZE } from './worldgen.js';
import { CH, CHBITS, GLOW_R, LAVA_LEVEL, LIGHT_LEVEL, FACES, Buf, region, buildChunk } from './chunkbuild.js';
import { lookParts } from './look.js';
import { GLASS_BONUS, VIS_PAD, spyFov, inCone } from './vision.js';
import { luxAt } from './soleil.js';
import { TUNE0, TUNE_BASE } from './reglages.js';

// (CH, GLOW_R, LAVA_LEVEL, LIGHT_LEVEL : taille d'un tronçon et lumière des kubes, voir chunkbuild.js)
// force de cette lumière sur les personnages (2,4 et 2 comme les kubes : délavés, presque blancs, entourés de lave)
const AV_GLOW_K = [0.8, 0.7];

// ------------------------------------------------------------------ matrices
function invert(m) {
	const a = m, inv = new Float64Array(16);
	inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
	inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
	inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
	inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
	inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
	inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
	inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
	inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
	inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
	inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
	inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
	inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
	inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
	inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
	inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
	inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
	let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
	det = 1 / det;
	for (let i = 0; i < 16; i++) inv[i] *= det;
	return inv;
}

// boîte (x0..x1, y0..y1, z0..z1) tout entière hors de la vue d'une matrice m (colonnes, comme WebGL) : derrière un même bord
// de l'image (ou devant le plan proche, au-delà du plan lointain). Rien de ce qu'elle contient ne serait dessiné
function boxOut(m, x0, y0, z0, x1, y1, z1) {
	let o0 = 0, o1 = 0, o2 = 0, o3 = 0, o4 = 0, o5 = 0;
	for (let i = 0; i < 8; i++) {
		const x = i & 1 ? x1 : x0, y = i & 2 ? y1 : y0, z = i & 4 ? z1 : z0;
		const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13];
		const cz = m[2] * x + m[6] * y + m[10] * z + m[14], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
		o0 += cx < -cw; o1 += cx > cw; o2 += cy < -cw; o3 += cy > cw; o4 += cz < -cw; o5 += cz > cw;
	}
	return o0 === 8 || o1 === 8 || o2 === 8 || o3 === 8 || o4 === 8 || o5 === 8;
}

// faces (FACES), ordre des directions (DIR_ORDER) : voir chunkbuild.js

// rayons X (admin) : opacité du sol des îles, qui laisse voir ce qu'il y a dedans
const XRAY_ALPHA = 0.22;
// rayons X : les seuls kubes encore dessinés (tout le reste est du terrain : sol, eau, feuillages, herbes, buissons, bois...)
const XRAY_KEEP = new Set(['BFruit', 'BDolpart', 'BDolmen', 'BKoala', 'BAmethyste', 'BEmeraude', 'BRubis', 'BSaphir', 'BShade', 'BLight',
	'BGold', 'BMessage', 'BTeleport', 'BJump', 'BChest', 'BMulticol', 'BMTwin', 'BCrate', 'BNoel', 'BSuperJump'].map(n => B[n]));


// ------------------------------------------------------------------ shaders
// hachage sur nombres entiers (pcg2d, Jarzynski et Olano 2020) pour les bruits lisses : fract(sin(x) * 43758,5) donnait des
// éclats aux bords nets dans les nuages et le fond marin sur les puces Intel, qui calculent mal sin() sur de grands nombres ; ici
// le même résultat sur toutes les cartes, et moins de calcul (p : nombres entiers)
const HASH_GLSL = `
float hashU(vec2 p) {
	uvec2 v = uvec2(ivec2(p) + 1048576) * 1664525u + 1013904223u;
	v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u;
	v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u;
	return float(v.x >> 8u) / 16777215.0;
}`;
// uSkyAdj : clarté du ciel et du brouillard choisie pour le rendu d'origine, moins 1
const SKY_GLSL = `
uniform vec3 uSkyCol; uniform vec3 uSkyCol2; uniform float uSkyDy; uniform vec2 uView; uniform float uSkyAdj;
vec3 sky() {
	float h = clamp(1.0 - (gl_FragCoord.y / uView.y) * 0.5 - uSkyDy, 0.0, 1.0);
	return (h < 0.4 ? uSkyCol2 * (1.0 - h * 2.5) + uSkyCol * h * 2.5 : uSkyCol * (1.0 - (h - 0.4) * 1.667) + vec3(1.0) * ((h - 0.4) * 1.667))
		* (1.0 + uSkyAdj);
}`;

// feuillages et herbes qui ondulent (lunettes « shaders ») : même décalage pour l'image et pour la carte d'ombre
const WAVE_GLSL = `
vec3 wave(vec3 lp, float t) {
	float gust = 0.75 + 0.25 * sin(t * 0.4 + lp.x * 0.05 + lp.y * 0.07);   // rafales lentes
	return vec3(sin(t * 1.9 + lp.x * 0.9 + lp.z * 0.7 + lp.y * 0.3), cos(t * 1.5 + lp.y * 0.8 + lp.z * 0.5), sin(t * 2.3 + lp.x * 0.6 + lp.y * 0.6) * 0.4) * 0.06 * gust;
}`;
// variantes des shaders du monde (voir _worldProg), choisies à la compilation : LUX 1 avec la Montre Kwatch (uLux n'est plus un
// réglage mais une constante). Chaque variante ne garde que le code qu'elle exécute : sur les petites cartes graphiques, un shader
// compilé avec tout l'éclairage des lunettes ralentissait aussi le rendu d'origine (place réservée pour du code jamais exécuté).
// Même calcul, même image. (La pré-passe de profondeur garde le programme du dessin, uMode 3 : avec un programme à part, une puce
// Intel sous Firefox ne retrouvait pas toujours la même profondeur au bit près, et des kubes laissaient voir le ciel par éclairs)
// table du bruit lisse du fond marin (FS, vnoise) : le hachage hashU de HASH_GLSL, refait ici sur des entiers de 32 bits
// (Math.imul : mêmes débordements que la carte graphique), pour les cases 0..255 ; chaque case tient ses 4 coins (x, x+1, y, y+1,
// en revenant à 0 après 255 comme mod(i, 256.0)). 1 Mo de mémoire graphique, créée au premier usage de la Montre
const hashTable = () => {
	const h = new Uint32Array(65536);
	for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
		let a = (Math.imul(x + 1048576, 1664525) + 1013904223) >>> 0, b = (Math.imul(y + 1048576, 1664525) + 1013904223) >>> 0;
		for (let k = 0; k < 2; k++) {
			a = (a + Math.imul(b, 1664525)) >>> 0; b = (b + Math.imul(a, 1664525)) >>> 0;
			a = (a ^ (a >>> 16)) >>> 0; b = (b ^ (b >>> 16)) >>> 0;
		}
		h[x + y * 256] = a >>> 8;
	}
	const t = new Uint32Array(65536 * 4);
	for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
		const x1 = (x + 1) & 255, y1 = (y + 1) & 255, o = (x + y * 256) * 4;
		t[o] = h[x + y * 256]; t[o + 1] = h[x1 + y * 256]; t[o + 2] = h[x + y1 * 256]; t[o + 3] = h[x1 + y1 * 256];
	}
	return t;
};
// WTOP (Montre seulement) : 1 = tout sauf la surface de l'eau, 2 = la surface de l'eau seule (dessinées à part, voir render) ;
// le programme de la terre n'emporte pas le gros calcul de l'eau (vagues, fond marin, reflets), ni l'inverse. Même calcul
// ND 1 (kubes pleins quand il n'y a pas de pré-passe, voir render ; avant le 2026-12-14, puce de téléphone seulement) : sans aucun « discard », pour les kubes pleins (textures sans un point
// transparent : vérifié sur l'atlas, alpha 255 partout, niveaux réduits compris). Ces puces ne colorient alors que le kube
// le plus proche de chaque pixel (Apple : HSR, Mali : FPK, Adreno : LRZ) ; un shader qui peut jeter un pixel les en empêche,
// même si ce n'est jamais fait ; sur ordinateur, la carte ne saute plus les pixels déjà cachés par un kube plus proche.
// Même calcul, même image
const variant = (src, lux, wt = 0, nd = 0) => src.replace(/^#version 300 es\r?\n/, `#version 300 es\n#define LUX ${lux}\n#define uLux LUX\n#define WTOP ${wt}\n#define ND ${nd}\n`);
const VS = `#version 300 es
layout(location=0) in uvec4 aPos;   // x, y, z, tile
layout(location=1) in uvec4 aInfo;  // flags, shade, -, -
layout(location=2) in uvec2 aGlow;  // lumière reçue de la lave, des kubes Lumière (0..255)
uniform mat4 uProj; uniform vec3 uOrigin; uniform vec3 uEye; uniform float uTime; uniform vec3 uEyeW;
// même position au bit près dans la pré-passe et dans la passe en couleur, qui sont deux programmes différents
invariant gl_Position;
out vec2 vUV; flat out uint vTile; flat out uint vFlags; out float vShade; out float vDist; out vec3 vPos; flat out uint vMat; out float vAO; out vec2 vGlow;
${WAVE_GLSL}
void main() {
	vec3 p = vec3(aPos.xyz) + uOrigin;
	if (uLux != 0 && (aInfo.z & 16u) != 0u && (aInfo.x & 32u) == 0u) p += wave(p + uEyeW, uTime);   // 32 : coin tenu par un kube fixe
	gl_Position = uProj * vec4(p, 1.0);
	vUV = vec2(float(aInfo.x & 1u), float((aInfo.x >> 1) & 1u));
	vTile = aPos.w; vFlags = aInfo.x; vShade = float(aInfo.y) / 200.0;
	vDist = length(p - uEye); vPos = p; vMat = aInfo.z; vAO = float(aInfo.w) / 255.0; vGlow = vec2(aGlow) / 255.0;
}`;

// brouillard plus loin dans les zones dévoilées par un Dolmen (Renderer.setFar) : distance (au carré) où il est opaque, au point p
// (en x, y, par rapport à la caméra). uFogMap : 0 zone pas dévoilée, montant jusqu'à 1 vers l'intérieur de celles qui le sont : les
// bords s'effacent en douceur, au lieu d'un monde coupé net. uFogX : décalage, échelle, et la distance au carré (0 : rien de plus loin)
const FOG_GLSL = `
uniform float uFogD2; uniform sampler2D uFogMap; uniform vec4 uFogX;
float fogD2At(vec2 p) { return uFogX.w > 0.0 ? mix(uFogD2, max(uFogD2, uFogX.w), textureLod(uFogMap, p * uFogX.z + uFogX.xy, 0.0).r) : uFogD2; }
`;
const FS = `#version 300 es
precision highp float; precision highp int;
${FOG_GLSL}
uniform highp sampler2D uTex; uniform float uTime; uniform float uBright; uniform float uAlpha; uniform int uMaxLod;
uniform vec4 uSpecial[8]; uniform float uSpecialMult[8]; uniform int uMode;
uniform highp sampler2DShadow uShadow; uniform mat4 uLPV; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb;
uniform float uShadowTexel; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uEyeW; uniform float uExp; uniform float uNight;
uniform int uSandTile;
uniform vec4 uRip[8];   // ronds dans l'eau (nage, plongeon) : position par rapport à la caméra, âge en s (< 0 : aucun)
uniform float uRipA[8]; // ... et leur force
uniform int uRipN;      // ... combien (les actifs sont en tête : la boucle ne passe pas sur les 8 places pour rien)
${SKY_GLSL}
in vec2 vUV; flat in uint vTile; flat in uint vFlags; in float vShade; in float vDist; in vec3 vPos; flat in uint vMat; in float vAO; in vec2 vGlow;
out vec4 outColor;
const vec3 NORMALS[6] = vec3[6](vec3(1, 0, 0), vec3(-1, 0, 0), vec3(0, 1, 0), vec3(0, -1, 0), vec3(0, 0, 1), vec3(0, 0, -1));
// ombre du soleil : carte d'ombre vue du soleil, 8 lectures filtrées (bords doux), fondue au bout de la zone couverte
float sunShadow(vec3 P) {
	vec4 l = uLPV * vec4(P, 1.0);
	vec3 s = l.xyz * 0.5 + 0.5;
	vec2 e = min(s.xy, 1.0 - s.xy);
	if (e.x < 0.0 || e.y < 0.0) return 1.0;
	float edge = smoothstep(0.0, 0.08, min(e.x, e.y));
	float sum = 0.0;
	const vec2 PO[8] = vec2[8](vec2(-0.94, -0.4), vec2(0.95, -0.77), vec2(-0.09, -0.93), vec2(0.34, 0.29),
		vec2(-0.92, 0.46), vec2(0.54, 0.91), vec2(-0.44, -0.07), vec2(0.13, 0.73));
	for (int i = 0; i < 8; i++) sum += texture(uShadow, vec3(s.xy + PO[i] * uShadowTexel * 1.6, s.z - 0.0012));
	return mix(1.0, sum / 8.0, edge);
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 skyDir(vec3 d) {
	float h = clamp(d.z, -0.2, 1.0);
	vec3 c = mix(uSkyHor, uSkyTop, smoothstep(-0.02, 0.4, h));
	float sd = max(dot(d, uSun), 0.0);
	return c + uSunCol * (pow(sd, 16.0) * (0.15 - uNight * 0.1) + pow(sd, 900.0 + uNight * 700.0) * (3.0 + uNight * 6.0));
}
// bruit lisse pour le fond marin, fixé au monde : uEyeW = position de la caméra modulo 4096, donc le motif doit se répéter
// tous les 4096 kubes (cellules de 16 kubes, 256 cellules) pour ne pas sauter quand la caméra passe ce multiple
// Les valeurs du hachage (hashU de HASH_GLSL, avant la division) sont lues dans une table de 256 x 256 faite une fois (hashTable) :
// chaque case tient les 4 coins de sa cellule, une seule lecture au lieu de 4 hachages (le fond marin en fait 9 par pixel). Même calcul
uniform highp usampler2D uHash;
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	vec4 h = vec4(texelFetch(uHash, ivec2(mod(i, 256.0)), 0)) / 16777215.0;
	return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
// faux fond marin sous l'océan de base (rien n'existe sous la couche 0) : le regard traverse la surface, plié par les vagues
// (réfraction), jusqu'à un fond de sable (texture du kube Désert). Sa profondeur suit la distance à la côte, mais de façon
// irrégulière comme un vrai fond : bancs de sable qui avancent au large, creux qui plongent près du bord, taches d'herbiers.
// vis : part de la lumière du fond qui remonte jusqu'à l'œil (1 = fond bien visible, 0 = perdu dans le bleu)
vec3 seabed(vec3 wn, float deep, float sh, out float vis) {
	vec3 dir = normalize(vPos);
	vec3 rd = refract(dir, wn, 0.75);
	if (rd.z > -0.01) rd = dir;
	vec2 w = (vPos.xy + uEyeW.xy) / 16.0;   // en cellules de 16 kubes
	float big = vnoise(w) * 0.65 + vnoise(w * 4.0) * 0.35;          // bancs et fosses (dizaines de kubes)
	float small = vnoise(w * 16.0 + 3.7);                           // bosses de quelques kubes
	float d = 0.3 + 6.0 * pow(deep, 1.6) * mix(0.25, 2.0, big) + 1.2 * smoothstep(0.55, 0.95, small) * (0.3 + deep);
	float t = d / max(-rd.z, 0.08);
	vec2 hp = vPos.xy + uEyeW.xy + rd.xy * t;
	vec2 g = hp * 16.0;   // niveau de détail, comme pour les kubes
	float rho = max(length(dFdx(g)), length(dFdy(g)));
	int lod = clamp(int(floor(log2(max(rho, 1.0)))), 0, uMaxLod);
	int ts = 16 >> lod;
	ivec2 tl = ivec2(uSandTile % 16 * ts, uSandTile / 16 * ts);
	vec3 sand = pow(texelFetch(uTex, tl + clamp(ivec2(fract(hp) * float(ts)), ivec2(0), ivec2(ts - 1)), lod).rgb, vec3(2.2));
	// herbiers : taches sombres et verdâtres ; le sable n'a pas partout la même teinte
	vec2 hw = hp / 16.0;
	float grass = smoothstep(0.58, 0.78, vnoise(hw * 3.0 + 11.3) * 0.7 + vnoise(hw * 12.0 + 5.1) * 0.3);
	sand *= mix(0.8, 1.05, vnoise(hw * 6.0 + 2.9)) * vec3(0.85, 0.93, 1.0);
	sand = mix(sand, vec3(0.05, 0.09, 0.04), grass * 0.8);
	vec3 lit = sand * (uAmb * 0.9 + uSunCol * max(uSun.z, 0.0) * sh * 0.7) * (1.0 - 0.7 * uNight);
	vec3 T = exp(-t * vec3(0.3, 0.12, 0.08));   // trajet dans l'eau : le rouge s'éteint d'abord
	vis = dot(T, vec3(0.3, 0.4, 0.3));
	return lit * T;
}
vec3 lux(vec4 tex) {
	vec3 N = NORMALS[min(vMat & 7u, 5u)];
	vec3 V = normalize(-vPos);
	vec3 alb = pow(tex.rgb, vec3(2.2));
	bool leaf = (vMat & 16u) != 0u, water = (vMat & 8u) != 0u, lava = (vMat & 32u) != 0u;
	// lave : les couleurs exactes de sa texture d'origine, qui brille d'elle-même (ni ombre, ni soleil, ni réglage de l'exposition :
	// passée par l'éclairage, elle tournait au rouge vif de jour) ; la nuit, à peine plus claire. Halo : FX_FS ; lumière autour : vGlow
	if (lava) return min(tex.rgb * (1.0 + uNight * 0.12), vec3(1.0));
	float ndl = dot(N, uSun);
	float sh = (ndl > 0.0 || leaf) ? sunShadow(vPos + N * 0.04 + uSun * 0.02) : 0.0;
	// ombrage d'origine (faces et dessous des surplombs) gardé comme occlusion de la lumière du ciel
	float ao = smoothstep(0.0, 1.0, vAO);
	float occ = clamp(vShade * 1.15, 0.25, 1.0) * mix(0.3, 1.0, ao);
	vec3 light = uAmb * (0.55 + 0.45 * N.z) * occ + uSunCol * max(ndl, 0.0) * sh * mix(0.65, 1.0, ao);
	if (leaf) light += uSunCol * 0.18 * sh * (0.4 + 0.6 * max(dot(-V, uSun), 0.0));   // lumière à travers les feuilles
	// lumière des kubes : la lave (orange) et les kubes Lumière (blanc chaud) éclairent ce qui les entoure, plus fort près d'eux
	vec2 gl2 = vGlow * vGlow;
	// de jour, sur une face en plein soleil, le soleil l'emporte : la lumière des kubes y est bien plus faible ; à l'ombre
	// (et la nuit) elle reste entière, sinon les creux à côté de la lave restent noirs en pleine journée
	float sunlit = clamp(max(ndl, 0.0) * sh * 2.5, 0.0, 1.0) * (1.0 - uNight);
	light += (vec3(1.0, 0.55, 0.2) * gl2.x * 2.4 + vec3(1.0, 0.86, 0.62) * gl2.y * 2.0) * mix(0.6, 1.0, ao) * (1.0 - 0.75 * sunlit);
	vec3 col = alb * light;
	if ((vMat & 64u) != 0u) col = mix(col, alb * 1.6, uNight);   // Lumière : brille la nuit (l'or ne brille plus, choix du 2026-12-05)
	if (WTOP == 2 || (WTOP == 0 && water && N.z > 0.5)) {   // (WTOP : voir variant)
		// petites vagues, reflet du ciel selon l'angle (Fresnel) et reflet du soleil
		vec2 q = (vPos.xy + uEyeW.xy) * 1.4;
		float t = uTime;
		// somme de vagues dans des directions différentes (pas de motif régulier)
		vec2 g = vec2(0.0);
		const vec3 WV[5] = vec3[5](vec3(0.83, 0.55, 1.1), vec3(-0.6, 0.8, 1.7), vec3(0.2, -0.98, 2.6), vec3(-0.95, -0.3, 3.9), vec3(0.7, -0.71, 5.3));
		for (int i = 0; i < 5; i++) {
			float k = WV[i].z, ph = dot(WV[i].xy, q) * k + t * sqrt(k) * 1.6 + float(i) * 1.7;
			g += WV[i].xy * cos(ph) * (0.11 / k);
		}
		g *= 1.0 / (1.0 + vDist * 0.09);   // au loin les vagues sont plus fines qu'un pixel : sans ça, bandes claires
		// ronds dans l'eau autour des nageurs et là où quelqu'un tombe : anneaux qui s'élargissent (1,7 kube/s) et s'effacent ;
		// ils penchent la surface comme les vagues, et chaque vague a un côté éclairé et un côté dans l'ombre (vue d'en haut, l'eau
		// reflète trop peu pour que la pente seule se voie)
		vec2 gr = vec2(0.0);
		for (int i = 0; i < uRipN; i++) {
			vec4 rp = uRip[i];
			if (rp.w < 0.0 || abs(vPos.z - rp.z) > 1.2) continue;
			vec2 dv = vPos.xy - rp.xy;
			float r = length(dv), front = rp.w * 1.7, a = uRipA[i] * exp(-rp.w * 0.7);
			float ring = exp(-(r - front) * (r - front) * 2.5) * a / (1.0 + r * 0.25);
			gr += dv / max(r, 0.001) * sin((r - front) * 8.0) * ring * 0.45;
		}
		g += gr;
		vec3 wn = normalize(vec3(g, 1.0));
		vec3 R = reflect(-V, wn);
		R.z = abs(R.z);
		float fr = 0.02 + 0.98 * pow(1.0 - max(dot(wn, V), 0.0), 5.0);
		vec3 refl = skyDir(normalize(R));
		// la texture d'origine de l'eau reste la surface : éclairée comme le reste, le ciel et le soleil s'y reflètent
		// PAR-DESSUS (ajoutés, plus forts en angle rasant) au lieu de la recouvrir (sinon on croit voir un fond sous une vitre)
		col = alb * (uAmb * 1.1 + uSunCol * max(ndl, 0.0) * sh * 0.55) * (1.0 - 0.8 * uNight);   // la nuit, l'eau devient sombre
		// océan de base : vAO = distance à la côte (0 sur la côte, 1 à 8 kubes et plus). En pleine mer l'eau paraît profonde :
		// plus sombre et plus bleue, la texture d'origine gardée ; près des côtes, elle reste comme avant
		if ((vMat & 128u) != 0u) {
			col *= mix(vec3(1.0), vec3(0.5, 0.66, 0.92), smoothstep(0.15, 1.0, vAO));
			// fond de sable vu à travers l'eau ; la texture de l'eau reste par-dessus (de moins en moins transparente vers le large)
			float vis;
			vec3 bed = seabed(wn, vAO, sh, vis);
			// de jour, plus discret au bord des îles (le fond y est presque à la surface) ; la nuit, bien visible partout
			col = mix(col, bed, vis * mix(0.3 + 0.4 * smoothstep(0.1, 0.8, vAO), 0.7, uNight));
		}
		vec2 ld = length(uSun.xy) > 0.05 ? normalize(uSun.xy) : vec2(0.6, 0.8);
		col *= 1.0 + clamp(dot(gr, ld) * 2.0, -0.5, 0.5);
		col += refl * clamp(fr * 0.45, 0.0, 0.3);
		// reflet du soleil. Soleil bas (crépuscule) : bande étroite, de la couleur du soleil, faite de petites étincelles (vaguelettes
		// fines ajoutées pour ce reflet seulement) au lieu d'une large tache blanche en barres ; soleil haut (jour) et lune : comme avant
		float low = 1.0 - smoothstep(0.1, 0.45, uSun.z);
		vec2 gs = g;
		// les étincelles (4 bruits) : seulement soleil bas, et près du reflet. Elles penchent la surface d'au plus 0,18 radian
		// (0,36 pour le reflet) : un reflet à plus de 0,8 radian du soleil (cos < 0,7) reste à plus de 0,44, où pow(…, 300)
		// ne donne plus rien de visible. De jour (low = 0), elles ne changeaient rien. Même image
		if (low > 0.0 && dot(reflect(-V, wn), uSun) > 0.7) {
			vec2 qs = (vPos.xy + uEyeW.xy) * 3.0;
			vec2 ns = vec2(vnoise(qs + t * 0.9), vnoise(qs.yx * 1.3 - t * 0.8 + 7.1)) + vec2(vnoise(qs * 2.7 - t * 1.4 + 3.3), vnoise(qs.yx * 3.1 + t * 1.2)) * 0.6;
			gs += (ns - 0.8) * 0.16 * low / (1.0 + vDist * 0.04);
		}
		vec3 Rs = reflect(-V, normalize(vec3(gs, 1.0)));
		col += uSunCol * mix(vec3(1.0), vec3(1.0, 0.8, 0.6), low) * pow(max(dot(Rs, uSun), 0.0), mix(300.0, 900.0, low)) * mix(6.0, 1.3, low) * sh;
	}
	col = aces(col * uExp);
	return pow(col, vec3(1.0 / 2.2));
}
void main() {
	float fog = clamp(1.0 - (vDist * vDist) / fogD2At(vPos.xy), 0.0, 1.0);
	if (uMode == 1) {
		// kube spécial : verre teinté
		vec4 c = uSpecial[vTile];
		float m = uSpecialMult[vTile];
		outColor = vec4(c.rgb * c.a * (vShade + uBright) * m * fog, c.a * fog);
		return;
	}
	if (uMode == 2) {
		// kube Mirage vu à travers un kube spécial (« jumelles », voir render) : un ciel voilé, ombré selon la face
#if !ND
		if ((vFlags & 16u) == 0u) discard;
#endif
		vec3 sc = uLux != 0 ? pow(aces(skyDir(normalize(vPos)) * uExp), vec3(1.0 / 2.2)) : sky();
		outColor = vec4(mix(sc, vec3(0.55), 0.4) * (0.55 + 0.45 * vShade), 1.0);
		return;
	}
	if ((vFlags & 16u) != 0u) {
		if (uMode == 3) { outColor = vec4(0.0); return; }   // pré-passe (pas de test des trous pour un kube Mirage)
		// kube Mirage : la couleur du ciel. Avec la Montre Kwatch, le ciel est repeint par la passe finale (FX_FS) :
		// alpha 0 = « c'est du ciel », elle y mettra le même ciel, les nuages et les étoiles. Dessous, la couleur reste celle
		// du vrai ciel à cet endroit (sky()) : le halo de FX_FS lit cette image, et avec une autre couleur l'île mirage s'y
		// voyait (rectangle voilé)
		outColor = vec4(sky(), uLux != 0 ? 0.0 : 1.0);
		return;
	}
	vec2 uv = vUV;
	uint anim = (vFlags >> 2) & 3u;
	if (anim != 0u) {
		float speed = anim == 1u ? 48.0 : 28.0;
		// défilement par pas d'un pixel, comme Level.hx : int(vitesse * t / 16) lignes (eau 3 px/s, lave 1,75 px/s).
		// Le jeu d'origine tournait ses textures de 180° : le décalage se soustrait ici, et le flot descend le long des faces.
		uv.y = fract(uv.y - floor(uTime * speed / 16.0) / 16.0);
	}
	// niveau de détail : une version réduite de la texture quand un kube lointain ne couvre que quelques pixels
	// (sans cela, les textures scintillent au loin et en mouvement)
	vec2 g = vUV * 16.0;
	float rho = max(length(dFdx(g)), length(dFdy(g)));
	int lod = clamp(int(floor(log2(max(rho, 1.0)))), 0, uMaxLod);
	int ts = 16 >> lod;
	ivec2 t = ivec2(int(vTile % 16u) * ts, int(vTile / 16u) * ts);
	ivec2 px = t + clamp(ivec2(uv * float(ts)), ivec2(0), ivec2(ts - 1));
	vec4 tex = texelFetch(uTex, px, lod);
#if !ND
	if (tex.a < 0.5) discard;
#endif
	if (uMode == 3) { outColor = vec4(0.0); return; }   // pré-passe de profondeur (render) : seulement le test des trous
	vec3 col = uLux != 0 ? lux(tex) + uBright * 0.3 : tex.rgb * (vShade + uBright);   // uBright : kube sélectionné, plus clair
	// brouillard : vers la couleur du ciel. Avec la Montre Kwatch, celle de son ciel sans nuages ; la passe finale (FX_FS)
	// y ajoute les nuages, dans la même proportion, sur ce qui est presque effacé (une île au-delà de la vue ne doit pas
	// rester une tache sans nuages dans le ciel)
	// (kube proche, fog = 1 : la couleur du brouillard n'y entre pas, on ne la calcule pas)
	if (fog >= 1.0) { outColor = vec4(col, uAlpha); return; }
	vec3 fogc = uLux != 0 ? pow(aces(skyDir(normalize(vPos)) * uExp), vec3(1.0 / 2.2)) : sky();
	outColor = vec4(mix(fogc, col, fog), uAlpha);
}`;

const SHADOW_VS = `#version 300 es
layout(location=0) in uvec4 aPos;
layout(location=1) in uvec4 aInfo;
uniform mat4 uLPV; uniform vec3 uOrigin; uniform float uTime; uniform vec3 uEyeW;
out vec2 vUV; flat out uint vTile; flat out uint vFl;
${WAVE_GLSL}
void main() {
	vec3 p = vec3(aPos.xyz) + uOrigin;
	if ((aInfo.z & 16u) != 0u && (aInfo.x & 32u) == 0u) p += wave(p + uEyeW, uTime);
	gl_Position = uLPV * vec4(p, 1.0);
	vUV = vec2(float(aInfo.x & 1u), float((aInfo.x >> 1) & 1u)); vTile = aPos.w; vFl = aInfo.x;
}`;
const SHADOW_FS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uTex; uniform int uAlphaTest;
in vec2 vUV; flat in uint vTile; flat in uint vFl;
out vec4 outColor;
void main() {
#if !ND
	if ((vFl & 16u) != 0u) discard;   // kube Mirage : invisible, pas d'ombre
	if (uAlphaTest != 0) {
		ivec2 t = ivec2(int(vTile % 16u) * 16, int(vTile / 16u) * 16);
		if (texelFetch(uTex, t + clamp(ivec2(vUV * 16.0), ivec2(0), ivec2(15)), 0).a < 0.5) discard;
	}
	outColor = vec4(1.0);
#else
	// (la carte d'ombre n'a pas de couleur : rien n'est écrit. Les mêmes entrées que l'autre variante restent lues, pour que le
	// calcul des sommets soit le même, au bit près)
	outColor = vec4(vUV, float(vTile), float(vFl));
#endif
}`;
const QUAD_VS = `#version 300 es
layout(location=0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
// un niveau réduit de l'atlas (_atlasMips) : moyenne de 4 pixels, en nombres entiers
const MIP_FS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uTex;
out vec4 outColor;
void main() {
	ivec2 p = ivec2(gl_FragCoord.xy) * 2;
	ivec3 c = ivec3(0); int a = 0;
	for (int k = 0; k < 4; k++) {
		ivec4 s = ivec4(texelFetch(uTex, p + ivec2(k & 1, k >> 1), 0) * 255.0 + 0.5);
		c += s.rgb * s.a; a += s.a;
	}
	outColor = vec4(vec3(a > 0 ? c / a : ivec3(0)), float(a / 4)) / 255.0;
}`;
const SKY_FS = `#version 300 es
precision highp float;
${SKY_GLSL}
// uSkyA : 0 avec la Montre Kwatch (« c'est du ciel », FX_FS le repeint). Le verre teinté peint ensuite par-dessus y laisse
// alors son opacité, et FX_FS le remet sur le nouveau ciel ; avec 1, rien ne l'en distinguait et le verre devant le ciel
// disparaissait (dôme du musée)
uniform float uSkyA;
out vec4 outColor;
void main() { outColor = vec4(sky(), uSkyA); }`;
// recopie du tampon basse résolution avec le flou de Kube.hx (BlurFilter)
const BLIT_FS = `#version 300 es
precision highp float;
// Kube.hx : l'image (400x300, ou 200x150 en mouvement) est agrandie SANS lissage,
// puis floutée par un BlurFilter dont la force est exprimée en pixels d'écran d'origine
// uTap : les points du flou (décalage en pixels d'origine, poids déjà divisé par leur somme), calculés une fois par image (blurTaps)
// au lieu de 35 exponentielles par pixel de l'écran ; uNT = 0 : simple recopie. uLinear : mode HD calculé plus petit que l'écran
// (résolution adaptative), agrandi en douceur
uniform sampler2D uSrc; uniform vec2 uCanvas; uniform vec2 uSize; uniform float uPix; uniform int uNT; uniform vec3 uTap[35]; uniform int uLinear;
out vec4 outColor;
vec3 tap(vec2 frag) {
	vec2 uv = clamp(frag / uCanvas, 0.0, 0.9999);
	return texelFetch(uSrc, ivec2(uv * uSize), 0).rgb;
}
void main() {
	if (uLinear != 0) { outColor = vec4(texture(uSrc, gl_FragCoord.xy / uCanvas * uSize / vec2(textureSize(uSrc, 0))).rgb, 1.0); return; }
	if (uNT == 0) { outColor = vec4(tap(gl_FragCoord.xy), 1.0); return; }
	vec3 c = vec3(0.0);
	for (int k = 0; k < uNT; k++) c += tap(gl_FragCoord.xy + uTap[k].xy * uPix) * uTap[k].z;
	outColor = vec4(c, 1.0);
}`;
// le même flou en deux passes (en mouvement : 7 + 5 lectures par pixel au lieu de 31) : uDir 0, en lignes, de l'image du monde
// vers une image à la largeur de l'écran et à la hauteur de l'image du monde (une ligne par ligne de l'image : le flou de Kube.hx
// agrandit d'abord sans lissage, chaque ligne de l'écran reprend une ligne de l'image) ; uDir 1, en colonnes, de celle-ci vers
// l'écran. uW : (décalage en pixels d'origine, poids divisé par la somme). Même résultat à 1/255 près sur de rares pixels (les
// coins du flou, de poids < 0,001, comptent ici)
const SEP_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform vec2 uCanvas; uniform vec2 uSize; uniform float uPix; uniform int uDir; uniform int uN; uniform vec2 uW[7];
out vec4 outColor;
void main() {
	vec3 c = vec3(0.0);
	if (uDir == 0) {
		int row = int(gl_FragCoord.y);
		for (int k = 0; k < uN; k++) {
			float u = clamp((gl_FragCoord.x + uW[k].x * uPix) / uCanvas.x, 0.0, 0.9999);
			c += texelFetch(uSrc, ivec2(int(u * uSize.x), row), 0).rgb * uW[k].y;
		}
	} else {
		int col = int(gl_FragCoord.x);
		for (int k = 0; k < uN; k++) {
			float v = clamp((gl_FragCoord.y + uW[k].x * uPix) / uCanvas.y, 0.0, 0.9999);
			c += texelFetch(uSrc, ivec2(col, int(v * uSize.y)), 0).rgb * uW[k].y;
		}
	}
	outColor = vec4(c, 1.0);
}`;
// poids d'un flou à une dimension (écart-type s, n points de chaque côté) pour SEP_FS
function sepTaps(s, n) {
	const a = new Float32Array(14);
	let tw = 0;
	for (let i = -n; i <= n; i++) tw += Math.exp(-(i * i) / (2 * s * s));
	for (let i = -n, k = 0; i <= n; i++, k += 2) { a[k] = i; a[k + 1] = Math.exp(-(i * i) / (2 * s * s)) / tw; }
	return { a, n: 2 * n + 1 };
}
// points du flou de BLIT_FS pour un écart-type (sx, sy) : 7 x 5 au plus, ceux de poids < 0,001 laissés de côté
function blurTaps(sx, sy) {
	const t = [];
	let tw = 0;
	for (let i = -3; i <= 3; i++)
		for (let j = -2; j <= 2; j++) {
			const wx = sx > 0 ? Math.exp(-(i * i) / (2 * sx * sx)) : (i === 0 ? 1 : 0);
			const wy = sy > 0 ? Math.exp(-(j * j) / (2 * sy * sy)) : (j === 0 ? 1 : 0);
			const w = wx * wy;
			if (w < 0.001) continue;
			t.push(i, j, w); tw += w;
		}
	const a = new Float32Array(35 * 3);
	for (let k = 0; k < t.length; k += 3) { a[k] = t[k]; a[k + 1] = t[k + 1]; a[k + 2] = t[k + 2] / tw; }
	return { a, n: t.length / 3 };
}
// avant la passe des lunettes : chaque pixel de l'image du monde préparé une fois pour toutes pour le halo et les rayons de
// FX_FS, qui lisent 48 pixels autour de chacun. rgb : la couleur que le halo y prend (ciel ou kube Mirage : le ciel des lunettes
// SKYN ; kube presque effacé par le brouillard : mélangé à ce ciel ; sinon l'image telle quelle) ; alpha : DEEP (1 ciel, 0 kube
// ordinaire, entre les deux pour un kube presque effacé). Le ciel était recalculé pour chaque pixel lu (jusqu'à 48 fois par
// pixel, le plus gros du coût sur téléphone) au point exact lu ; il l'est ici une fois, au centre du pixel : écart de 1/255 au
// plus, sur de rares pixels (le ciel ne change presque pas d'un pixel à l'autre). Mêmes calculs que HAZEZ / DEEP de FX_FS ;
// SKYN : ciel des lunettes au pixel p (sans les nuages), tel qu'il s'affiche (pas le ciel d'origine).
const PREP_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uSrc; uniform highp sampler2D uDepth; uniform vec2 uSize; uniform mat4 uInvPV;
${FOG_GLSL}
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform float uExp; uniform float uNight;
out vec4 outColor;
float HAZEZ(ivec2 q, float z) {
	vec4 w = uInvPV * vec4((vec2(q) + 0.5) / uSize * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
	vec3 r = w.xyz / w.w;
	return 1.0 - clamp(1.0 - dot(r, r) / fogD2At(r.xy), 0.0, 1.0);
}
float DEEP(float h) { float t = smoothstep(0.95, 1.0, h); return t * t; }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 skyDir(vec3 d) {
	float h = clamp(d.z, -0.2, 1.0);
	vec3 c = mix(uSkyHor, uSkyTop, smoothstep(-0.02, 0.4, h));
	float sd = max(dot(d, uSun), 0.0);
	return c + uSunCol * (pow(sd, 16.0) * (0.15 - uNight * 0.1) + pow(sd, 900.0 + uNight * 700.0) * (3.0 + uNight * 6.0));
}
vec3 SKYN(vec2 p) {
	vec4 w = uInvPV * vec4(p / uSize * 2.0 - 1.0, 1.0, 1.0);
	return pow(aces(skyDir(normalize(w.xyz / w.w)) * uExp), vec3(1.0 / 2.2));
}
void main() {
	ivec2 q = ivec2(gl_FragCoord.xy);
	float z = texelFetch(uDepth, q, 0).r;
	vec4 s = texelFetch(uSrc, q, 0);
	if (z >= 1.0 || s.a < 0.5) { outColor = vec4(SKYN(gl_FragCoord.xy), 1.0); return; }   // DEEP(1) = 1
	float dp = DEEP(HAZEZ(q, z));
	outColor = vec4(dp > 0.0 ? mix(s.rgb, SKYN(gl_FragCoord.xy), dp) : s.rgb, dp);
}`;
// carte des zones claires pour le halo (image 16 fois plus petite de côté) : le halo n'ajoute rien là où aucun des pixels qu'il
// lit ne dépasse son seuil (0,8 ou 0,72) ; FX_FS ne le calcule alors pas (sol sombre loin du ciel...), même image.
// MASKR_FS : la plus forte composante de PREP_FS dans chaque carré de 16 x 16 pixels ; MASKD_FS : la plus forte à portée de
// chacun des deux halos (uK : rayon en carrés, compté large), r pour le petit, g pour le grand
const MASKR_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uPrep; uniform ivec2 uSize;
out vec4 outColor;
void main() {
	ivec2 o = ivec2(gl_FragCoord.xy) * 16, e = min(o + 16, uSize);
	float m = 0.0;
	for (int y = o.y; y < e.y; y++)
		for (int x = o.x; x < e.x; x++) { vec3 c = texelFetch(uPrep, ivec2(x, y), 0).rgb; m = max(m, max(c.r, max(c.g, c.b))); }
	outColor = vec4(m, 0.0, 0.0, 1.0);
}`;
const MASKD_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uMaskR; uniform ivec2 uCells; uniform ivec2 uK;
out vec4 outColor;
void main() {
	ivec2 c = ivec2(gl_FragCoord.xy);
	float a = 0.0, b = 0.0;
	for (int dy = -uK.y; dy <= uK.y; dy++)
		for (int dx = -uK.y; dx <= uK.y; dx++) {
			float v = texelFetch(uMaskR, clamp(c + ivec2(dx, dy), ivec2(0), uCells - 1), 0).r;
			b = max(b, v);
			if (abs(dx) <= uK.x && abs(dy) <= uK.x) a = max(a, v);
		}
	outColor = vec4(a, b, 0.0, 1.0);
}`;
// halo des lunettes, dans une image deux fois plus petite de côté (FX_FS l'agrandit en douceur) : chaque pixel du halo lit 24
// pixels dispersés autour de lui, deux fois ; calculé pour chaque pixel de l'écran, c'était la passe la plus lente sur une puce
// de portable (4,7 ms sur 24,5 mesurées sur une Intel HD). Le halo est flou par nature : à l'œil, le même. Gardé à 1/4 de sa
// valeur (image 8 bits, plus de précision qu'en pleine valeur)
const BLOOM_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uPrep; uniform sampler2D uMask; uniform vec2 uSize; uniform float uNight;
out vec4 outColor;
vec3 bloom(vec2 p, float r, float th) {
	vec3 b = vec3(0.0);
	for (int i = 0; i < 24; i++) {
		float a = float(i) * 2.39996, t = sqrt((float(i) + 0.5) / 24.0);
		vec2 q = p + vec2(cos(a), sin(a)) * r * t;
		// le ciel : celui des lunettes, pas celui de l'image (ciel d'origine, une teinte pastel qui change selon l'endroit et
		// blanchit vers le haut de l'écran : la nuit, son halo teintait le ciel, violet ou rose selon où l'on regardait,
		// 2026-12-12). Un kube presque effacé par le brouillard compte comme le ciel (sinon son halo différait de celui du
		// ciel : une île au bout de la vue se voyait) ; partout ailleurs, l'image telle quelle. Tout cela préparé par PREP_FS
		b += max(texelFetch(uPrep, ivec2(clamp(q, vec2(0.0), uSize - 1.0)), 0).rgb - th, 0.0);
	}
	return b / 24.0;
}
void main() {
	float S = uSize.y / 300.0;
	vec2 p = min(gl_FragCoord.xy * 2.0, uSize - 0.5);   // centre du carré de 2 x 2 pixels de l'écran
	vec2 mk = texelFetch(uMask, ivec2(p) / 16, 0).rg;   // (rien d'assez clair à portée : le halo ajouterait 0)
	vec3 c = vec3(0.0);
	if (mk.r > 0.8) c += bloom(p, 7.0 * S, 0.8) * 0.55;
	if (mk.g > 0.72) c += bloom(p, 22.0 * S, 0.72) * vec3(0.9, 0.7, 0.45) * 0.45 * mix(0.3, 1.0, uNight);   // halo large autour de la lave et des lumières
	outColor = vec4(c * 4.0, 1.0);
}`;
// Lunettes (objets de la boutique) : finition des lunettes « shaders » entre l'image du monde et la recopie à l'écran
// (ciel, nuages, rayons, halo). Entrées : couleur et profondeur du tampon (le ciel est à la profondeur 1). uFx : 1 Jour, 2 Crépuscule.
const FX_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uSrc; uniform highp sampler2D uDepth; uniform vec2 uSize; uniform float uNear; uniform float uFar;
uniform float uFocal; uniform int uFx; uniform int uXray; uniform float uTime;
uniform mat4 uInvPV; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uSunScreen;
uniform float uExp; uniform float uNight; uniform float uSat;
${FOG_GLSL}
uniform vec3 uSkyCol; uniform vec3 uSkyCol2; uniform float uSkyDy; uniform vec2 uView;
uniform sampler2D uPrep;   // PREP_FS : couleur pour le halo + DEEP de chaque pixel
uniform sampler2D uMask;   // MASKD_FS : zones où le halo a quelque chose à ajouter
uniform sampler2D uBloom; uniform vec2 uBloomSize; uniform vec2 uBloomLim;   // BLOOM_FS : le halo (image deux fois plus petite de côté ;
// uBloomLim : centre de son dernier pixel calculé, l'image peut être plus grande que la vue)
out vec4 outColor;
${HASH_GLSL}
float hash(vec2 p) { return hashU(p); }
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float hashI(vec3 c) {   // hachage sur entiers (sin() est imprécis sur de grandes valeurs selon les cartes graphiques)
	uvec3 q = uvec3(ivec3(c) + 100000);
	uint h = q.x * 1597334677u ^ q.y * 3812015801u ^ q.z * 2798796415u;
	h = (h ^ (h >> 16)) * 2246822519u; h ^= h >> 13;
	return float(h) / 4294967295.0;
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 skyDir(vec3 d) {
	float h = clamp(d.z, -0.2, 1.0);
	vec3 c = mix(uSkyHor, uSkyTop, smoothstep(-0.02, 0.4, h));
	float sd = max(dot(d, uSun), 0.0);
	return c + uSunCol * (pow(sd, 16.0) * (0.15 - uNight * 0.1) + pow(sd, 900.0 + uNight * 700.0) * (3.0 + uNight * 6.0));
}
float S;   // échelle : 1 pour une image de 300 lignes
vec3 C(vec2 p) { return texelFetch(uSrc, ivec2(clamp(p, vec2(0.0), uSize - 1.0)), 0).rgb; }
bool SKY(vec2 p) { ivec2 q = ivec2(clamp(p, vec2(0.0), uSize - 1.0)); return texelFetch(uDepth, q, 0).r >= 1.0 || texelFetch(uSrc, q, 0).a < 0.5; }
// part de brouillard d'un pixel (0 tout près, 1 perdu dans le ciel) : même calcul que le monde (vDist, uFogD2), d'après la profondeur
// (HAZEZ : même calcul pour un pixel déjà lu, profondeur z, qui n'est pas du ciel)
float HAZEZ(ivec2 q, float z) {
	vec4 w = uInvPV * vec4((vec2(q) + 0.5) / uSize * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
	vec3 r = w.xyz / w.w;
	return 1.0 - clamp(1.0 - dot(r, r) / fogD2At(r.xy), 0.0, 1.0);
}
float HAZE(vec2 p) {
	ivec2 q = ivec2(clamp(p, vec2(0.0), uSize - 1.0));
	float z = texelFetch(uDepth, q, 0).r;
	if (z >= 1.0 || texelFetch(uSrc, q, 0).a < 0.5) return 1.0;
	return HAZEZ(q, z);
}
// kube « perdu » dans le brouillard : vu comme le ciel (nuages par-dessus, rayons qui passent). Seulement sur les tout derniers
// pourcents : avant, l'île reste pleine et se fond dans le ciel sans nuages, comme le jeu d'origine (dès 80 %, on voyait les
// nuages à travers les îles du fond)
float DEEP(float h) { float t = smoothstep(0.95, 1.0, h); return t * t; }
// DEEP(HAZE(p)), calculé d'avance par PREP_FS
float DEEPP(vec2 p) { return texelFetch(uPrep, ivec2(clamp(p, vec2(0.0), uSize - 1.0)), 0).a; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 sat(vec3 c, float s) { return mix(vec3(luma(c)), c, s); }
float vignette(vec2 uv, float k) { vec2 d = uv - 0.5; return 1.0 - k * dot(d, d) * 2.2; }
// ciel d'origine au pixel p (sky() de SKY_GLSL) : ce que le vrai ciel a dans l'image
vec3 SKYO(vec2 p) {
	float h = clamp(1.0 - (p.y / uView.y) * 0.5 - uSkyDy, 0.0, 1.0);
	return h < 0.4 ? uSkyCol2 * (1.0 - h * 2.5) + uSkyCol * h * 2.5 : uSkyCol * (1.0 - (h - 0.4) * 1.667) + vec3(1.0) * ((h - 0.4) * 1.667);
}
void main() {
	S = uSize.y / 300.0;
	vec2 p = gl_FragCoord.xy, uv = p / uSize;
	vec3 c = C(p);
	bool isSky = SKY(p);   // ciel, ou kube Mirage (même rendu que le ciel)
	if (uFx >= 1) {
		// lunettes « shaders » : ciel qui suit le soleil, rayons à travers les trous du feuillage, halo, vignette
		vec4 w = uInvPV * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
		vec3 dir = normalize(w.xyz / w.w);
		float haze = isSky ? 1.0 : HAZE(p);
		// nuages, étoiles : seulement sur le ciel, et sur un kube déjà presque effacé par le brouillard (sinon ils passaient à
		// travers les îles du fond) ; avant, sur le kube, le ciel sans nuages. Un kube pas encore « perdu » (deep = 0) n'en
		// reçoit rien (ajout multiplié par 0) : on ne les calcule pas
		float deep = DEEP(haze);
		if (haze > 0.0 && (isSky || deep > 0.0)) {
			vec3 sc = skyDir(dir), sb = sc;
			// bruit des nuages : calculé une seule fois, il sert aussi à cacher les étoiles derrière les nuages (même motif)
			bool stars = uNight > 0.0 && dir.z > 0.0;
			float n = dir.z > 0.01 || stars ? fbm(dir.xy / (dir.z + 0.08) * 0.55 * 2.2 + uTime * vec2(0.0132, 0.0066)) : 0.0;
			// nuages : bruit fractal projeté sur un plafond, qui défile ; éclairés par le soleil, plus sombres dessous
			if (dir.z > 0.01) {
				float cov = smoothstep(0.43, 0.72, n) * smoothstep(0.01, 0.18, dir.z);
				float lit = 0.55 + 0.45 * max(dot(dir, uSun), 0.0);
				vec3 cc = mix(uSkyHor * 0.9 + vec3(0.25 * (1.0 - uNight)), uSunCol * 0.5, 0.45) * lit * (0.7 + 0.45 * smoothstep(0.55, 0.9, n));
				sc = mix(sc, cc, cov * 0.9);
			}
			// étoiles (la nuit) : une sur 400 cases d'une grille sur la sphère, scintillement léger, cachées par les nuages
			if (stars) {
				vec3 g = dir * 260.0, cell = floor(g);
				float h = hashI(cell);
				float star = step(0.9975, h) * (1.0 - smoothstep(0.08, 0.42, length(fract(g) - 0.5)));
				star *= 0.6 + 0.4 * sin(uTime * 3.0 + h * 80.0);
				sc += vec3(0.8, 0.85, 1.0) * star * 1.6 * uNight * smoothstep(0.0, 0.25, dir.z) * (1.0 - smoothstep(0.45, 0.7, n));
			}
			// ciel : remplacé ; kube dans le brouillard (déjà fondu dans le ciel sans nuages, voir FS) : les nuages s'y ajoutent
			// quand il est presque effacé
			// rayons X : le terrain en transparence devant le ciel s'est mélangé au ciel d'origine (SKYO) ; on garde cet écart
			// par-dessus le nouveau ciel, sinon il disparaissait (en regardant en l'air, on ne voyait plus les arbres)
			// verre teinté devant le ciel (pas de profondeur écrite) : l'alpha de l'image est son opacité A (0 pour le ciel seul),
			// la couleur sa teinte posée sur le ciel d'origine ; on la pose sur le nouveau ciel (sans verre : même calcul qu'avant)
			if (isSky) {
				vec3 sn = pow(aces(sc * uExp), vec3(1.0 / 2.2));
				float A = texelFetch(uSrc, ivec2(p), 0).a;
				c = A > 0.0 ? sn * (1.0 - A) + c - SKYO(p) * (1.0 - A) : sn + (uXray == 1 ? c - SKYO(p) : vec3(0.0));
			}
			else c += (pow(aces(mix(sb, sc, deep) * uExp), vec3(1.0 / 2.2)) - pow(aces(sb * uExp), vec3(1.0 / 2.2))) * deep;
		}
		if (uSunScreen.z > 0.0) {
			vec2 sp = uSunScreen.xy, dv = (sp - p) / 48.0;
			float acc = 0.0, wgt = 1.0;
			for (int i = 0; i < 48; i++) { acc += wgt * DEEPP(p + dv * float(i)); wgt *= 0.965; }   // un kube presque effacé laisse passer les rayons
			acc /= 26.0;
			float fall = exp(-length((p - sp) / uSize.y) * 1.6);
			// teinte du soleil ; soleil réglé à 0 (panneau Lumière) : pas de rayons (normalize d'un vecteur nul donnait NaN, écran noir)
			c += uSunCol / max(length(uSunCol), 1e-4) * 0.22 * acc * fall * uSunScreen.z * (1.0 - uNight * 0.7);
		}
		vec2 mk = texelFetch(uMask, ivec2(p) / 16, 0).rg;   // (rien d'assez clair à portée : le halo ajouterait 0)
		if (mk.r > 0.8 || mk.g > 0.72) c += texture(uBloom, min(p * 0.5, uBloomLim) / uBloomSize).rgb * 0.25;
		c = sat(c, 1.06 * uSat);   // uSat : réglage « Couleurs »
		c *= vignette(uv, 0.32);
	}
	outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
export const GLASSES = [null, 'Jour', 'Crépuscule', 'Nuit', 'Temps réel'];   // 4 : l'heure réelle de Paris (soleil.js)
export { TUNE0, TUNE_BASE, TUNE_BASE_V } from './reglages.js';

// personnages des autres joueurs (monde partagé) : 6 morceaux articulés, texturés en pixel-art comme les kubes
// (8 x 8 pixels par face, grain léger par pixel), tournés dans le sens du regard
const AV_VS = `#version 300 es
layout(location=0) in vec3 aPos;    // coin du cube unité (0..1)
layout(location=1) in vec4 aInfo;   // ombrage, u, v, numéro de face (0 devant, 1 dos, 2 et 3 côtés, 4 dessus, 5 dessous)
uniform mat4 uProj; uniform vec3 uOrigin; uniform vec3 uSize; uniform vec3 uOff; uniform vec2 uRot;
// articulations : uRotA (membre : balancement, frappe ; tête : regard), puis uRotB (buste penché) : pivot xyz, angle
uniform vec4 uRotA; uniform vec4 uRotB; uniform float uSpread;
uniform vec4 uRoll;                 // rotation latérale autour de l'axe avant (bras qui rentre vers le corps) : pivot xyz, angle
uniform vec4 uRotK;                 // genou / coude (appliqué en premier, avant la hanche / l'épaule) : pivot xyz, angle
out float vShade; out vec2 vUV; flat out int vFace; out float vDist;
out vec3 vPos; out vec3 vN;         // Montre Kwatch : position par rapport à l'œil et normale de la face, pour l'éclairer comme le monde
const vec3 AV_N[6] = vec3[6](vec3(1, 0, 0), vec3(-1, 0, 0), vec3(0, 1, 0), vec3(0, -1, 0), vec3(0, 0, 1), vec3(0, 0, -1));
vec3 bend(vec3 l, vec4 r) {
	vec3 d = l - r.xyz; float c = cos(r.w), s = sin(r.w);
	return r.xyz + vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);   // rotation dans le plan avant / haut
}
vec3 roll(vec3 l, vec4 r) {
	vec3 d = l - r.xyz; float c = cos(r.w), s = sin(r.w);
	return r.xyz + vec3(d.x, d.y * c - d.z * s, d.y * s + d.z * c);
}
void main() {
	vec3 l = (aPos - vec3(0.5, 0.5, 0.0)) * uSize + uOff;
	l.y += uSpread * (uOff.z + uSize.z - l.z);   // bras légèrement écartés vers le bas (ne traversent pas le corps)
	l = bend(bend(roll(bend(l, uRotK), uRoll), uRotA), uRotB);
	vec3 p = vec3(l.x * uRot.x - l.y * uRot.y, l.x * uRot.y + l.y * uRot.x, l.z) + uOrigin;
	gl_Position = uProj * vec4(p, 1.0);
	vShade = aInfo.x; vUV = aInfo.yz; vFace = int(aInfo.w + 0.5); vDist = length(p);
	// normale : mêmes rotations que les sommets, sans les pivots
	vec3 n = AV_N[vFace];
	n = bend(bend(roll(bend(n, vec4(0.0, 0.0, 0.0, uRotK.w)), vec4(0.0, 0.0, 0.0, uRoll.w)), vec4(0.0, 0.0, 0.0, uRotA.w)), vec4(0.0, 0.0, 0.0, uRotB.w));
	vN = vec3(n.x * uRot.x - n.y * uRot.y, n.x * uRot.y + n.y * uRot.x, n.z);
	vPos = p;
}`;
const AV_FS = `#version 300 es
precision highp float;
uniform int uPart;                  // 0 mollet (chaussure), 1 corps, 2 avant-bras (main), 3 tête, 4 cuisse, 5 haut du bras, 6 kube en main, 7 goutte de sueur, 14 flash d'appareil photo, 15 mèche (fille)
uniform highp sampler2D uTex; uniform ivec3 uTiles;   // kube en main : atlas, tuiles côté / dessus / dessous
uniform vec4 uFlat;                 // kube en main « spécial » (verre teinté) : couleur déjà multipliée, opacité (a > 0)
uniform int uMirage;                // kube en main « mirage » : la couleur du ciel, comme dans le monde
uniform int uLux;                   // Montre Kwatch : alpha 0 = « ciel », la passe finale (FX_FS) y repeint le ciel, les nuages et les étoiles
${SKY_GLSL}
uniform vec3 uShirt; uniform vec3 uPants; uniform vec3 uHair; uniform vec3 uSkin; uniform vec3 uEye; uniform float uFogD2;
uniform int uHat; uniform int uPat; uniform ivec4 uEq; uniform int uFins; uniform int uSide;   // Garde-robe, équipements (js/look.js)
uniform int uFem;                   // silhouette « Fille » (js/look.js, BODIES) : cheveux longs, raie sur le côté, sourcils, lèvres
uniform int uWink;                  // photo en cours : l'œil gauche fermé (l'appareil est sur le droit)
const uint STAR[13] = uint[13](0x0180u, 0x03C0u, 0x03C0u, 0x07E0u, 0xFFFFu, 0x7FFEu, 0x3FFCu, 0x1FF8u, 0x0FF0u, 0x0FF0u, 0x1FF8u, 0x1E78u, 0x381Cu);   // étoile Motion Twin, 16 x 13 demi-pixels
const uint KLOGO[12] = uint[12](0x000u, 0x000u, 0x30Cu, 0x318u, 0x330u, 0x3E0u, 0x3E0u, 0x330u, 0x318u, 0x30Cu, 0x000u, 0x000u);   // le K du logo de Kube, 12 x 12 demi-pixels
uniform vec4 uTint;                 // teinte (brûlure dans la lave, noyade) : couleur, intensité
in float vShade; in vec2 vUV; flat in int vFace; in float vDist; in vec3 vPos; in vec3 vN;
out vec4 outColor;
// Montre Kwatch (lunettes « shaders ») : le personnage est éclairé comme les kubes (FS, lux) : soleil, ombre portée, lumière du
// ciel, nuit ; et son brouillard va vers le même ciel. Avant, ses couleurs restaient celles du jour, sans éclairage : la nuit et
// au loin, il ressortait clair, presque lumineux, sur un monde sombre.
uniform highp sampler2DShadow uShadow; uniform mat4 uLPV; uniform float uShadowTexel;
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform float uExp; uniform float uNight;
uniform vec2 uGlow;                 // lumière de la lave (x) et des kubes Lumière (y) là où se tient le personnage (0..1, Renderer._avatarGlow)
uniform vec2 uGlowK;                // sa force (Renderer.avGlowK)
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 skyDir(vec3 d) {
	float h = clamp(d.z, -0.2, 1.0);
	vec3 c = mix(uSkyHor, uSkyTop, smoothstep(-0.02, 0.4, h));
	float sd = max(dot(d, uSun), 0.0);
	return c + uSunCol * (pow(sd, 16.0) * (0.15 - uNight * 0.1) + pow(sd, 900.0 + uNight * 700.0) * (3.0 + uNight * 6.0));
}
float sunShadow(vec3 P) {
	vec4 l = uLPV * vec4(P, 1.0);
	vec3 s = l.xyz * 0.5 + 0.5;
	vec2 e = min(s.xy, 1.0 - s.xy);
	if (e.x < 0.0 || e.y < 0.0) return 1.0;
	float edge = smoothstep(0.0, 0.08, min(e.x, e.y));
	float sum = 0.0;
	const vec2 PO[4] = vec2[4](vec2(-0.94, -0.4), vec2(0.95, -0.77), vec2(-0.09, 0.93), vec2(0.34, 0.29));
	for (int i = 0; i < 4; i++) sum += texture(uShadow, vec3(s.xy + PO[i] * uShadowTexel * 1.6, s.z - 0.0012));
	return mix(1.0, sum / 4.0, edge);
}
// couleur finale d'un morceau du personnage (c : sa couleur, ombrage de la face pas encore appliqué), brouillard compris
vec3 avLit(vec3 c, float fog) {
	if (uLux == 0) return mix(sky(), c * vShade, fog);
	vec3 N = normalize(vN);
	float ndl = dot(N, uSun);
	// ombre portée adoucie : à l'ombre d'un arbre, un joueur reste reconnaissable (sinon presque noir, la lumière du ciel seule)
	float sh = ndl > 0.0 ? mix(0.7, 1.0, sunShadow(vPos + N * 0.06 + uSun * 0.03)) : 0.0;
	vec3 light = uAmb * (0.75 + 0.45 * N.z) * clamp(vShade * 1.15, 0.25, 1.0) + uSunCol * max(ndl, 0.0) * sh;   // un peu plus de lumière du ciel que les kubes
	// lave (orange) et kubes Lumière (blanc chaud) tout près : comme pour les kubes, plus faible sur une face en plein soleil
	vec2 g2 = uGlow * uGlow;
	float sunlit = clamp(max(ndl, 0.0) * sh * 2.5, 0.0, 1.0) * (1.0 - uNight);
	light += (vec3(1.0, 0.55, 0.2) * g2.x * uGlowK.x + vec3(1.0, 0.86, 0.62) * g2.y * uGlowK.y) * (1.0 - 0.75 * sunlit);
	vec3 col = pow(aces(pow(c, vec3(2.2)) * light * uExp), vec3(1.0 / 2.2));   // exposition et retour à l'écran, comme les kubes (sinon noir la nuit)
	vec3 fogc = pow(aces(skyDir(normalize(vPos)) * uExp), vec3(1.0 / 2.2));
	return mix(fogc, col, fog);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
	float fog = clamp(1.0 - (vDist * vDist) / uFogD2, 0.0, 1.0);
	if (fog <= 0.0) discard;
	// flash d'appareil photo : lumière ajoutée (uFlat : couleur, force), plus forte au centre de chaque face ; l'alpha de l'image
	// ne change pas (Montre : le ciel reste le ciel)
	if (uPart == 14) { vec2 d = vUV - 0.5; float k = exp(-dot(d, d) * 18.0) - 0.011; outColor = vec4(uFlat.rgb * uFlat.a * max(k, 0.0) * fog, 0.0); return; }
	if (uPart == 7) { outColor = vec4(uLux != 0 ? avLit(vec3(0.62, 0.84, 1.0), fog) : mix(sky(), vec3(0.62, 0.84, 1.0) * (0.75 + 0.35 * vShade), fog), 1.0); return; }   // goutte de sueur
	if (uPart == 6) {
		vec3 kc;
		if (uMirage == 1) { outColor = vec4(sky(), uLux != 0 ? 0.0 : 1.0); return; }
		if (uFlat.a > 0.0) { outColor = vec4(uFlat.rgb * uFlat.a * (vShade + 0.15) * fog, uFlat.a * fog); return; }   // comme les kubes spéciaux posés
		else {
			int tile = vFace == 4 ? uTiles.y : vFace == 5 ? uTiles.z : uTiles.x;
			ivec2 px = ivec2(tile % 16, tile / 16) * 16 + clamp(ivec2(vec2(vUV.x, 1.0 - vUV.y) * 16.0), ivec2(0), ivec2(15));
			vec4 tx = texelFetch(uTex, px, 0);
			if (tx.a < 0.5) discard;
			kc = tx.rgb;
		}
		outColor = vec4(avLit(kc, fog), 1.0);
		return;
	}
	ivec2 t = ivec2(clamp(floor(vUV * 8.0), 0.0, 7.0));   // pixel de la face (x de gauche à droite, y de bas en haut)
	// même dessin que colorAt (js/look.js), qui sert à l'aperçu de la Garde-robe
	int x = t.x, y = t.y, f = vFace;
	vec3 sk = uSkin, c = uSkin;
	int sx2 = 0, sy2 = 0;   // t-shirt Kube : case de la tuile du K
	float grain = 0.08;
	if (uPart == 3) {                                       // tête
		if (f == 4) c = uHair;
		else if (uFem == 1) {                               // fille : la tête du garçon, cheveux longs avec la raie sur le côté (sans frange), sourcils, lèvres
			if (f == 1) c = uHair;                          // derrière : tout en cheveux, ils continuent dans le dos (corps)
			else if (f == 2 || f == 3) c = (y >= 6 || x <= 3 || (x == 4 && y >= 2)) ? uHair : sk;   // côtés : jusqu'en bas derrière l'oreille
			else if (f == 0) {
				// raie à droite, mèche le long de la joue gauche
				if (y == 7 || (y == 6 && x != 5 && x != 6) || (x == 0 && y >= 2) || (x == 7 && y == 5)) c = uHair * (y == 6 && x == 4 ? 0.9 : 1.0);
				// sourcils : un trait d'un demi-pixel, un demi-pixel au-dessus de chaque œil
				else if (y == 5 && (x == 1 || x == 2 || x == 5 || x == 6) && fract(vUV.y * 8.0) >= 0.5) c = mix(uHair * 0.7, vec3(0.1, 0.07, 0.07), 0.3);
				else if (uWink == 1 && y == 4 && (x == 1 || x == 2)) c = sk * 0.55;        // œil gauche fermé (photo)
				else if (y == 4 && (x == 1 || x == 5)) c = vec3(0.96);                     // blanc des yeux (comme le garçon)
				else if (y == 4 && (x == 2 || x == 6)) c = uEye;                           // iris
				else if (y == 2 && x >= 3 && x <= 4) c = mix(sk, vec3(0.82, 0.36, 0.42), 0.5);   // lèvres
				else if (y == 3 && (x == 1 || x == 6)) c = mix(sk, vec3(1.0, 0.5, 0.52), 0.16);  // joues
				else if (y == 3 && x == 7) c = sk * 0.92;
			}
		}
		else if (f == 1) c = y >= 2 ? uHair : sk;
		else if (f == 2 || f == 3) c = (y >= 6 || (y >= 3 && x <= 2)) ? uHair : sk;
		else if (f == 0) {
			if (y == 7 || (y == 6 && (x == 0 || x == 7 || x == 3))) c = uHair;          // frange
			else if (uWink == 1 && y == 4 && (x == 1 || x == 2)) c = sk * 0.55;            // œil gauche fermé (photo)
			else if (y == 4 && (x == 1 || x == 5)) c = vec3(0.96);                       // blanc des yeux
			else if (y == 4 && (x == 2 || x == 6)) c = uEye;                             // pupilles
			else if (y == 2 && x >= 3 && x <= 4) c = sk * 0.72;                         // bouche
			else if (y == 3 && (x == 0 || x == 7)) c = sk * 0.92;
		}
		if (f == 5) c = sk * 0.85;
	} else if (uPart == 1) {                                // corps : t-shirt (motif), col, ceinture, bretelles, bandoulière
		if (y == 0) c = uPants * 0.7;
		else if (uFem == 1 && ((f == 1 && (y >= 3 || (y == 2 && x >= 2 && x <= 5))) || ((f == 2 || f == 3) && y >= 5 && x <= 1))) c = uHair * (f == 1 && (x == 0 || x == 7) ? 0.9 : 1.0);   // fille : cheveux longs dans le dos, la pointe arrondie
		else if ((uEq.w & 2) != 0 && ((f == 0 && x == y) || (f == 1 && x == 7 - y))) c = vec3(0.15, 0.12, 0.1);
		else if (uPat == 4) {
			if (f == 0 && y == 6 && x >= 2 && x <= 5) c = vec3(0.7, 0.1, 0.12);
			else if (f == 0 && x >= 3 && x <= 4 && y >= 2) c = vec3(0.95);
			else c = vec3(0.08, 0.08, 0.1);
		}
		else if (f == 0 && y == 7 && x >= 3 && x <= 4) c = sk;
		else if (uPat == 1) c = y % 2 == 0 ? vec3(0.93) : uShirt;
		else if (uPat == 2) {
			// t-shirt Motion Twin : blanc, une grosse étoile rouge sur la poitrine
			// étoile Motion Twin dessinée pixel par pixel, en demi-pixels du torse (16 x 24), sous le col
			int sx = clamp(int(vUV.x * 16.0), 0, 15), sy = 19 - clamp(int(vUV.y * 24.0), 0, 23);
			bool star = f == 0 && sy >= 0 && sy <= 12 && ((STAR[sy] >> uint(15 - sx)) & 1u) != 0u;
			c = star ? vec3(0.86, 0.1, 0.1) : vec3(0.94, 0.93, 0.9) * (y == 1 ? 0.9 : 1.0);
		}
		else if (uPat == 3) c = uShirt * ((((x >> 1) + (y >> 1)) & 1) != 0 ? 0.65 : 1.0);
		else if (uPat == 5 && f == 0 && (sx2 = int(vUV.x * 16.0) - 2) >= 0 && sx2 < 12 && (sy2 = 19 - int(vUV.y * 24.0)) >= 0 && sy2 < 12) {
			// t-shirt Kube : la tuile du K (bord doré, fond rouge, lettre crème), comme sur le logo
			if (sx2 == 0 || sx2 == 11 || sy2 == 0 || sy2 == 11) c = vec3(0.98, 0.78, 0.4);
			else c = ((KLOGO[sy2] >> uint(sx2)) & 1u) != 0u ? vec3(0.95, 0.82, 0.55) : vec3(0.93, 0.24, 0.12);
		}
		else c = y == 1 ? uShirt * 0.88 : uShirt;
	} else if (uPart == 4) {                                // cuisse : pantalon (ou maillot)
		c = uPants * (y == 7 ? 0.9 : 1.0);
	} else if (uPart == 5) {                                // haut du bras : manche
		if (uPat == 4) c = vec3(0.08, 0.08, 0.1);
		else if (uPat == 1) c = y % 2 == 0 ? vec3(0.93) : uShirt;
		else if (uPat == 2) c = vec3(0.94, 0.93, 0.9) * (y <= 1 ? 0.9 : 1.0);
		else if (uPat == 3) c = uShirt * ((((x >> 1) + (y >> 1)) & 1) != 0 ? 0.65 : 1.0);
		else c = uShirt * (y <= 1 ? 0.88 : 1.0);
	} else if (uPart == 2) {                                // avant-bras : peau, la main en bas (gants, montre)
		vec3 g = uEq.z >= 3 ? vec3(0.78, 0.6, 0.33) : uEq.z == 2 ? vec3(0.66, 0.49, 0.27) : vec3(0.72, 0.55, 0.3);
		if (y <= 1 || f == 5) c = uEq.z > 0 ? g : sk * 0.94;
		else if (uEq.z > 0 && y == 2) c = g * 0.8;
		else if ((uEq.w & 1) != 0 && uSide == 0 && y == 3) c = f == 0 && x >= 3 && x <= 4 ? vec3(0.93, 0.9, 0.78) : vec3(0.45, 0.28, 0.15);
		else c = sk;
	} else if (uPart == 0) {                                // jambe : pantalon, chaussure (baskets, semelles Kraft)
		if (y <= 1 || f == 5) {
			int b = uEq.y;
			vec3 sole = (uEq.w & 8) != 0 ? vec3(0.78, 0.6, 0.3) : b > 0 ? vec3(0.93) : vec3(0.22, 0.17, 0.14);
			if (y == 0 || f == 5) c = sole;
			else if (b > 0 && f == 0 && x >= 3 && x <= 4) c = b == 3 ? vec3(0.9, 0.72, 0.2) : vec3(0.95);   // lacets
			else c = b == 1 ? vec3(0.78, 0.18, 0.16) : b == 2 ? vec3(0.36, 0.45, 0.58) : b == 3 ? vec3(0.1) : vec3(0.22, 0.17, 0.14);
		} else {
			c = uPants;
			if (y == 2) c *= 0.82;
		}
	} else if (uPart == 8) {                                // sac à dos (couleur selon le niveau)
		int l = clamp(uEq.x, 1, 6);
		vec3 b = vec3(0.45, 0.53, 0.24) * (1.05 - 0.05 * float(l));
		if (f == 1 && x >= 2 && x <= 5 && y >= 1 && y <= 3) c = b * 0.78;   // poche
		else if (f == 1 && y == 5 && (x == 2 || x == 5)) c = l == 6 ? vec3(0.95, 0.78, 0.25) : vec3(0.3, 0.25, 0.15);   // boucles
		else c = y == 6 ? b * 0.85 : b;
	} else if (uPart == 10) {                               // appareil photo
		c = f == 0 && x >= 3 && x <= 4 && y >= 3 && y <= 4 ? vec3(0.3, 0.45, 0.6) : f == 0 && x >= 2 && x <= 5 && y >= 2 && y <= 5 ? vec3(0.08) : vec3(0.82, 0.72, 0.55);
	} else if (uPart == 15) {                               // mèche de la fille, devant l'épaule (js/look.js, FEM_LOCK)
		c = uHair * (y <= 1 ? 0.9 : 1.0) * (f == 5 ? 0.85 : 1.0);
	} else if (uPart == 11) {                               // palmes
		c = y >= 6 ? vec3(0.1) : uFins == 2 ? vec3(0.8, 0.15, 0.15) : uFins >= 3 ? vec3(0.86, 0.68, 0.15) : vec3(0.15, 0.42, 0.78);
	} else {                                                // chapeaux : 9 calotte, 12 bord, 13 pompon
		bool side = f < 4;
		if (uHat == 1) c = uPart == 12 ? vec3(0.6, 0.12, 0.12) : (f == 0 && y >= 3 && y <= 5 && x >= 3 && x <= 4 ? vec3(0.95) : vec3(0.78, 0.16, 0.16));
		else if (uHat == 2) c = uPart == 12 ? vec3(0.83, 0.72, 0.38) : (y <= 2 && side ? vec3(0.55, 0.2, 0.15) : vec3(0.9, 0.78, 0.42));
		else if (uHat == 3) c = uPart == 13 ? vec3(0.94) : (y <= 1 && side ? vec3(0.9) : vec3(0.2, 0.55, 0.4));
		else if (uHat == 4) c = uPart == 12 ? vec3(0.88, 0.7, 0.08) : uPart == 13 ? vec3(0.98, 0.84, 0.2) : vec3(0.96, 0.78, 0.1);   // casque de chantier
		else if (uHat == 6) {                               // casquette à hélice : quartiers de couleur, hélice rouge
			if (uPart == 13) c = vec3(0.85, 0.15, 0.15);
			else if (y == 0 && side) c = vec3(0.95);
			else if (f == 4) c = (x < 4) != (y < 4) ? vec3(0.85, 0.2, 0.2) : vec3(0.2, 0.4, 0.8);
			else c = f == 0 ? vec3(0.85, 0.2, 0.2) : f == 1 ? vec3(0.2, 0.4, 0.8) : f == 2 ? vec3(0.95, 0.8, 0.2) : vec3(0.25, 0.65, 0.3);
		}
		else if (uHat == 7) {                               // casque viking : fer, bandeau de cuir, cornes
			if (uPart == 13) c = vec3(0.92, 0.87, 0.72) * (y >= 6 ? 0.85 : 1.0);
			else if (side && y <= 1) c = vec3(0.45, 0.3, 0.15);
			else if (f == 0 && x >= 3 && x <= 4) c = vec3(0.45, 0.47, 0.5);
			else c = vec3(0.62, 0.64, 0.68);
		}
		else if (uHat == 8) c = uPart == 9 && side && y <= 1 ? vec3(0.65, 0.08, 0.1) : vec3(0.1, 0.1, 0.12);   // haut-de-forme
		else if (uHat == 9)                                 // chapeau de sorcier : violet semé d'étoiles
			c = uPart == 9 && side && (x * 3 + y * 5 + f * 7) % 11 == 0 ? vec3(0.98, 0.85, 0.3) : uPart == 12 ? vec3(0.24, 0.15, 0.42) : vec3(0.32, 0.2, 0.56);
		else {
			if (!side || (y >= 4 && (x & 1) == 1)) discard;   // couronne : pointes, ouverte en haut
			c = f == 0 && y >= 1 && y <= 2 && x >= 3 && x <= 4 ? vec3(0.8, 0.1, 0.15) : vec3(0.95, 0.75, 0.2);
		}
	}
	c *= 1.0 - grain + 2.0 * grain * hash(vec2(t) + float(vFace) * 13.0 + float(uPart) * 71.0);
	c = mix(c, uTint.rgb, uTint.a);
	outColor = vec4(avLit(c, fog), 1.0);   // même éclairage et même brouillard que le monde
}`;

const FADE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

// ------------------------------------------------------------------ personnage (aussi pour l'aperçu 3D de la Garde-robe, js/avatar3d.js)
// personnage en 10 morceaux (en kubes ; x = devant, z = haut) : cuisses + mollets (genoux), bras + avant-bras (coudes),
// corps, tête. Angles fournis par game.animOther : legL/legR (hanches), kneeL/kneeR, armL/armR (épaules),
// elbowL/elbowR, rollR (bras qui rentre), lean (buste), twist (épaules), bob (rebond), pitch, headYaw
// proportions de Minecraft (1 pixel = 1,8 / 32 kube) : tête 8x8x8, corps 8x12x4, bras et jambes 4x12x4 collés au corps.
// Bras et jambes en deux morceaux (genou / coude) seulement pour la nage et les chutes ; tendus sinon, comme Minecraft.
const PX = 1.8 / 32, HIP = 12 * PX, KNEE = 6 * PX, NECK = 24 * PX, ARMTOP = 24 * PX, SHOULDER = 22 * PX, ELBOW = 18 * PX;
const W4 = 4 * PX, LY = 2 * PX, AY = 6 * PX;
const AVATAR_PARTS = [
	{ part: 4, size: [W4, W4, HIP - KNEE], off: [0, LY, KNEE], pivot: [0, LY, HIP], ang: 'legL' },
	{ part: 0, size: [W4, W4, KNEE + 0.005], off: [0, LY, 0], pivot: [0, LY, HIP], ang: 'legL', joint: [0, LY, KNEE], jang: 'kneeL' },
	{ part: 4, size: [W4, W4, HIP - KNEE], off: [0, -LY, KNEE], pivot: [0, -LY, HIP], ang: 'legR' },
	{ part: 0, size: [W4, W4, KNEE + 0.005], off: [0, -LY, 0], pivot: [0, -LY, HIP], ang: 'legR', joint: [0, -LY, KNEE], jang: 'kneeR' },
	{ part: 1, size: [W4, 8 * PX, NECK - HIP], off: [0, 0, HIP], lean: 1 },
	{ part: 5, size: [W4, W4, ARMTOP - ELBOW], off: [0, AY, ELBOW], pivot: [0, AY, SHOULDER], ang: 'armL', lean: 1, roll: 'rollL' },
	{ part: 2, size: [W4, W4, ELBOW - HIP + 0.005], off: [0, AY, HIP], pivot: [0, AY, SHOULDER], ang: 'armL', joint: [0, AY, ELBOW], jang: 'elbowL', lean: 1, roll: 'rollL' },
	{ part: 5, size: [W4, W4, ARMTOP - ELBOW], off: [0, -AY, ELBOW], pivot: [0, -AY, SHOULDER], ang: 'armR', lean: 1, roll: 'rollR' },
	{ part: 2, size: [W4, W4, ELBOW - HIP + 0.005], off: [0, -AY, HIP], pivot: [0, -AY, SHOULDER], ang: 'armR', joint: [0, -AY, ELBOW], jang: 'elbowR', lean: 1, roll: 'rollR' },
	{ part: 3, size: [8 * PX, 8 * PX, 8 * PX], off: [0, 0, NECK], pivot: [0, 0, NECK], ang: 'pitch', lean: 1, head: 1 },
	{ part: 6, size: [0.22, 0.22, 0.22], off: [0.12, -AY, HIP - 0.17], pivot: [0, -AY, SHOULDER], ang: 'armR', joint: [0, -AY, ELBOW], jang: 'elbowR', lean: 1, roll: 'rollR', held: 1 },
];
// silhouette « Fille » (js/look.js, BODIES) : un peu plus fine, toujours d'un seul tenant. Corps 7,6 pixels de large au lieu de 8
// (3,9 d'épaisseur), jambes 3,85 au lieu de 4, bras 3,6 au lieu de 4, collés au corps ; la tête ne change pas
const AY_F = 5.6 * PX, LY_F = 1.925 * PX;
const AVATAR_PARTS_F = AVATAR_PARTS.map(pt => {
	const arm = pt.part === 2 || pt.part === 5 || pt.part === 6, leg = pt.part === 0 || pt.part === 4;
	if (!arm && !leg && pt.part !== 1) return pt;
	const y = v => {
		if (!v) return v;
		const a = Math.abs(v[1]);
		return Math.abs(a - AY) < 1e-9 ? [v[0], Math.sign(v[1]) * AY_F, v[2]] : Math.abs(a - LY) < 1e-9 ? [v[0], Math.sign(v[1]) * LY_F, v[2]] : v;
	};
	const size = pt.part === 6 ? pt.size : pt.part === 1 ? [3.9 * PX, 7.6 * PX, pt.size[2]] : arm ? [3.85 * PX, 3.6 * PX, pt.size[2]] : [3.85 * PX, 3.85 * PX, pt.size[2]];
	return { ...pt, size, off: y(pt.off), pivot: y(pt.pivot), joint: y(pt.joint) };
});
// cube unité, 6 sommets par face : position, puis ombrage, u, v, face avant (+x = devant)
export function avatarCube(gl) {
	const faces = [
		{ n: [1, 0, 0], sh: 0.85, front: 1 }, { n: [-1, 0, 0], sh: 0.7 }, { n: [0, 1, 0], sh: 0.78 },
		{ n: [0, -1, 0], sh: 0.78 }, { n: [0, 0, 1], sh: 1 }, { n: [0, 0, -1], sh: 0.5 },
	];
	const v = [];
	for (const [fi, f] of faces.entries()) {
		const ax = f.n.findIndex(x => x !== 0), side = f.n[ax] > 0 ? 1 : 0;
		const [ua, va] = [0, 1, 2].filter(i => i !== ax);
		for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
			const p = [0, 0, 0];
			p[ax] = side; p[ua] = a; p[va] = b;
			// sur la face avant, u suit la largeur (y inversé : la gauche du personnage) et v la hauteur
			v.push(...p, f.sh, f.front ? 1 - p[1] : a, f.front ? p[2] : b, fi);
		}
	}
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	const buf = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buf);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
	gl.enableVertexAttribArray(1);
	gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
	gl.bindVertexArray(null);
	return vao;
}
export function compileAvatar(gl) {
	const A = compile(gl, AV_VS, AV_FS);
	// sampler2DShadow : jamais sur l'unité de l'atlas (0), même sans la Montre (deux types sur une unité = rien n'est dessiné)
	gl.useProgram(A.p); gl.uniform1i(A.u.uShadow, 2);
	return A;
}
// un personnage (champs de game.animOther et de look.avatarLook) ; origin : position de ses pieds par rapport à l'œil.
// held : kube en main (uniformes déjà réglés) ; glass : ce kube est en verre teinté
export function drawAvatar(gl, u, p, origin, held = false, glass = false) {
	// uniformes : seulement ceux qui changent (u._last : valeurs déjà envoyées pendant ce lot de personnages, voir _drawAvatars ;
	// sans lot, tout est envoyé). D'un morceau à l'autre, la plupart restent les mêmes (rotations à 0, même angle du corps...)
	const L = u._last;
	const f4 = (n, a, b, c, d) => {
		if (L) { const o = L[n]; if (o) { if (o[0] === a && o[1] === b && o[2] === c && o[3] === d) return; o[0] = a; o[1] = b; o[2] = c; o[3] = d; } else L[n] = [a, b, c, d]; }
		gl.uniform4f(u[n], a, b, c, d);
	};
	const f3 = (n, a, b, c) => {
		if (L) { const o = L[n]; if (o) { if (o[0] === a && o[1] === b && o[2] === c) return; o[0] = a; o[1] = b; o[2] = c; } else L[n] = [a, b, c]; }
		gl.uniform3f(u[n], a, b, c);
	};
	const f2 = (n, a, b) => {
		if (L) { const o = L[n]; if (o) { if (o[0] === a && o[1] === b) return; o[0] = a; o[1] = b; } else L[n] = [a, b]; }
		gl.uniform2f(u[n], a, b);
	};
	const i1 = (n, a) => { if (L) { if (L[n] === a) return; L[n] = a; } gl.uniform1i(u[n], a); };
	const i4 = (n, a, b, c, d) => {
		if (L) { const o = L[n]; if (o) { if (o[0] === a && o[1] === b && o[2] === c && o[3] === d) return; o[0] = a; o[1] = b; o[2] = c; o[3] = d; } else L[n] = [a, b, c, d]; }
		gl.uniform4i(u[n], a, b, c, d);
	};
	const crouch = p.sneak || 0;
	const tint = p.tint || [0, 0, 0, 0];
	f4('uTint', tint[0], tint[1], tint[2], tint[3]);
	f3('uShirt', p.shirt[0], p.shirt[1], p.shirt[2]); f3('uPants', p.pants[0], p.pants[1], p.pants[2]);
	f3('uHair', p.hair[0], p.hair[1], p.hair[2]); f3('uSkin', p.skin[0], p.skin[1], p.skin[2]);
	const eye = p.eye || (p.fem ? [0.2, 0.48, 0.38] : [0.16, 0.22, 0.45]);
	f3('uEye', eye[0], eye[1], eye[2]);
	// Garde-robe et équipements visibles (js/look.js) : chapeau, motif, sac, baskets, gants, drapeaux, palmes
	const eq = p.eq || [0, 0, 0, 0];
	i1('uHat', p.hat || 0); i1('uPat', p.pat || 0); i4('uEq', eq[0], eq[1], eq[2], eq[3]);
	i1('uFins', p.fins || 0);
	i1('uWink', (p.camB || 0) > 0.9 ? 1 : 0);
	i1('uFem', p.fem || 0);
	// sneak : posture de discrétion, corps droit à peine voûté (pivot au cou, les jambes restent dessous),
	// genoux à peine fléchis (game.animOther) ; aucun mouvement du bassin
	const body = p.bodyA ?? p.a, twist = p.twist || 0, sneakA = 0;
	const lean = (p.lean || 0) - sneakA, leanZ = crouch > 0.01 ? NECK : HIP;
	const legBack = -Math.sin(sneakA) * (NECK - HIP), mcRaise = (1 - Math.cos(sneakA)) * (NECK - HIP);
	// nage : le personnage s'enfonce, la surface de l'eau cache le bas du corps ; noyade / lave : il coule
	f3('uOrigin', origin[0], origin[1], origin[2]);
	const extra = lookParts(p);
	const base = p.fem ? AVATAR_PARTS_F : AVATAR_PARTS;
	for (const pt of extra.length ? base.concat(extra) : base) {
		if (pt.held && !held) continue;
		// verre teinté : dessiné transparent (couleur prémultipliée, sans écrire la profondeur)
		const gl2 = pt.held && glass;
		if (gl2) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
		const legs = pt.part === 0 || pt.part === 4 || pt.part === 11;
		const yaw = body + (legs ? 0 : twist) + (pt.head ? (p.headYaw || 0) - twist : 0);
		f2('uRot', Math.cos(yaw), Math.sin(yaw));
		f3('uSize', pt.size[0], pt.size[1], pt.size[2]);
		const back = legs ? legBack : 0, up = legs ? mcRaise : 0;   // jambes reculées sous le buste (pieds au sol)
		f3('uOff', pt.off[0] + back, pt.off[1], pt.off[2] + up);
		let a = pt.ang ? (p[pt.ang] || 0) : 0;
		if (pt.head) a -= lean;                   // la tête compense l'inclinaison du buste
		const pv = pt.pivot || [0, 0, 0], jt = pt.joint || [0, 0, 0];
		f4('uRotK', jt[0] + back, jt[1], jt[2] + up, pt.jang ? (p[pt.jang] || 0) : 0);
		f4('uRoll', pv[0], pv[1], pv[2], pt.roll ? (p[pt.roll] || 0) : 0);
		f4('uRotA', pv[0] + back, pv[1], pv[2] + up, a);
		f4('uRotB', 0, 0, leanZ, pt.lean ? lean : 0);
		i1('uPart', pt.part);
		i1('uSide', pt.ang === 'armL' ? 0 : 1);   // montre au poignet gauche
		gl.drawArrays(gl.TRIANGLES, 0, 36);
		if (gl2) { gl.disable(gl.BLEND); gl.depthMask(true); }
	}
}

// contexte WebGL perdu (iPhone / iPad : trop d'onglets ou de mémoire utilisée) : le navigateur ne crée plus rien, createShader
// rend null. Erreur marquée glLost : la page de jeu se recharge une fois (js/pages/jouer.js).
export const glLost = () => Object.assign(new Error("le navigateur a coupé la 3D (contexte WebGL perdu)"), { glLost: true });

// compilation en deux temps : compileStart lance le travail sans attendre (le navigateur compile pendant que le jeu tourne),
// compileEnd attend le résultat au premier usage. Un programme compilé seulement au moment où il sert (en mettant la Montre)
// bloquait le jeu le temps de la compilation : plusieurs dixièmes de seconde sur une puce de portable
function compileStart(gl, vs, fs) {
	if (gl.isContextLost()) throw glLost();
	const p = gl.createProgram(), sh = [];
	for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
		const s = gl.createShader(type);
		if (!s || !p) throw glLost();
		gl.shaderSource(s, src);
		gl.compileShader(s);
		gl.attachShader(p, s);
		sh.push(s);
	}
	gl.linkProgram(p);
	return { p, sh };
}
function compileEnd(gl, { p, sh }) {
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
		for (const s of sh) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
		if (gl.isContextLost()) throw glLost();
		throw new Error(gl.getProgramInfoLog(p));
	}
	const u = {};
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const info = gl.getActiveUniform(p, i);
		const name = info.name.replace(/\[0\]$/, '');
		u[name] = gl.getUniformLocation(p, info.name);
	}
	return { p, u };
}
function compile(gl, vs, fs) { return compileEnd(gl, compileStart(gl, vs, fs)); }

// ------------------------------------------------------------------ Renderer
export class Renderer {
	constructor(canvas, atlasImage, blocks) {
		this.canvas = canvas;
		// écran sans profondeur ni copie gardée : le monde est dessiné dans un tampon à part (this.fb), l'écran ne reçoit que la
		// recopie finale, redessinée entièrement à chaque image (les photos le lisent juste après l'avoir dessiné). Deux images
		// pleine taille de moins en mémoire graphique (téléphones), et plus de recopie de l'écran à chaque image
		// (high-performance : sur un portable à deux cartes graphiques, la plus puissante plutôt que celle du processeur)
		const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
		if (!gl) throw new Error('WebGL2 indisponible');
		if (gl.isContextLost()) throw glLost();
		this.gl = gl;
		this.blocks = blocks;
		this.fov = 60 * Math.PI / 180;   // champ horizontal de Render.hx
		this.vfov = 0;                    // option du portage : champ vertical fixe en degrés (0 = rendu d'origine)
		this.anyShape = false;            // téléphone, tablette : la vue prend la forme de l'écran, même très allongé
		this.viewDist = 96;               // le brouillard est opaque à 90 kubes (8160 = 90,3²)
		this.fogD2 = 8160;
		this.maxLod = 4;
		// puce de téléphone (rendu par tuiles : Apple, Mali, Adreno, PowerVR...) : elle élimine elle-même les faces cachées avant de
		// les colorier ; la pré-passe de profondeur n'y fait que redessiner tous les kubes une 2e fois, sans rien gagner (mesuré
		// sur iPhone, mode ?diag). Même image avec ou sans pré-passe
		{
			const dbg = gl.getExtension('WEBGL_debug_renderer_info');
			const gpu = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
			this.tiled = /Apple|Mali|Adreno|PowerVR|Immortalis|Xclipse|Maleoon/i.test(gpu);
		}
		// envoi anticipé du travail à la carte graphique (voir render) : sur une puce de téléphone. Pas sur ordinateur : rien de
		// gagné (mesuré sur RTX), et la minuterie de la carte (résolution automatique, _autoRes) y compterait les attentes entre
		// deux envois
		this.earlyFlush = this.tiled ? 1 : 0;
		// variantes sans « discard » des kubes pleins (voir variant), quand il n'y a pas de pré-passe : aussi sur ordinateur depuis le
		// 2026-12-14 (une carte qui sait sauter les pixels cachés ne le fait pas pour un shader qui peut jeter un pixel). Mesuré sur
		// RTX 4070 en 1920 x 1080 sans pré-passe : Montre Jour -14 %, Nuit -5 %, sans Montre pareil ; même image (comparée pixel par pixel :
		// aucune différence avec la Montre)
		this.ndOk = true;
		// plus grande image possible : 2048 pixels seulement dans un Firefox protégé contre le pistage (au-delà, la vue restait noire)
		this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS)) || 2048;
		this.bufW = 400; this.bufH = 300; // taille de la vue du jeu d'origine (420x320 moins le cadre)
		// mode HD : part de la taille de l'écran calculée (1 = tous ses pixels), ou 'auto' (voir _autoRes)
		this.res = 'auto';
		this.autoScale = 1;
		this.chunks = new Map();
		this.triCount = 0;

		// tables par id de bloc
		const n = blocks.length;
		this.kind = new Uint8Array(n).fill(255);
		this.waterId = NAMES.indexOf('BWater'); this.lavaId = NAMES.indexOf('BLava'); this.lightId = NAMES.indexOf('BLight'); this.chestId = NAMES.indexOf('BChest');
		this.sandTile = (blocks[NAMES.indexOf('BDesert')] || {}).up || 0;   // fond marin des lunettes « shaders »
		// feuillages qui ondulent (Montre Kwatch) : 1 = tout le kube (feuilles, lianes : en l'air), 2 = seulement le haut
		// (herbes : le pied reste planté). Fleurs et arbuste sec : kubes de sol pleins, ils ne bougent pas (sinon fentes)
		this.leafy = new Uint8Array(n);
		this.glowy = new Uint8Array(n);   // kubes qui brillent dans le noir
		for (const nm of ['BLight']) { const i = NAMES.indexOf(nm); if (i > 0) this.glowy[i] = 1; }
		for (let id = 1; id < n; id++) {
			const l = (blocks[id] && blocks[id].label) || '';
			if (/^(Feuilles|Lianes)/.test(l)) this.leafy[id] = 1;
			else if (/^Herbes/.test(l)) this.leafy[id] = 2;
		}
		this.specialIndex = new Int8Array(n).fill(-1);
		const specials = [];
		for (let id = 1; id < n; id++) {
			const b = blocks[id];
			this.kind[id] = b.kind;
			if (b.kind === K_SPECIAL) {
				this.specialIndex[id] = specials.length;
				specials.push(b);
			}
		}
		this.specialColors = new Float32Array(32);
		this.specialMult = new Float32Array(8);
		specials.forEach((b, i) => {
			const [a, r, g, bl] = b.special.argb;
			this.specialColors.set([r / 255, g / 255, bl / 255, a / 255], i * 4);
			this.specialMult[i] = b.special.mult;
		});

		this._progs = {};
		this.prog = this._worldProg(0, 0);   // (la variante de la Montre : lancée en fin de construction, voir _precompile)
		this.skyProg = compile(gl, QUAD_VS, SKY_FS);
		this.fadeProg = compile(gl, QUAD_VS, FADE_FS);
		this.blitProg = compile(gl, QUAD_VS, BLIT_FS);
		this.fxProg = compile(gl, QUAD_VS, FX_FS);
		this.prepProg = compile(gl, QUAD_VS, PREP_FS);
		this.shadowProg = compile(gl, variant(SHADOW_VS, 0), variant(SHADOW_FS, 0));
		this.shadowFb = null;
		this._fx = 0;   // lunettes portées (GLASSES), 0 = aucune (voir fx)
		this._initAvatars();

		// tampon de rendu (400 x 300 comme l'original, ou taille de l'écran en mode HD)
		this.hd = false;
		this.fb = null;
		this._allocFB(this.bufW, this.bufH);

		// texture atlas
		this.tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		// place de tous les niveaux réservée d'avance : ajoutés un par un, les niveaux 2 à 4 sortaient faux sous Windows (Direct3D)
		gl.texStorage2D(gl.TEXTURE_2D, this.maxLod + 1, gl.RGBA8, atlasImage.width, atlasImage.height);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlasImage);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		this.atlasW = atlasImage.width; this.atlasH = atlasImage.height;
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

		// quad plein écran
		this.quadVao = gl.createVertexArray();
		gl.bindVertexArray(this.quadVao);
		const qb = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, qb);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		gl.bindVertexArray(null);
		this._atlasMips();

		this.indexBuf = gl.createBuffer();
		this.indexQuads = 0;
		this._ensureIndices(65536);

		// cube de sélection (créé à la volée)
		this.selVao = gl.createVertexArray();
		this.selBuf = gl.createBuffer();
		this._precompile();
	}

	// programme du monde : lux 1 avec la Montre Kwatch (wt, nd : voir variant), compilé au
	// premier usage : sans la Montre, le gros shader de ses lunettes n'est jamais compilé
	// (wt : voir variant ; avec la Montre, 1 pour la terre et 2 pour la surface de l'eau)
	_worldProg(lux, wt = 0, nd = 0) {
		const k = lux * 3 + wt + nd * 6;
		let P = this._progs[k];
		if (!P || !P.u) {
			const gl = this.gl;
			P = this._progs[k] = compileEnd(gl, P || compileStart(gl, variant(VS, lux, wt, nd), variant(FS, lux, wt, nd)));
			if (P.u.uShadow) { gl.useProgram(P.p); gl.uniform1i(P.u.uShadow, 2); }   // sampler2DShadow : jamais sur l'unité de l'atlas
			if (P.u.uHash) { gl.useProgram(P.p); gl.uniform1i(P.u.uHash, 6); }   // table du bruit lisse (voir hashTable), unité 6
		}
		return P;
	}
	// programmes servis plus tard (Montre Kwatch, flou en mouvement du mode 2010) : lancés dès le départ, sans attendre (voir
	// compileStart), pour ne pas geler le jeu quand on met la Montre
	_precompile() {
		const gl = this.gl;
		gl.getExtension('KHR_parallel_shader_compile');   // (là où il existe : compilation sur d'autres cœurs)
		for (const wt of [1, 2]) if (!this._progs[3 + wt]) this._progs[3 + wt] = compileStart(gl, variant(VS, 1, wt), variant(FS, 1, wt));
		// (les variantes sans « discard » des kubes pleins, voir variant et ndOk)
		if (this.ndOk) for (const [l, wt] of [[0, 0], [1, 1], [1, 2]]) if (!this._progs[l * 3 + wt + 6]) this._progs[l * 3 + wt + 6] = compileStart(gl, variant(VS, l, wt, 1), variant(FS, l, wt, 1));
		this._maskStart = this._maskStart || [compileStart(gl, QUAD_VS, MASKR_FS), compileStart(gl, QUAD_VS, MASKD_FS)];
		this._sepStart = this._sepStart || compileStart(gl, QUAD_VS, SEP_FS);
		this._bloomStart = this._bloomStart || compileStart(gl, QUAD_VS, BLOOM_FS);
	}

	// niveaux réduits de l'atlas (8, 4, 2, 1 pixels par kube), chacun tiré du précédent par groupes de 2 x 2 pixels : les textures
	// voisines ne se mélangent jamais ; la couleur est moyennée sur les pixels opaques (pas de bords sombres aux feuilles).
	// Faits par la carte graphique, sans relire d'image (getImageData) : un Firefox protégé contre le pistage
	// (privacy.resistFingerprinting, LibreWolf, Tor) y répond par des couleurs au hasard, et tout était rayé de blanc et de rose au loin
	_atlasMips() {
		const gl = this.gl, M = compile(gl, QUAD_VS, MIP_FS), fb = gl.createFramebuffer();
		gl.useProgram(M.p);
		gl.uniform1i(M.u.uTex, 0);
		gl.activeTexture(gl.TEXTURE0);
		gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
		gl.bindVertexArray(this.quadVao);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		let prev = this.tex;   // niveau précédent : l'atlas, puis une texture à part pour chaque niveau (on ne relit jamais celle qu'on remplit)
		for (let lv = 1; lv <= this.maxLod; lv++) {
			const w = this.atlasW >> lv, h = this.atlasH >> lv, tmp = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, tmp);
			gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tmp, 0);
			gl.bindTexture(gl.TEXTURE_2D, prev);
			gl.viewport(0, 0, w, h);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.bindTexture(gl.TEXTURE_2D, this.tex);
			gl.copyTexSubImage2D(gl.TEXTURE_2D, lv, 0, 0, 0, 0, w, h);
			if (prev !== this.tex) gl.deleteTexture(prev);
			prev = tmp;
		}
		gl.deleteTexture(prev);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.deleteFramebuffer(fb); gl.deleteProgram(M.p);
		gl.bindVertexArray(null);
	}

	// Montre Kwatch (1 Jour, 2 Crépuscule, 3 Nuit) : astre (soleil ou lune), couleurs de sa lumière, du ciel et de l'ambiance
	_luxParams() {
		if (this.fx === 4) return this._luxReal();
		const P = [null,
			{ az: 2.25, el: 0.72, sunCol: [2.3, 2.05, 1.75], amb: [0.28, 0.38, 0.62], top: [0.08, 0.24, 0.72], hor: [0.32, 0.5, 0.86], exp: 0.75 },
			// crépuscule adouci (il fatiguait les yeux) : soleil moins orange et moins fort, horizon moins éblouissant, ombres plus bleues
			{ az: 2.6, el: 0.2, sunCol: [1.75, 1.15, 0.72], amb: [0.3, 0.3, 0.48], top: [0.12, 0.12, 0.32], hor: [0.68, 0.46, 0.4], exp: 0.85 },
			// nuit : la lune éclaire (ombres comprises), ciel bleu nuit étoilé ; exposition relevée pour que l'on y voie encore
			{ az: 0.9, el: 0.62, sunCol: [0.42, 0.55, 0.95], amb: [0.07, 0.1, 0.22], top: [0.004, 0.007, 0.03], hor: [0.03, 0.05, 0.13], exp: 1.9, night: 1 },
		][this.fx] || null;
		if (!P) return null;
		const sun = [Math.cos(P.az) * Math.cos(P.el), Math.sin(P.az) * Math.cos(P.el), Math.sin(P.el)];
		const t = this.tune();   // réglages du joueur (panneau « Lumière ») : luminosité, soleil, ombres
		const b = TUNE_BASE[this.fx] || TUNE0;
		return { ...P, exp: P.exp * b.exp * t.exp, sunCol: P.sunCol.map(v => v * b.sun * t.sun), amb: P.amb.map(v => v * t.amb), sun, night: P.night || 0 };
	}
	// mode Temps réel (4) : la lumière de l'heure réelle de Paris (soleil.js). rtAt : instant figé (photo en cours, ou essai : une
	// heure forcée) ; sinon maintenant. La lumière de base (TUNE_BASE) est déjà comprise dans luxAt
	_luxReal() {
		const P = luxAt(this.rtNow());
		const sun = [Math.cos(P.az) * Math.cos(P.el), Math.sin(P.az) * Math.cos(P.el), Math.sin(P.el)];
		const t = this.tune();
		return { ...P, exp: P.exp * t.exp, sunCol: P.sunCol.map(v => v * t.sun), amb: P.amb.map(v => v * t.amb), sun };
	}
	// instant dont le mode Temps réel montre la lumière : rtAt s'il est figé, sinon l'heure qui défile (accélérée en mode essai)
	rtNow() {
		if (this.rtAt != null) return this.rtAt;
		const c = this.rtClock;
		return c ? c.sim + (Date.now() - c.real) * c.speed : Date.now();
	}
	// essai (admin) : l'heure défile speed fois plus vite à partir de l'heure montrée maintenant ; 1 : retour à l'heure réelle
	setRtSpeed(speed) {
		const now = this.rtNow();
		this.rtClock = speed > 1 ? { speed, real: Date.now(), sim: now } : null;
	}
	// réglages de la lumière du mode en cours (Montre Kwatch), choisis par le joueur sous le jeu ; 1 partout = rendu prévu
	tune() { return (this.fx && this.tunes && this.tunes[this.fx]) || TUNE0; }
	// carte d'ombre vue du soleil (orthographique, 2 x SHR kubes de côté autour de la caméra, alignée sur ses texels pour
	// que les ombres ne scintillent pas quand on bouge), dans le repère centré sur la caméra comme le reste du rendu
	_shadowPass(eye, time, L, pv) {
		// carte de 1024 x 1024 au lieu de 2048 quand la résolution automatique a dû baisser l'image à 70 % ou moins (carte
		// graphique lente) : quatre fois moins de points à remplir, des ombres un peu plus douces, dans une image déjà réduite
		const SIZE = this.hd && this.res === 'auto' && !this.forceSize && this._autoOk() && this.autoScale <= 0.7 ? 1024 : 2048;
		const gl = this.gl, SHR = 72, ZR = 96;
		if (this.shadowFb && this._shSize !== SIZE) {
			gl.deleteFramebuffer(this.shadowFb); gl.deleteTexture(this.shadowTex); this.shadowFb = null;
		}
		this._shSize = SIZE;
		if (!this.shadowFb) {
			this.shadowTex = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SIZE, SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
			this.shadowFb = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
		}
		const f = [-L[0], -L[1], -L[2]];
		let r = [f[1], -f[0], 0];   // cross(f, haut)
		const rl = Math.hypot(r[0], r[1]) || 1; r = [r[0] / rl, r[1] / rl, 0];
		const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
		const texel = 2 * SHR / SIZE;
		const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
		const ex = dot(r, eye), ey = dot(u, eye);
		const sx = ex - texel * Math.floor(ex / texel), sy = ey - texel * Math.floor(ey / texel);
		const rows = [[r[0] / SHR, r[1] / SHR, r[2] / SHR, sx / SHR], [u[0] / SHR, u[1] / SHR, u[2] / SHR, sy / SHR], [f[0] / ZR, f[1] / ZR, f[2] / ZR, 0], [0, 0, 0, 1]];
		const m = new Float32Array(16);
		for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) m[c * 4 + rr] = rows[rr][c];
		this.lpv = m; this.shadowTexel = 1 / SIZE;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
		gl.viewport(0, 0, SIZE, SIZE);
		gl.clear(gl.DEPTH_BUFFER_BIT);
		gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
		gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
		gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3.0);
		// puce de téléphone : les kubes pleins des tronçons sans kube Mirage avec la variante sans « discard » (rien n'y est jamais
		// jeté : voir variant) ; la carte n'a alors plus besoin de lancer le shader pour eux. Même profondeur, même carte
		const SN = this.tiled ? this.shadowProgND || (this.shadowProgND = compile(gl, variant(SHADOW_VS, 0, 0, 1), variant(SHADOW_FS, 0, 0, 1))) : null;
		for (const Q of SN ? [SN, this.shadowProg] : [this.shadowProg]) {
			gl.useProgram(Q.p);
			gl.uniformMatrix4fv(Q.u.uLPV, false, m);
			gl.uniform1f(Q.u.uTime, time);
			gl.uniform3f(Q.u.uEyeW, eye[0] % 4096, eye[1] % 4096, eye[2]);
			gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(Q.u.uTex, 0);
		}
		let P = this.shadowProg, U = P.u;
		const lim = SHR * 1.5 + CH;
		// seulement les tronçons dont l'ombre peut tomber dans le champ de la caméra (pv) : un kube n'assombrit que ce qui est
		// derrière lui en partant du soleil, jusqu'au fond du monde (z = 0). Boîte du tronçon (marge d'un kube : feuillages qui
		// ondulent, lectures filtrées autour du point) étirée le long de ce trajet ; si elle est toute hors du champ, ce qu'il
		// assombrirait ne se voit pas (une ombre jetée derrière la caméra) : pas dessiné, même image (shadowCullOff : tout
		// dessiner, pour comparer)
		const T = (ZSIZE + 2) / Math.max(L[2], 0.01), dx = -L[0] * T, dy = -L[1] * T, dz = -L[2] * T;
		const cull = pv && !this.shadowCullOff;
		// kubes pleins : seulement les faces tournées vers le soleil. Un rayon du soleil qui entre dans un kube plein traverse
		// d'abord une de ces faces : celles de l'autre côté ne changent pas la carte (pas pour les feuillages, vus à travers leurs
		// trous)
		let sunF = 0;
		FACES.forEach((F, f) => { if (F.n[0] * L[0] + F.n[1] * L[1] + F.n[2] * L[2] > -1e-4) sunF |= 1 << f; });
		if (sunF & 16) sunF |= 64;   // (6 : dessus des kubes d'eau, rangés à part)
		for (const pass of ['opaque', 'alpha']) {
			P = this.shadowProg; U = P.u; gl.useProgram(P.p);
			gl.uniform1i(U.uAlphaTest, pass === 'alpha' ? 1 : 0);
			for (const c of this.chunks.values()) {
				const b = c[pass];
				if (!b) continue;
				if (Math.abs(c.cx * CH + CH / 2 - eye[0]) > lim || Math.abs(c.cy * CH + CH / 2 - eye[1]) > lim) continue;
				const ox = c.cx * CH - eye[0], oy = c.cy * CH - eye[1];
				if (boxOut(m, ox - 1, oy - 1, -eye[2] - 1, ox + CH + 1, oy + CH + 1, ZSIZE - eye[2] + 1)) continue;   // hors de la carte d'ombre
				if (cull) {
					const x0 = ox - 1, x1 = ox + CH + 1, y0 = oy - 1, y1 = oy + CH + 1, z0 = -eye[2] - 1, z1 = ZSIZE - eye[2] + 1;
					if (boxOut(pv, Math.min(x0, x0 + dx), Math.min(y0, y0 + dy), Math.min(z0, z0 + dz),
						Math.max(x1, x1 + dx), Math.max(y1, y1 + dy), Math.max(z1, z1 + dz))) continue;
				}
				const Q = SN && pass === 'opaque' && !c.mirage ? SN : this.shadowProg;
				if (Q !== P) { P = Q; U = P.u; gl.useProgram(P.p); }
				gl.uniform3f(U.uOrigin, ox, oy, -eye[2]);
				gl.bindVertexArray(b.vao);
				if (pass === 'opaque') this._drawDirs(gl, b, null, 0, 0, sunF);
				else gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0);
			}
		}
		gl.disable(gl.POLYGON_OFFSET_FILL);
		gl.bindVertexArray(null);
	}

	_allocFB(w, h) {
		const gl = this.gl;
		if (this.fb && this.fbW === w && this.fbH === h) return;
		if (this.fb) { gl.deleteFramebuffer(this.fb); gl.deleteTexture(this.fbTex); gl.deleteTexture(this.fbDepth); }
		if (this.fxFb) { gl.deleteFramebuffer(this.fxFb); gl.deleteTexture(this.fxTex); this.fxFb = null; }
		if (this.prepFb) {
			gl.deleteFramebuffer(this.prepFb); gl.deleteTexture(this.prepTex); this.prepFb = null;
			gl.deleteFramebuffer(this.maskRFb); gl.deleteTexture(this.maskRTex); gl.deleteFramebuffer(this.maskFb); gl.deleteTexture(this.maskTex);
			gl.deleteFramebuffer(this.bloomFb); gl.deleteTexture(this.bloomTex);
		}
		this.fbW = w; this.fbH = h;
		this.fbTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.fbTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		// profondeur en texture : lue par la passe des lunettes (FX_FS)
		this.fbDepth = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.fbDepth);
		// (avec un stencil : îles mirages vues à travers les kubes spéciaux, voir render)
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH24_STENCIL8, w, h, 0, gl.DEPTH_STENCIL, gl.UNSIGNED_INT_24_8, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		this.fb = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fbTex, 0);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, this.fbDepth, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	// image après les lunettes, avant la recopie floutée (2010) : créée au premier besoin. En HD, les lunettes écrivent
	// directement à l'écran (la recopie y serait une copie exacte, pixel pour pixel) : cette image n'existe alors pas
	_fxTarget() {
		const gl = this.gl;
		if (this.fxFb) return this.fxFb;
		this.fxTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.fxTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.fbW, this.fbH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		this.fxFb = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fxFb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fxTex, 0);
		return this.fxFb;
	}

	// image intermédiaire du flou en deux passes (SEP_FS), w x h, en nombres flottants (32 bits) pour ne rien arrondir entre les
	// deux passes ; null si la carte ne sait pas y dessiner (le flou se fait alors en une passe)
	_sepTarget(w, h) {
		const gl = this.gl;
		if (this._sepOk === undefined) this._sepOk = !!gl.getExtension('EXT_color_buffer_float');
		if (!this._sepOk) return null;
		if (this.sepFb && this.sepW === w && this.sepH === h) return this.sepFb;
		if (this.sepFb) { gl.deleteFramebuffer(this.sepFb); gl.deleteTexture(this.sepTex); }
		this.sepW = w; this.sepH = h;
		this.sepTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.sepTex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, h);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		this.sepFb = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.sepFb);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sepTex, 0);
		if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
			gl.deleteFramebuffer(this.sepFb); gl.deleteTexture(this.sepTex); this.sepFb = null; this._sepOk = false;
		}
		return this.sepFb;
	}

	_ensureIndices(quads) {
		if (quads <= this.indexQuads) return;
		let n = Math.max(quads, this.indexQuads * 2);
		const idx = new Uint32Array(n * 6);
		for (let i = 0, v = 0; i < n * 6; i += 6, v += 4) {
			idx[i] = v; idx[i + 1] = v + 1; idx[i + 2] = v + 2; idx[i + 3] = v; idx[i + 4] = v + 2; idx[i + 5] = v + 3;
		}
		const gl = this.gl;
		gl.bindVertexArray(null);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
		this.indexQuads = n;
		// rattache l'index aux VAO existants
		for (const c of this.chunks.values())
			for (const part of [c.opaque, c.special]) {
				if (!part || part.ibuf) continue;
				gl.bindVertexArray(part.vao);
				gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
			}
		gl.bindVertexArray(null);
	}

	setWorld(store) {
		this.store = store;
		this.clear();
	}

	clear() {
		if (this._jobs) this._jobs.clear();   // (constructions en route dans le fil à part : oubliées)
		for (const c of this.chunks.values()) this._freeChunk(c);
		this.chunks.clear();
	}

	_freeChunk(c) {
		const gl = this.gl;
		for (const part of [c.opaque, c.alpha, c.special, c.ghost]) {
			if (!part) continue;
			gl.deleteVertexArray(part.vao);
			gl.deleteBuffer(part.buf);
			if (part.ibuf) gl.deleteBuffer(part.ibuf);
		}
		c.opaque = c.alpha = c.special = c.ghost = null;
	}

	// signale qu'un kube a changé : reconstruit le(s) tronçon(s) concerné(s)
	markDirty(x, y, z = 2) {
		const cx = x >> CHBITS, cy = y >> CHBITS;
		const mark = (a, b) => { const c = this.chunks.get(a + ',' + b); if (c) c.dirty = true; };
		// au ras de l'eau, le kube change la distance à la côte (fond marin) jusqu'à 8 kubes autour : tronçons voisins compris
		if (z <= 1) for (let b = (y - 8) >> CHBITS; b <= (y + 8) >> CHBITS; b++) for (let a = (x - 8) >> CHBITS; a <= (x + 8) >> CHBITS; a++) mark(a, b);
		// un kube posé ou retiré change la lumière de la lave et des kubes Lumière jusqu'à GLOW_R kubes autour (calculée seulement
		// avec la Montre, voir fx) ; sans elle, seulement les faces, l'occlusion et les feuillages tenus des kubes qui le touchent
		if (this.avGlow) this.avGlow.clear();
		const R = this._fx ? GLOW_R : 1;
		for (let b = (y - R) >> CHBITS; b <= (y + R) >> CHBITS; b++) for (let a = (x - R) >> CHBITS; a <= (x + R) >> CHBITS; a++) mark(a, b);
	}

	markZoneDirty(zx, zy) {
		if (this.avGlow) this.avGlow.clear();
		// une zone voisine vient d'arriver : les tronçons du bord doivent être refaits
		for (const c of this.chunks.values()) {
			const x0 = c.cx * CH, y0 = c.cy * CH;
			if (x0 + CH + 1 >= zx * 256 && x0 - 1 < zx * 256 + 256 && y0 + CH + 1 >= zy * 256 && y0 - 1 < zy * 256 + 256) c.dirty = true;
		}
	}

	// une partie du monde vient d'arriver ou d'être oubliée (tuiles, voir zones.js) : tronçons de x0..x1, y0..y1 à refaire
	markArea(x0, y0, x1, y1) {
		for (let b = y0 >> CHBITS; b <= y1 >> CHBITS; b++)
			for (let a = x0 >> CHBITS; a <= x1 >> CHBITS; a++) { const c = this.chunks.get(a + ',' + b); if (c) c.dirty = true; }
	}

	_chunkReady(cx, cy) { return this.store.chunkReady(cx * CH, cy * CH); }

	// rayons X (admin, page de jeu) : seuls les kubes utiles restent dessinés (XRAY_KEEP : filons, Or, Sombre, Dolmen, Coffres, kubes
	// spéciaux et kubes de joueurs) ; le terrain (sol, eau, feuillages, herbes, buissons, bois, nuages...) n'est plus dessiné, sauf la
	// mer (eau à la hauteur 0). Tout ce qui est caché, sauf l'eau, reste en transparence (passe « fantôme ») : on voit les îles et
	// les arbres, dans lesquels on se cogne toujours.
	// Le jeu ne montre que ce qu'il a reçu : en test anti-triche, les filons enfermés restent du sol (serveur), donc invisibles.
	// lunettes portées. La lumière de la lave et des kubes Lumière n'est calculée qu'avec elles (construction des tronçons
	// plus rapide sans) : les mettre ou les enlever refait les tronçons
	get fx() { return this._fx; }
	set fx(v) {
		v = +v || 0;
		// (seulement les tronçons qui ont de la lave ou un kube Lumière à portée : les autres sont identiques avec ou sans la
		// Montre ; tout refaire faisait saccader le jeu en la mettant ou en l'enlevant, surtout sur un processeur lent)
		if (!v !== !this._fx && this.chunks)
			for (const c of this.chunks.values()) if (!c.dirty && c.built && this._glowSrc(c.cx * CH, c.cy * CH)) c.dirty = true;
		this._fx = v;
	}

	setXray(on) {
		this.xray = !!on;
		if (!this.xrayHide) {
			this.xrayHide = new Uint8Array(256); this.xrayGhost = new Uint8Array(256);
			for (let id = 1; id < 256; id++) if (!XRAY_KEEP.has(id)) this.xrayHide[id] = 1;
			for (let id = 1; id < 256; id++) if (this.xrayHide[id] && id !== B.BWater && id !== B.BInvisible) this.xrayGhost[id] = 1;
		}
		for (const c of this.chunks.values()) c.dirty = true;
	}

	// construit/détruit les tronçons autour du joueur, dans une limite de temps
	update(px, py, budgetMs = 6) {
		const S = this.spy, RS = S ? S.d + CH : 0;   // et ce que vise la Longue-vue (setSpy)
		const R0 = this.viewDist + GLASS_BONUS + CH;   // au-delà du brouillard : vus seulement à travers le verre (render)
		const RF = this.farD ? this.farD + CH : 0, R = Math.max(R0, RF, RS);   // et plus loin, les zones dévoilées par un Dolmen (setFar)
		const c0x = Math.floor((px - R) / CH), c1x = Math.floor((px + R) / CH);
		const c0y = Math.floor((py - R) / CH), c1y = Math.floor((py + R) / CH);
		const todo = [];
		const keep = new Set();
		for (let cx = c0x; cx <= c1x; cx++)
			for (let cy = c0y; cy <= c1y; cy++) {
				const d = Math.hypot(cx * CH + CH / 2 - px, cy * CH + CH / 2 - py);
				const k = cx + ',' + cy;
				if (d > R0 && !(d <= RF && this.farSet.has(k))
					&& !(d <= RS && inCone((cx + 0.5) * CH, (cy + 0.5) * CH, CH, px, py, S.a, S.half + (this.chunks.has(k) ? 0.2 : 0)))) continue;
				keep.add(k);
				let c = this.chunks.get(k);
				if (!c) { c = { cx, cy, dirty: true, built: false }; this.chunks.set(k, c); }
				if (c.dirty && this._chunkReady(cx, cy)) todo.push({ c, d });
			}
		for (const [k, c] of this.chunks)
			if (!keep.has(k)) { this._freeChunk(c); this.chunks.delete(k); }
		todo.sort((a, b) => a.d - b.d);
		// rien à refaire près du joueur (seulement des tronçons qui arrivent au loin, en marchant) : moins de temps par image, pour
		// ne pas saccader sur un processeur lent ; le temps entier dès qu'un tronçon proche manque ou vient de changer (et pendant
		// l'écran de chargement, qui demande bien plus)
		if (budgetMs < 20 && todo.length && todo[0].d > 2 * CH) budgetMs = Math.min(budgetMs, 3);
		const t0 = performance.now();
		let built = 0;
		// en jeu (pas l'écran de chargement), les tronçons loin du joueur se construisent dans un fil à part (chunkworker.js) :
		// sur un processeur lent, un seul pouvait prendre plusieurs dizaines de ms et faire saccader. Les proches (kube posé ou
		// pris, arrivée) restent construits ici, tout de suite. Mêmes sommets (chunkbuild.js), arrivés une image ou deux plus tard
		const W = budgetMs < 20 && this._chunkWorker();
		for (const { c, d } of todo) {
			if (W && d > 2 * CH) {
				if (this._jobs.size >= 3) continue;   // (assez en route : la suite à l'image suivante, la plus proche d'abord)
				this._post(c);
			} else this._build(c);
			built++;
			if (performance.now() - t0 > budgetMs) break;
		}
		return todo.length - built + (this._jobs ? this._jobs.size : 0);
	}
	// fil à part de la construction des tronçons (créé au premier besoin ; null s'il n'a pas pu l'être : tout se fait ici)
	_chunkWorker() {
		if (this._cw !== undefined) return this._cw;
		this._jobs = new Map();   // numéro -> tronçon en construction dans le fil
		this._jobN = 0;
		try {
			const w = this._cw = new Worker(new URL('./chunkworker.js', import.meta.url), { type: 'module' });
			w.onmessage = e => this._done(e.data);
			w.onerror = e => { console.error('Erreur de la construction des tronçons', e); this._cwFail(); };
		} catch (e) { this._cw = null; }
		return this._cw;
	}
	// le fil ne marche pas (navigateur sans fils en modules...) : tout se construit ici, ce qui était en route aussi
	_cwFail() {
		if (this._cw) this._cw.terminate();
		this._cw = null;
		for (const c of this._jobs.values()) c.dirty = true;
		this._jobs.clear();
	}
	_post(c) {
		const G = region(this.store, c.cx, c.cy);
		if (!G) return;
		const id = ++this._jobN, T = this._tables(), msg = { id, G, fx: T.fx, xray: T.xray };
		// tables : la première fois, puis quand celles des rayons X apparaissent (setXray)
		if (this._cwT !== T.xrayHide) { this._cwT = T.xrayHide; msg.T = T; }
		c.dirty = false;   // (redevient vrai si le tronçon change pendant la construction : le résultat est alors jeté)
		c.job = id;
		this._jobs.set(id, c);
		this._cw.postMessage(msg, [G.data.buffer]);
	}
	_done(r) {
		const c = this._jobs.get(r.id);
		if (!c) return;   // (oublié entre-temps : clear, setWorld)
		this._jobs.delete(r.id);
		if (c.job !== r.id) return;
		c.job = 0;
		// tronçon sorti de la vue, ou changé pendant la construction (kube, zone voisine arrivée, Montre, rayons X) : à refaire
		if (this.chunks.get(c.cx + ',' + c.cy) !== c || c.dirty) return;
		if (!r.fx !== !this._fx || r.xray !== !!this.xray) { c.dirty = true; return; }
		this._finish(c, r);
	}

	// tables du rendu pour la construction (chunkbuild.js) ; les kubes réduits à ce qu'elle lit (envoyables au fil à part)
	_tables() {
		const blk = this._blk || (this._blk = this.blocks.map(b => b ? { shade: b.shade, shadeS: b.shadeS, up: b.up, down: b.down, side: b.side, anim: b.anim } : b));
		return { kind: this.kind, blocks: blk, specialIndex: this.specialIndex, leafy: this.leafy, glowy: this.glowy, waterId: this.waterId,
			lavaId: this.lavaId, lightId: this.lightId, chestId: this.chestId, fx: this._fx, xray: !!this.xray, xrayHide: this.xrayHide || null,
			xrayGhost: this.xrayGhost || null };
	}
	// construit un tronçon tout de suite (chunkbuild.js, sur une copie de la zone autour de lui)
	_build(c) {
		const G = region(this.store, c.cx, c.cy);
		if (!G) return;
		c.job = 0;   // (une construction encore en route dans le fil à part est désormais périmée)
		this._finish(c, buildChunk(G, this._tables()));
	}
	// sommets construits (ici ou dans le fil à part) : envoyés à la carte graphique
	_finish(c, o) {
		this._freeChunk(c);
		c.opaque = this._upload(o.opaque);
		c.alpha = this._upload(o.alpha);
		if (c.opaque) c.opaque.r = o.rO;
		if (c.alpha) c.alpha.r = o.rA;
		c.special = this._upload(o.special);
		if (c.special) this._specialSetup(c.special, o.special);
		c.ghost = o.ghost ? this._upload(o.ghost) : null;
		c.mirage = o.mirage;
		c.dirty = false;
		c.built = true;
	}

	// une source de lumière (lave, kube Lumière) à portée du tronçon (x0, y0) ?
	_glowSrc(x0, y0) {
		const R = GLOW_R, W = CH + 2 * R, lavaId = this.lavaId, lightId = this.lightId, s = this.store;
		for (let j = 0; j < W; j++) {
			const wy = y0 + j - R;
			for (let i = 0; i < W;) {
				const wx = x0 + i - R, run = Math.min(W - i, 256 - (wx & 255));   // cases de la même grande zone sur cette ligne
				const zone = s.getZone(wx >> 8, wy >> 8);
				if (zone) {
					const d = zone.blocks, b0 = (wx & 255) | ((wy & 255) << 8);
					for (let z = 0; z < ZSIZE; z++)
						for (let b = b0 | (z << 16), e = b + run; b < e; b++) { const v = d[b]; if (v === lavaId || v === lightId) return true; }
				}
				i += run;
			}
		}
		return false;
	}
	// dessine un tampon du monde (c.opaque, c.alpha) sans les directions de faces toutes tournées dos à l'œil (ex, ey, ez : œil
	// dans les coordonnées du tronçon). La carte graphique les éliminait déjà (CULL_FACE), mais seulement après avoir calculé
	// leurs sommets : sur une puce de portable, ce calcul pèse autant que le coloriage. Même image. Marge d'un demi-kube : les
	// feuillages qui ondulent (Montre Kwatch) ne bougent que de quelques centièmes. Même image, à quelques pixels près sur des
	// arêtes (deux faces exactement à la même profondeur : l'ordre de dessin change celle qui reste). Renvoie le nombre de
	// triangles dessinés. keep : directions gardées (bits de FACES) ; ex null : sans test de l'œil (carte d'ombre)
	_drawDirs(gl, b, ex, ey, ez, keep = 127) {
		const r = b.r;
		if (!r) { gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); return b.count / 3; }
		let q0 = -1, nq = 0, tri = 0;
		for (let i = 0; i < r.length; i += 5) {
			const f = r[i + 2], e = f < 2 ? ex : f < 4 ? ey : ez;
			const seen = (keep >> f & 1) && (ex === null || (f & 1 ? e < r[i + 4] + 0.5 : e > r[i + 3] - 0.5));
			if (seen && q0 >= 0 && q0 + nq === r[i]) { nq += r[i + 1]; continue; }
			if (nq) { gl.drawElements(gl.TRIANGLES, nq * 6, gl.UNSIGNED_INT, q0 * 24); tri += nq * 2; }
			if (seen) { q0 = r[i]; nq = r[i + 1]; } else { q0 = -1; nq = 0; }
		}
		if (nq) { gl.drawElements(gl.TRIANGLES, nq * 6, gl.UNSIGNED_INT, q0 * 24); tri += nq * 2; }
		return tri;
	}
	_upload(buf) {
		if (buf.n === 0) return null;
		const gl = this.gl;
		const quads = buf.n / 48;
		this._ensureIndices(quads);
		const vao = gl.createVertexArray();
		gl.bindVertexArray(vao);
		const vb = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, vb);
		gl.bufferData(gl.ARRAY_BUFFER, buf.a.subarray(0, buf.n), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_BYTE, 12, 0);
		gl.enableVertexAttribArray(1);
		gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, 12, 4);
		gl.enableVertexAttribArray(2);
		gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_BYTE, 12, 8);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
		gl.bindVertexArray(null);
		return { vao, buf: vb, count: quads * 6 };
	}

	// kubes spéciaux (verre teinté) : comme Flash, toutes leurs faces sont dessinées en transparence, les unes à travers les
	// autres (on voit l'intérieur d'un tunnel de verre, le fond derrière la façade). Il faut les peindre du plus loin au plus
	// proche : chaque tronçon garde le centre de ses faces et son propre tampon d'indices, retrié quand la caméra bouge
	_specialSetup(part, buf) {
		const gl = this.gl, n = buf.n / 48, A = buf.a;
		const ctr = new Float32Array(n * 3);
		for (let q = 0; q < n; q++)
			for (let k = 0; k < 3; k++) {
				let v = 0;
				for (let j = 0; j < 4; j++) v += A[q * 48 + j * 12 + k];
				ctr[q * 3 + k] = v / 4;
			}
		part.ctr = ctr;
		part.order = new Uint32Array(n);
		part.idx = new Uint32Array(n * 6);
		part.key = new Float32Array(n);
		part.keyU = new Uint32Array(part.key.buffer);
		part.pk = new Float64Array(n);
		part.sortedAt = null;
		part.ibuf = gl.createBuffer();
		gl.bindVertexArray(part.vao);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibuf);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.idx.byteLength, gl.DYNAMIC_DRAW);
		gl.bindVertexArray(null);
	}

	// trie les faces d'un tronçon du plus loin au plus proche (lx, ly, lz : la caméra dans le repère du tronçon)
	_specialSort(part, lx, ly, lz) {
		const p = part.sortedAt;
		if (p && Math.abs(p[0] - lx) + Math.abs(p[1] - ly) + Math.abs(p[2] - lz) < 0.05) return;
		part.sortedAt = [lx, ly, lz];
		const { ctr, order, idx, key, keyU, pk } = part, n = order.length;
		// tri numérique du navigateur (sans fonction de comparaison, bien plus rapide) : clé = bits de la distance (un nombre
		// positif en 32 bits se trie comme ses bits) * 2^20 + (n - 1 - q). Même ordre qu'avant : du plus loin au plus proche, et
		// à distance égale, la face q la plus petite d'abord
		for (let q = 0; q < n; q++) {
			const dx = ctr[q * 3] - lx, dy = ctr[q * 3 + 1] - ly, dz = ctr[q * 3 + 2] - lz;
			key[q] = dx * dx + dy * dy + dz * dz;
			pk[q] = keyU[q] * 1048576 + (n - 1 - q);
		}
		pk.sort();
		for (let i = 0; i < n; i++) order[i] = n - 1 - pk[n - 1 - i] % 1048576;
		for (let i = 0; i < n; i++) {
			const v = order[i] * 4, o = i * 6;
			idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v; idx[o + 4] = v + 2; idx[o + 5] = v + 3;
		}
		const gl = this.gl;
		gl.bindVertexArray(part.vao);
		gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, idx);
	}

	// distance de vue (option admin) : le brouillard recule avec elle ; 96 = rendu d'origine
	setViewDist(d) {
		this.viewDist = d;
		this._fogReset();
	}
	_fogReset() { const d = this.seeDist(); this.fogD2 = d === 96 ? 8160 : (d - 6) * (d - 6); }
	seeDist() { return this.spy ? Math.max(this.viewDist, this.spy.d) : this.viewDist; }
	// Longue-vue ouverte : { d : distance de vue, zoom, a : direction, half : demi-angle chargé } ; null : rangée. Tout l'écran est
	// dans le cône : le brouillard recule partout à la fois
	setSpy(s) { this.spy = s; this._fogReset(); }
	// zones dévoilées par un Dolmen (set : "zx,zy", les tronçons de dessin ont la même grille) : vues jusqu'à d kubes ; 0 : rien de plus
	setFar(d, set) { this.farD = set.size ? d : 0; this.farSet = set; this._farAt = null; }
	// carte de ces zones autour de la caméra (FOG_GLSL) : 72 x 72 points de 8 kubes, refaite en changeant de zone. Un point vaut 0 au
	// bord d'une zone pas dévoilée et 1 à FAR_EDGE kubes de là
	_farMap(x, y) {
		const zx = Math.floor(x / CH), zy = Math.floor(y / CH), S = 72, FAR_EDGE = 24, at = this._farAt;
		if (at && at.zx === zx && at.zy === zy) return at;
		const m = new Uint8Array(S * S), has = (a, b) => this.farSet.has(a + ',' + b);
		for (let j = 0; j < 18; j++) for (let i = 0; i < 18; i++) {
			const cx = zx - 9 + i, cy = zy - 9 + j;
			if (!has(cx, cy)) continue;
			const no = [];   // zones voisines pas dévoilées
			for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if ((a || b) && !has(cx + a, cy + b)) no.push([a, b]);
			for (let v = 0; v < 4; v++) for (let u = 0; u < 4; u++) {
				const px = u * 8 + 4, py = v * 8 + 4;
				let d = FAR_EDGE + 4;
				for (const [a, b] of no) d = Math.min(d, Math.hypot(a < 0 ? px : a > 0 ? CH - px : 0, b < 0 ? py : b > 0 ? CH - py : 0));
				m[i * 4 + u + (j * 4 + v) * S] = Math.round((d - 4) / FAR_EDGE * 255);
			}
		}
		const gl = this.gl;
		gl.activeTexture(gl.TEXTURE7);
		if (!this.farTex) {
			this.farTex = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, this.farTex);
			gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, S, S);
			for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
			for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
		}
		gl.bindTexture(gl.TEXTURE_2D, this.farTex);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, S, S, gl.RED, gl.UNSIGNED_BYTE, m);
		gl.activeTexture(gl.TEXTURE0);
		return this._farAt = { zx, zy, m, S, x0: (zx - 9) * CH, y0: (zy - 9) * CH };
	}
	// brouillard de cette image, pour un programme qui a FOG_GLSL. Pas sur une photo : le serveur la refait avec le brouillard
	// normal (server/game/photoverif.mjs)
	_setFog(u, d2 = this.fogD2) {
		const gl = this.gl, F = this._farNow;
		gl.uniform1f(u.uFogD2, d2);
		gl.uniform1i(u.uFogMap, 7);
		if (F) { const k = 1 / (F.S * 8); gl.uniform4f(u.uFogX, (this.eye[0] - F.x0) * k, (this.eye[1] - F.y0) * k, k, F.d2); }
		else gl.uniform4f(u.uFogX, 0, 0, 0, 0);
	}
	// le même brouillard, au point (x, y) du monde (personnages)
	_fogAt(x, y) {
		const F = this._farNow;
		if (!F) return this.fogD2;
		const i = Math.floor((x - F.x0) / 8), j = Math.floor((y - F.y0) / 8);
		if (i < 0 || j < 0 || i >= F.S || j >= F.S) return this.fogD2;
		return this.fogD2 + Math.max(0, F.d2 - this.fogD2) * F.m[i + j * F.S] / 255;
	}

	// taille affichée relue au plus toutes les 30 images, ou tout de suite après un changement de fenêtre / plein écran / zoom
	// (invalidateSize) : getBoundingClientRect à chaque image forçait une mise en page complète de la page à chaque image
	invalidateSize() { this._rect = null; }
	resize() {
		const c = this.canvas;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		if (!this._sizeWatch) {
			this._sizeWatch = true;
			const inv = () => this.invalidateSize();
			window.addEventListener('resize', inv);
			document.addEventListener('fullscreenchange', inv);
		}
		// taille réellement affichée (le zoom du jeu agrandit le canvas par une transformation CSS)
		if (!this._rect || ++this._rectAge > 30) { this._rect = c.getBoundingClientRect(); this._rectAge = 0; }
		const r = this._rect;
		const cw = r.width || c.clientWidth, chh = r.height || c.clientHeight;
		// (diag.scale : mode diagnostic ?diag, image plus petite pour mesurer)
		const k = Math.min(dpr, this.maxSize / Math.max(cw, chh, 1)) * (this.diag && this.diag.scale || 1);
		let w = Math.max(1, Math.round(cw * k)), h = Math.max(1, Math.round(chh * k));
		if (this.forceSize) { w = this.forceSize.w; h = this.forceSize.h; }   // photo HD
		if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
	}

	// rel : matrice centrée sur la caméra (pour la carte graphique). Loin du centre du monde (36 000 kubes),
	// les nombres 32 bits du GPU ne sont précis qu'à 0,004 près : avec des coordonnées absolues, les sommets
	// tremblent et des triangles parasites apparaissent. On soustrait donc la position de la caméra ici, en 64 bits.
	camera(cam, rel = false) {
		const a = cam.angle, half = (this.spy ? spyFov(this.spy.zoom) : this.fov) / 2;
		const fx = Math.cos(a), fy = Math.sin(a);   // devant
		const rx = -fy, ry = fx;                     // droite (angle croissant = tourner à droite)
		const e = rel ? [0, 0, 0] : [cam.x, cam.y, cam.z];
		let sx, sy;
		// (Longue-vue : toujours le champ d'origine, divisé par le grossissement, quelle que soit la vue large ou la forme de l'écran :
		// le serveur n'envoie pas plus large)
		if (this.vfov && !this.spy) {
			// vue large : champ vertical fixe, l'horizontal s'élargit avec la forme de l'écran (comme les jeux actuels)
			sy = 1 / Math.tan(this.vfov * Math.PI / 360);
			sx = sy * this.bufH / this.bufW;
		} else if (this.anyShape && !this.spy && this.bufW * 3 > this.bufH * 4) {
			// téléphone couché : la hauteur de vue du jeu d'origine (400 x 300), l'horizontale s'élargit (sinon, 60° de large sur un
			// écran très allongé ne montre qu'une bande du décor)
			sy = Math.cos(half) / Math.sin(0.75 * half);
			sx = sy * this.bufH / this.bufW;
		} else {
			sx = 1 / Math.tan(half);
			sy = Math.cos(half) / Math.sin((this.bufH / this.bufW) * half);
		}
		// regard haut/bas : vraie rotation de la caméra, comme Render3D.hx (cible = position + (cos a, sin a, angleZ)).
		// Le moteur logiciel de 2010 décalait l'image (Render.hx), ce qui déforme beaucoup aux extrêmes.
		const p = Math.atan(cam.angleZ), cp = Math.cos(p), sp = Math.sin(p);
		const F = [cp * fx, cp * fy, sp];             // regard
		const U = [-sp * fx, -sp * fy, cp];           // haut de l'écran
		const dot = (v, w) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
		const near = 0.05, far = Math.max(256, this.seeDist() + 64, (this.farD || 0) + 64);
		this.camNear = near; this.camFar = far; this.camSy = sy;   // pour la passe des lunettes
		const A = (far + near) / (near - far), Bc = 2 * far * near / (near - far);
		const xv = [rx, ry, 0, -(rx * e[0] + ry * e[1])];
		const yv = [U[0], U[1], U[2], -dot(U, e)];
		const zv = [-F[0], -F[1], -F[2], dot(F, e)];
		const rows = [
			xv.map(v => v * sx),
			yv.map(v => v * sy),
			zv.map((v, i) => A * v + (i === 3 ? Bc : 0)),
			zv.map(v => -v),
		];
		const pv = rel ? new Float32Array(16) : new Float64Array(16);
		for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) pv[c * 4 + r] = rows[r][c];
		return { eye: [cam.x, cam.y, cam.z], pv };
	}

	// rayon depuis la souris (coordonnées CSS relatives au canvas) — comme Render3D.pick
	pick(cam, mx, my, empty, maxDist = 7) {
		const c = this.canvas;
		const { eye, pv } = this.camera(cam);
		const inv = invert(pv);
		const nx = (mx / c.clientWidth) * 2 - 1, ny = 1 - (my / c.clientHeight) * 2;
		const tr = (x, y, z) => {
			const w = inv[3] * x + inv[7] * y + inv[11] * z + inv[15];
			return [(inv[0] * x + inv[4] * y + inv[8] * z + inv[12]) / w, (inv[1] * x + inv[5] * y + inv[9] * z + inv[13]) / w, (inv[2] * x + inv[6] * y + inv[10] * z + inv[14]) / w];
		};
		const p0 = tr(nx, ny, -1), p1 = tr(nx, ny, 1);
		let dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
		const l = Math.hypot(dx, dy, dz);
		dx /= l; dy /= l; dz /= l;
		// parcours voxel par voxel (DDA)
		let x = Math.floor(eye[0]), y = Math.floor(eye[1]), z = Math.floor(eye[2]);
		const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
		const tdx = Math.abs(1 / dx), tdy = Math.abs(1 / dy), tdz = Math.abs(1 / dz);
		let tmx = sx > 0 ? (x + 1 - eye[0]) * tdx : (eye[0] - x) * tdx;
		let tmy = sy > 0 ? (y + 1 - eye[1]) * tdy : (eye[1] - y) * tdy;
		let tmz = sz > 0 ? (z + 1 - eye[2]) * tdz : (eye[2] - z) * tdz;
		if (!isFinite(tmx)) tmx = Infinity;
		if (!isFinite(tmy)) tmy = Infinity;
		if (!isFinite(tmz)) tmz = Infinity;
		let ox = null, oy = null, oz = null, t = 0;
		while (t < maxDist) {
			const id = this.store.get(x, y, z);
			if (id < 0) return null;
			if (id > 0) {
				if (empty) return ox === null ? null : { x: ox, y: oy, z: oz, id: 0, hit: { x, y, z } };
				return { x, y, z, id };
			}
			ox = x; oy = y; oz = z;
			if (tmx < tmy && tmx < tmz) { x += sx; t = tmx; tmx += tdx; }
			else if (tmy < tmz) { y += sy; t = tmy; tmy += tdy; }
			else { z += sz; t = tmz; tmz += tdz; }
		}
		return null;
	}

	// résolution adaptative (mode HD, réglage « Auto ») : quand la carte graphique ne tient pas 60 images par seconde (vieux
	// ordinateur, écran très grand), l'image est calculée plus petite puis agrandie en douceur à l'écran ; elle remonte dès que la
	// carte a de la marge. Mesuré avec les minuteries de la carte graphique (EXT_disjoint_timer_query_webgl2) : un jeu ralenti par
	// le processeur ne perd pas de netteté pour rien. Sans elles (Firefox, Safari), d'après le temps entre deux images, en revenant
	// en arrière si baisser n'a rien gagné. Paliers de 5 %, de 100 % à 50 % ; au plus un changement par seconde.
	// résolution adaptative : pas sur un téléphone ou une tablette (puce « tiled » ou écran tactile). Sans minuterie de la carte
	// graphique (Safari), elle se fiait au temps entre deux images, que le téléphone bride lui-même (économie d'énergie, chauffe) :
	// l'image y devenait floue pour rien ; ces puces tiennent la pleine taille
	_autoOk() { return !this.tiled && !this.anyShape; }
	_hdScale() {
		if (this.forceSize) return 1;   // photo HD : toujours pleine taille
		if (this.res !== 'auto') return Math.min(1, Math.max(0.25, +this.res || 1));
		return this._autoOk() ? this.autoScale : 1;
	}
	_autoRes(gpuMs, frameMs) {
		const A = this._auto || (this._auto = { ema: 0, n: 0, t: 0, upBlock: 0, upWait: 10000, lastUp: -1e9, probe: null });
		const now = performance.now();
		let ms = gpuMs ?? frameMs;
		if (!(ms > 0) || ms > 1000) return;   // onglet caché, chargement : rien à en tirer (une puce lente en plein écran peut
		                                      // mettre 250 ms par image : celles-là comptent)
		if (A.skip > 0) { A.skip--; return; }   // (les 2 images après un changement de taille : nouvelles images de travail, plus lentes)
		// sans minuteries : une image isolée très longue (ramasse-miettes, tronçons chargés) compte au plus pour le double de la
		// moyenne, elle ne fait pas baisser la résolution pour rien. Un vrai ralentissement (plusieurs images de suite) fait
		// monter la moyenne d'environ 10 % par image : il est vu aussitôt
		if (gpuMs == null && A.n >= 5) ms = Math.min(ms, A.ema * 2 + 10);
		// moyenne vraie sur les 30 premières images après un changement, puis moyenne glissante
		A.ema = A.n < 30 ? (A.ema * A.n + ms) / (A.n + 1) : A.ema * 0.9 + ms * 0.1;
		A.n++;
		if ((A.n < 30 && !(A.n >= 5 && A.ema > 60)) || now - A.t < 1000) return;   // (très lent : 5 images suffisent, pas 30 = 8 s)
		const s = this.autoScale, q = v => Math.round(v * 20) / 20;
		// plancher : la moitié de l'écran, et sur un grand écran jusqu'à ~300 lignes (la finesse du mode 2010), au plus bas le quart :
		// une puce Intel de portable en plein écran 1920 x 1080 restait vers 15 images/s avec la Montre à 50 %
		const min = Math.min(0.5, Math.max(0.25, 300 / Math.max(1, this.canvas.height)));
		const set = v => {
			v = Math.min(1, Math.max(min, q(v)));
			if (v === s) return false;
			this.autoScale = v; A.t = now; A.n = 0; A.skip = 2;
			return true;
		};
		const gpu = gpuMs != null;
		// sans minuteries : un palier baissé qui n'a pas fait gagner 8 % est remis, et l'on ne rebaisse plus avant une minute
		// (c'est le processeur qui freine)
		if (A.probe && !gpu) {
			const p = A.probe; A.probe = null;
			if (A.ema > p.ema * 0.92) { set(p.s); A.downBlock = now + 60000; return; }
		}
		const slow = gpu ? A.ema > 15 : A.ema > 20, fast = gpu ? A.ema < 9 : A.ema < 17.5;
		if (slow && s > min && !(A.downBlock > now)) {
			// trop lent : vers ~12 ms (le temps varie à peu près comme le nombre de pixels)
			if (now - A.lastUp < 5000) { A.upWait = Math.min(120000, A.upWait * 2); }   // on venait de monter : pas trop vite la prochaine fois
			A.upBlock = now + A.upWait;
			const before = A.ema;
			// (sans minuteries : d'après le temps entre deux images, vers ~16 ms ; au moins un palier de 10 %)
			if (set(Math.min(s - 0.05, gpu ? s * Math.sqrt(12 / A.ema) : Math.min(s - 0.1, s * Math.sqrt(16 / A.ema)))) && !gpu) A.probe = { s, ema: before };
		} else if (fast && s < 1 && now > A.upBlock) {
			// (sans minuteries : seulement si l'image reste sous 18 ms en comptant tout le temps comme celui des pixels, sinon
			// on remontait puis redescendait sans cesse)
			if (gpu ? set(Math.min(s + 0.1, Math.max(s + 0.05, s * Math.sqrt(11 / A.ema)))) : A.ema * ((s + 0.1) / s) ** 2 < 18 && set(s + 0.1)) A.lastUp = now;
		}
	}
	// temps de la carte graphique pour chaque image (minuteries lues deux ou trois images plus tard)
	_gpuTimer() {
		const gl = this.gl;
		if (this._tq === undefined) this._tq = gl.getExtension('EXT_disjoint_timer_query_webgl2') || null;
		return this._tq;
	}

	// mesure hors du jeu : temps de la carte graphique de chaque passe (this._passT = { ext, q: [] } ; sinon rien)
	_mark(name) {
		const T = this._passT;
		if (!T) return;
		if (T.on) this.gl.endQuery(T.ext.TIME_ELAPSED_EXT);
		T.on = !!name;
		if (name) { const q = this.gl.createQuery(); this.gl.beginQuery(T.ext.TIME_ELAPSED_EXT, q); T.q.push([name, q]); }
	}

	// rendu d'origine : luminosité et couleurs choisies (tunes[0]), en filtre sur l'image affichée
	_origFilter() {
		const t = !this.fx && this.tunes && this.tunes[0];
		const f = t && (t.exp !== 1 || t.sat !== 1) ? `brightness(${t.exp}) saturate(${t.sat})` : '';
		if (f !== this._filter) { this._filter = f; this.canvas.style.filter = f; }
	}
	render(cam, opts) {
		this._origFilter();
		const auto = this.hd && this.res === 'auto' && !this.forceSize && !this._passT && this._autoOk(), now = performance.now();
		const gl = this.gl;
		const ext = auto ? this._gpuTimer() : null;
		let gpuMs = null, gpuPre = null, q = null;
		if (ext) {
			const P = this._tqs || (this._tqs = []), F = this._tqf || (this._tqf = []);
			while (P.length && gl.getQueryParameter(P[0], gl.QUERY_RESULT_AVAILABLE)) {
				const r = P.shift(), v = gl.getQueryParameter(r, gl.QUERY_RESULT), f = F.shift();
				gl.deleteQuery(r);
				if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) { gpuMs = v / 1e6; gpuPre = f; }
			}
			if (P.length < 4) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }   // (sinon : résultats en retard, on attend)
		}
		this._preAuto = auto;
		this._render(cam, opts);
		this._mark(null);
		if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); this._tqs.push(q); this._tqf.push(this._preUsed); }
		// fenêtre quittée (Alt+Tab, autre onglet) : le navigateur ralentit ou saccade les images, puis rattrape au retour ; ces
		// temps-là ne disent rien de la carte graphique. Rien n'est mesuré sans la fenêtre, ni 2 s après son retour
		const away = document.hidden || (document.hasFocus && !document.hasFocus());
		if (away) this._awayUntil = Infinity;
		else if (this._awayUntil === Infinity) {
			this._awayUntil = now + 2000;
			if (this._auto) { this._auto.n = 0; this._auto.probe = null; }   // (moyenne repartie de zéro, essai de palier oublié)
		}
		if (auto && !(this._awayUntil > now)) {
			if (gpuMs != null) this.gpuMs = gpuMs;
			// (sans minuteries : le temps depuis l'image d'avant est celui de l'image d'avant, dessinée avec ou sans pré-passe)
			const ms = ext ? gpuMs : this._lastRender ? now - this._lastRender : 0;
			// pendant l'essai de la pré-passe, la résolution ne bouge pas (les temps mêlent les deux façons)
			if (!this._preTune(ms, ext ? gpuPre : this._prevPre, !!ext, now)) {
				if (!ext) this._autoRes(null, ms);
				else if (gpuMs != null) this._autoRes(gpuMs, 0);
			}
		}
		this._prevPre = this._preUsed;
		this._lastRender = now;
	}

	// pré-passe de profondeur (avec la Montre) : elle évite de colorier plusieurs fois le même pixel, mais dessine tous les kubes
	// une 2e fois. Selon la carte graphique, elle fait gagner ou perdre : RTX 4070 en 1920 x 1080 -16 % avec, carte simulée
	// (SwiftShader, proche d'une petite carte qui calcule mal les sommets) +48 % avec. La taille de l'image ne suffit pas à le dire :
	// en jeu, le rendu essaie les deux façons tour à tour (6 séries de quelques images) et garde la plus rapide ; essai refait
	// quand la taille de l'image change, et de temps en temps (la vue et l'heure de la Montre changent le coût). Même image
	// avec ou sans (comparée pixel par pixel) : seul le temps change
	_preWanted(px) {
		const T = this._pt;
		if (T && T.trial) return T.trial.seq[T.trial.i];
		if (T && T.choice !== null && px >= T.px * 0.8 && px <= T.px * 1.25) return T.choice;
		return px >= 300000;   // (avant le premier essai : la règle d'avant)
	}
	// ms : temps d'une image ; pre : la pré-passe de cette image (null : sans Montre, rien à apprendre). Vrai pendant un essai
	_preTune(ms, pre, gpu, now) {
		const T = this._pt || (this._pt = { choice: null, px: 0, t: now, wait: 4000, trial: null });
		if (pre == null) return !!T.trial;
		const px = this._prePx;
		if (!T.trial) {
			if (T.choice !== null && px >= T.px * 0.8 && px <= T.px * 1.25 && now - T.t < T.wait) return false;
			if (T.choice === null && now - T.t < T.wait) return false;   // (les premières secondes : chargement, tronçons construits)
			const a = this._preWanted(px);
			T.trial = { seq: [a, !a, a, !a, a, !a], i: 0, n: 0, s: [[], []], px };
			return true;
		}
		const R = T.trial;
		if (px !== R.px) { T.trial = null; T.choice = null; T.t = now; T.wait = 2000; return false; }   // fenêtre changée : plus tard
		if (pre !== R.seq[R.i] || !(ms > 0) || ms > 1000) return true;   // (image de la série d'avant, ou onglet caché)
		// premières images d'une série écartées (sans minuteries : 3, le temps que la carte rattrape son retard)
		const skip = gpu ? 1 : 3;
		if (++R.n > skip) R.s[+pre].push(ms);
		if (R.n < skip + 6) return true;
		R.n = 0;
		if (++R.i < R.seq.length) return true;
		const med = a => a.sort((x, y) => x - y)[a.length >> 1];
		const off = med(R.s[0]), on = med(R.s[1]);
		// moins de 5 % d'écart : la règle d'avant (sans minuteries, deux images tenues par l'écran à 60 i/s se valent)
		const c = off < on * 0.95 ? false : on < off * 0.95 ? true : px >= 300000;
		T.wait = c === T.choice ? Math.min(T.wait * 2, 480000) : 60000;   // même choix qu'avant : essai moins souvent (8 min au plus)
		T.choice = c; T.px = px; T.t = now; T.trial = null;
		this.preMs = { on, off, n: [R.s[0].length, R.s[1].length] };
		if (this._auto) { this._auto.n = 0; this._auto.skip = 2; }   // (la résolution auto repart de mesures avec le choix fait)
		return false;
	}

	_render(cam, opts) {
		const gl = this.gl;
		this.resize();
		// taille du rendu : 300 lignes comme l'original (largeur selon la forme de l'écran), ou pleine résolution en HD (moins, avec la
		// résolution adaptative)
		const cw = this.canvas.width, ch = this.canvas.height;
		if (this.hd) { const s = this._hdScale(); this.bufW = Math.max(1, Math.round(cw * s)); this.bufH = Math.max(1, Math.round(ch * s)); }
		else if (this.anyShape && ch > cw) { this.bufW = 300; this.bufH = Math.round(300 * ch / cw); }   // téléphone debout : 300 colonnes
		else { this.bufH = 300; this.bufW = Math.max(1, Math.round(300 * cw / ch)); }
		this._allocFB(this.bufW, this.bufH);
		const lux = this.fx && !opts.skyOnly ? this._luxParams() : null;
		const fno = this._fno = (this._fno || 0) + 1;   // numéro de l'image (carte d'ombre gardée seulement d'une image à la suivante)
		const { eye, pv } = this.camera(cam, true);   // (avant la carte d'ombre : elle ne dessine que ce qui fait de l'ombre dans le champ)
		if (lux && !(this.diag && this.diag.noShadow)) {   // (diag.noShadow : mode diagnostic, carte d'ombre pas refaite)
			// carte d'ombre refaite une image sur deux tant que la caméra bouge peu (l'ombre est attachée au monde : celle de l'image
			// d'avant tombe au même endroit, recalée sur la caméra) ; à chaque image dès qu'on tourne vite, saute ou que le soleil
			// bouge. Seul le balancement des feuillages a une image de retard dans l'ombre. Toujours refaite pour une photo
			const e = [cam.x, cam.y, cam.z], o = this._shAt, L = lux.sun;
			const keep = o && o[8] === fno - 1 && !this._shKept && !this.forceSize && Math.abs(e[0] - o[0]) + Math.abs(e[1] - o[1]) + Math.abs(e[2] - o[2]) < 0.5
				&& Math.abs(cam.angle - o[3]) < 0.02 && Math.abs((cam.angleZ || 0) - o[4]) < 0.02
				&& L[0] * o[5] + L[1] * o[6] + L[2] * o[7] > 0.99999;
			if (keep) {
				this._shKept = true;
				const m = this._lpvAt, d = [e[0] - o[0], e[1] - o[1], e[2] - o[2]], k = this.lpv = new Float32Array(m);
				for (let r = 0; r < 4; r++) k[12 + r] = m[12 + r] + m[r] * d[0] + m[4 + r] * d[1] + m[8 + r] * d[2];
			} else {
				this._shKept = false;
				this.gl.activeTexture(this.gl.TEXTURE2); this.gl.bindTexture(this.gl.TEXTURE_2D, null); this.gl.activeTexture(this.gl.TEXTURE0);
				this._mark('ombre');
				this._shadowPass(e, opts.time || 0, L, pv);
				this._lpvAt = this.lpv;
				this._shAt = [...e, cam.angle, cam.angleZ || 0, L[0], L[1], L[2], fno];
			}
		}
		// envoi anticipé (earlyFlush) : le travail déjà préparé part tout de suite vers la carte graphique (gl.flush), qui
		// commence pendant que la suite se prépare, au lieu de tout recevoir à la fin. Même image. Mesuré sur iPhone (?diag) :
		// 34 -> 42 images par seconde avec la Montre ; une image seule y attendait ~18 ms avant que la carte s'y mette.
		// 1 : après la carte d'ombre, les kubes pleins et avant les lunettes ; 2 (essai de ?diag) : aussi tous les 8 tronçons et
		// entre les passes des lunettes ; 0 : jamais (pour comparer)
		if (this.earlyFlush) gl.flush();
		this._mark('ciel');
		const low = opts.low && !this.hd;
		const vw = low ? this.bufW >> 1 : this.bufW, vh = low ? this.bufH >> 1 : this.bufH;
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
		gl.viewport(0, 0, vw, vh);
		this.eye = eye;
		this.lastPV = pv;
		this._farNow = this.farD && !this.forceSize ? { ...this._farMap(eye[0], eye[1]), d2: (this.farD - 6) * (this.farD - 6) } : null;
		const sky = opts.sky;
		const t0 = !this.fx && !this.forceSize && this.tunes && this.tunes[0];
		const skyAdj = t0 ? t0.sky - 1 : 0;
		const setSky = u => {
			gl.uniform3fv(u.uSkyCol, sky.col);
			gl.uniform3fv(u.uSkyCol2, sky.col2);
			gl.uniform1f(u.uSkyDy, cam.angleZ / (Math.PI / 2));
			gl.uniform2f(u.uView, vw, vh);
			gl.uniform1f(u.uSkyAdj, skyAdj);
		};

		// ciel
		// (puce de téléphone : tout est effacé d'abord, même la couleur que le ciel va recouvrir. Elles dessinent par petits carrés
		// gardés dans la puce ; sans effacement au début, chaque carré recharge d'abord l'image d'avant depuis la mémoire. Le ciel
		// ne touche pas la profondeur (test coupé) : même image)
		const full = vw === this.fbW && vh === this.fbH;
		if (this.tiled) gl.clear((full ? gl.COLOR_BUFFER_BIT : 0) | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);
		gl.useProgram(this.skyProg.p);
		setSky(this.skyProg.u);
		gl.uniform1f(this.skyProg.u.uSkyA, lux ? 0 : 1);
		gl.bindVertexArray(this.quadVao);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		if (!this.tiled) gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

		// tronçons visibles (du plus proche au plus loin)
		const list = [];
		const fx = Math.cos(cam.angle), fy = Math.sin(cam.angle);
		// skyOnly : écran de mort (noyade, lave) — seulement le ciel, comme l'original, tant que le message est affiché
		// (diag.noWorld : mode diagnostic ?diag, pas de terrain du tout dans l'image)
		for (const c of opts.skyOnly || (this.diag && this.diag.noWorld) ? [] : this.chunks.values()) {
			if (!c.opaque && !c.alpha && !c.special && !c.ghost) continue;
			const cx = c.cx * CH + CH / 2 - eye[0], cy = c.cy * CH + CH / 2 - eye[1];
			const d = Math.hypot(cx, cy);
			// élimination grossière derrière la caméra
			if (d > CH && (cx * fx + cy * fy) / d < (this.vfov ? (this.vfov > 100 ? -0.97 : -0.85) : -0.55)) continue;
			// puis tout ce qui est hors du champ (marge d'un kube : feuillages qui ondulent)
			const ox = c.cx * CH - eye[0], oy = c.cy * CH - eye[1];
			if (boxOut(pv, ox - 1, oy - 1, -eye[2] - 1, ox + CH + 1, oy + CH + 1, ZSIZE - eye[2] + 1)) continue;
			// far : tout entier au-delà du brouillard (GLASS_BONUS), seulement vu à travers le verre teinté
			// (zone dévoilée par un Dolmen : son brouillard à elle)
			const fd = this._farNow && this.farSet.has(c.cx + ',' + c.cy) ? Math.max(this.fogD2, this._farNow.d2) : this.fogD2;
			list.push({ c, d, far: d - CH * 0.71 > Math.sqrt(fd) });
		}
		list.sort((a, b) => a.d - b.d);

		// avec la Montre : terre (P) et surface de l'eau (PW) avec deux programmes (voir variant), mêmes réglages
		const P = this._worldProg(lux ? 1 : 0, lux ? 1 : 0), PW = lux ? this._worldProg(1, 2) : null, u = P.u;
		const KL = PW ? 63 : 127;   // faces dessinées avec P (voir _drawDirs) ; 64 : celles de PW
		// pré-passe de profondeur : voir plus bas
		// (en jeu, mode HD automatique : essayée avec et sans sur la machine du joueur, voir _preTune)
		const preOk = lux && !(this.diag ? this.diag.noPre : this.tiled);
		const preAuto = preOk && this._preAuto && !this.diag;
		const pre = preOk && (preAuto ? this._preWanted(vw * vh) : vw * vh >= 300000);
		this._preUsed = preAuto ? pre : null; this._prePx = vw * vh;
		// (ndOk) les kubes pleins avec les variantes sans « discard » (PO, PWO : voir variant) ; pas avec la
		// pré-passe, qui veut le même programme pour la profondeur
		const ND = this.ndOk && !pre;
		const PO = ND ? this._worldProg(lux ? 1 : 0, lux ? 1 : 0, 1) : P, PWO = PW && ND ? this._worldProg(1, 2, 1) : PW;
		this._mark('monde');
		for (const Q of [...new Set([PWO, PW, PO, P])].filter(Boolean)) {
		const u = Q.u;
		gl.useProgram(Q.p);
		gl.uniformMatrix4fv(u.uProj, false, pv);
		gl.uniform3f(u.uEye, 0, 0, 0);   // tout est exprimé par rapport à la caméra
		gl.uniform1f(u.uTime, opts.time);
		this._setFog(u);
		gl.uniform1i(u.uMaxLod, this.maxLod);
		gl.uniform1f(u.uBright, 0);
		gl.uniform1f(u.uAlpha, 1);
		gl.uniform1i(u.uMode, 0);
		if (u.uSandTile) gl.uniform1i(u.uSandTile, this.sandTile);   // fond marin (lunettes « shaders »)
		if (lux) {
			gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.uniform1i(u.uShadow, 2);
			if (u.uHash) {
				if (!this.hashTex) {
					const T = this.hashTex = gl.createTexture();
					gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, T);
					gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, 256, 256);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
					gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
					gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RGBA_INTEGER, gl.UNSIGNED_INT, hashTable());
				}
				gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.hashTex);
			}
			gl.uniformMatrix4fv(u.uLPV, false, this.lpv);
			gl.uniform1f(u.uShadowTexel, this.shadowTexel);
			gl.uniform3fv(u.uSun, lux.sun); gl.uniform3fv(u.uSunCol, lux.sunCol); gl.uniform3fv(u.uAmb, lux.amb);
			gl.uniform3fv(u.uSkyTop, lux.top); gl.uniform3fv(u.uSkyHor, lux.hor);
			gl.uniform1f(u.uExp, lux.exp); gl.uniform1f(u.uNight, lux.night);
			gl.uniform3f(u.uEyeW, cam.x % 4096, cam.y % 4096, cam.z);
			// ronds dans l'eau (js/game.js stepRipples) : 8 au plus, par rapport à la caméra
			if (u.uRip) {
				const R = this._rip || (this._rip = new Float32Array(32)), A = this._ripA || (this._ripA = new Float32Array(8));
				const list = opts.ripples || [];
				gl.uniform1i(u.uRipN, Math.min(list.length, 8));
				for (let i = 0; i < 8; i++) {
					const q = list[i];
					if (q) { R[i * 4] = q.x - cam.x; R[i * 4 + 1] = q.y - cam.y; R[i * 4 + 2] = q.z - cam.z; R[i * 4 + 3] = opts.time - q.t; A[i] = q.a; }
					else { R[i * 4 + 3] = -1; A[i] = 0; }
				}
				gl.uniform4fv(u.uRip, R); gl.uniform1fv(u.uRipA, A);
			}
			gl.activeTexture(gl.TEXTURE0);
		}
		gl.uniform4fv(u.uSpecial, this.specialColors);
		gl.uniform1fv(u.uSpecialMult, this.specialMult);
		setSky(u);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.uniform1i(u.uTex, 0);
		}
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.depthMask(true);
		gl.enable(gl.CULL_FACE);
		gl.cullFace(gl.FRONT);   // repère miroir : les faces visibles sont dans l'autre sens
		let tris = 0;
		// pré-passe de profondeur : les kubes sont d'abord dessinés sans couleur (seulement le test des trous des feuillages),
		// puis en couleur sans écrire la profondeur ; chaque pixel n'est ainsi colorié qu'une fois, par le kube le plus proche
		// (même image : à profondeur égale, c'est toujours le dernier dessiné qui reste). Seulement avec la Montre Kwatch (sans
		// elle, les kubes sont trop peu chers à colorier : toujours plus lent), et pas sur une puce de téléphone (voir this.tiled).
		// En jeu, essayée avec et sans sur la machine du joueur (_preTune) ; sinon, sur une image d'au moins 300 000 pixels.
		// diag.noPre : mode diagnostic, qui peut aussi la remettre
		if (pre) {
			this._mark('pré-passe');
			// (même programme que le dessin : même profondeur au bit près sur toutes les cartes, voir variant)
			gl.colorMask(false, false, false, false);
			// (la surface de l'eau avec son programme, celui de son dessin : même profondeur au bit près, voir variant)
			for (const [Q, keep] of PW ? [[P, KL], [PW, 64]] : [[P, KL]]) {
				gl.useProgram(Q.p);
				gl.uniform1i(Q.u.uMode, 3);
				for (const part of ['opaque', 'alpha'])
					for (const { c, far } of list) {
						if (!c[part] || far) continue;
						gl.uniform3f(Q.u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
						gl.bindVertexArray(c[part].vao);
						this._drawDirs(gl, c[part], eye[0] - c.cx * CH, eye[1] - c.cy * CH, eye[2], keep);
					}
				gl.uniform1i(Q.u.uMode, 0);
			}
			gl.useProgram(P.p);
			gl.colorMask(true, true, true, true);
			gl.depthMask(false);
			this._mark('monde');
		}
		if (PO !== P) gl.useProgram(PO.p);
		const often = this.earlyFlush === 2;
		let nf = 0;
		for (const { c, far } of list) {
			if (!c.opaque || far) continue;
			if (often && ++nf % 8 === 0) gl.flush();
			gl.uniform3f(PO.u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
			gl.bindVertexArray(c.opaque.vao);
			tris += this._drawDirs(gl, c.opaque, eye[0] - c.cx * CH, eye[1] - c.cy * CH, eye[2], KL);
		}
		// mode diagnostic ?diag : dessins en plus, d'un triangle chacun, envoyé hors de l'image (le coût de chaque dessin, sans
		// sommets ni pixels), et réglages en plus (le coût de chaque appel à WebGL). Jamais hors du mode diagnostic
		if (this.diag && (this.diag.extraDraws || this.diag.extraCalls)) {
			const e = list.find(x => x.c.opaque);
			if (e && this.diag.extraDraws) {
				gl.uniform3f(PO.u.uOrigin, 1e5, 1e5, 1e5);
				gl.bindVertexArray(e.c.opaque.vao);
				for (let i = 0; i < this.diag.extraDraws; i++) gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_INT, 0);
			}
			for (let i = 0; i < (this.diag.extraCalls || 0); i++) gl.uniform1f(PO.u.uBright, 0);
		}
		if (PO !== P) gl.useProgram(P.p);
		if (this.earlyFlush) gl.flush();
		// kubes à trous (feuillages, herbes) : comme Render3D.hx, chaque kube garde ses faces contre ses voisins à trous,
		// chacune avec son propre ombrage ; l'élimination des faces arrière n'en montre qu'une à la fois (pas de rayures)
		for (const { c, far } of list) {
			if (!c.alpha || far) continue;
			if (often && ++nf % 8 === 0) gl.flush();
			gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
			gl.bindVertexArray(c.alpha.vao);
			tris += this._drawDirs(gl, c.alpha, eye[0] - c.cx * CH, eye[1] - c.cy * CH, eye[2], KL);
		}
		// surface de l'eau (Montre) : après la terre, déjà dans la profondeur (ce qu'elle cache de l'eau n'est pas colorié)
		if (PW) {
			for (const part of ['opaque', 'alpha']) {
				const Q = part === 'opaque' ? PWO : PW;
				gl.useProgram(Q.p);
				for (const { c, far } of list) {
					if (!c[part] || far) continue;
					gl.uniform3f(Q.u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
					gl.bindVertexArray(c[part].vao);
					tris += this._drawDirs(gl, c[part], eye[0] - c.cx * CH, eye[1] - c.cy * CH, eye[2], 64);
				}
			}
			gl.useProgram(P.p);
		}

		if (pre) gl.depthMask(true);
		// les autres joueurs (avant les kubes spéciaux, pour être vus à travers le verre teinté)
		if (!opts.skyOnly && ((opts.avatars && opts.avatars.length) || (opts.particles && opts.particles.length))) {
			this._drawAvatars(opts.avatars || [], pv, setSky, opts.particles, lux);
			gl.useProgram(P.p);
			gl.enable(gl.CULL_FACE);
		}

		// à travers le verre teinté (« bug » du jeu Flash, gardé) : le brouillard va jusqu'au bout du monde envoyé (une demi-zone de plus). Les kubes
		// spéciaux marquent le stencil là où ils sont devant, puis le monde y est redessiné avec un brouillard plus loin (les tronçons
		// « far », au-delà du brouillard, seulement là). Même rendu avec ou sans les lunettes « shaders ».
		// « jumelles » : un kube mirage a la couleur du ciel, mais vu à travers un kube spécial (Ombre, Lumière...) il se montre, même
		// devant le ciel : les kubes mirages des tronçons qui en ont y sont redessinés (uMode 2), à leur place exacte (même profondeur)
		if (list.some(e => e.c.special && !e.far)) {
			gl.enable(gl.STENCIL_TEST);
			gl.stencilFunc(gl.ALWAYS, 1, 0xff);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
			gl.colorMask(false, false, false, false);
			gl.depthMask(false);
			gl.uniform1i(u.uMode, 1);
			for (const { c, far } of list) {
				if (!c.special || far) continue;   // un verre perdu dans le brouillard ne montre rien derrière lui
				gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
				gl.bindVertexArray(c.special.vao);
				gl.drawElements(gl.TRIANGLES, c.special.count, gl.UNSIGNED_INT, 0);
			}
			gl.colorMask(true, true, true, true);
			gl.stencilFunc(gl.EQUAL, 1, 0xff);
			gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
			gl.depthMask(true);
			gl.uniform1i(u.uMode, 0);
			// brouillard opaque au bout du monde envoyé par le serveur (vision.js : distance de vue + VIS_PAD + GLASS_BONUS) : ce qui
			// est au-delà de la vue normale se devine et s'efface en douceur, sans être coupé net (avant : × 2, beaucoup trop visible)
			const fogFar = this.seeDist() + VIS_PAD + GLASS_BONUS;
			// (kubes pleins avec le programme de leur premier dessin, PO / PWO)
			for (const [Q, keep, part] of [[PO, KL, 'opaque'], [P, KL, 'alpha'], ...(PW ? [[PWO, 64, 'opaque'], [PW, 64, 'alpha']] : [])]) {
				gl.useProgram(Q.p);
				gl.uniform1f(Q.u.uFogD2, fogFar * fogFar);
				for (const { c } of list) {
					if (!c[part]) continue;
					gl.uniform3f(Q.u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
					gl.bindVertexArray(c[part].vao);
					tris += this._drawDirs(gl, c[part], null, 0, 0, keep);
				}
			}
			for (const Q of new Set([PO, PWO, PW])) if (Q && Q !== P) { gl.useProgram(Q.p); gl.uniform1f(Q.u.uFogD2, this.fogD2); }   // (P : remis plus bas, après les kubes mirages)
			gl.useProgram(P.p);
			if (list.some(e => e.c.mirage && e.c.opaque)) {
				gl.depthMask(false);
				gl.uniform1i(u.uMode, 2);
				for (const { c } of list) {
					if (!c.mirage || !c.opaque) continue;
					gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
					gl.bindVertexArray(c.opaque.vao);
					gl.drawElements(gl.TRIANGLES, c.opaque.count, gl.UNSIGNED_INT, 0);
				}
			}
			gl.uniform1f(u.uFogD2, this.fogD2);
			gl.disable(gl.STENCIL_TEST);
			gl.depthMask(true);
		}

		// kubes spéciaux (verre teinté) : comme Flash, toutes les faces se voient les unes à travers les autres (l'intérieur d'un
		// tunnel de verre, le fond derrière la façade), peintes du plus loin au plus proche (tronçons, puis faces de chaque tronçon)
		gl.uniform1i(u.uMode, 1);
		gl.depthMask(false);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		for (let i = list.length - 1; i >= 0; i--) {
			const { c } = list[i];
			if (!c.special) continue;
			const ox = c.cx * CH - eye[0], oy = c.cy * CH - eye[1], oz = -eye[2];
			gl.uniform3f(u.uOrigin, ox, oy, oz);
			this._specialSort(c.special, -ox, -oy, -oz);
			gl.bindVertexArray(c.special.vao);
			gl.drawElements(gl.TRIANGLES, c.special.count, gl.UNSIGNED_INT, 0);
			tris += c.special.count / 3;
		}
		gl.depthMask(true);
		gl.uniform1i(u.uMode, 0);

		// rayons X : le sol caché, en transparence (du plus loin au plus proche), derrière ce qui est vraiment là ; l'alpha de
		// l'image n'est pas touché (la passe finale des lunettes y lit « ciel » ou non)
		if (this.xray) {
			gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
			gl.depthMask(false);
			gl.uniform1f(u.uAlpha, XRAY_ALPHA);
			for (let i = list.length - 1; i >= 0; i--) {
				const c = list[i].c;
				if (!c.ghost) continue;
				gl.uniform3f(u.uOrigin, c.cx * CH - eye[0], c.cy * CH - eye[1], -eye[2]);
				gl.bindVertexArray(c.ghost.vao);
				gl.drawElements(gl.TRIANGLES, c.ghost.count, gl.UNSIGNED_INT, 0);
				tris += c.ghost.count / 3;
			}
			gl.uniform1f(u.uAlpha, 1);
			gl.depthMask(true);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		}

		// sélection
		if (opts.select) this._drawSelect(opts.select, u);

		gl.disable(gl.BLEND);
		gl.bindVertexArray(null);

		// fondu (noyade, lave, téléportation) : ColorTransform(1 + 2t, ..., +50t) de Kube.hx
		if (opts.fade) {
			const { col, t } = opts.fade;
			gl.disable(gl.DEPTH_TEST);
			gl.disable(gl.CULL_FACE);
			gl.enable(gl.BLEND);
			gl.useProgram(this.fadeProg.p);
			gl.bindVertexArray(this.quadVao);
			gl.blendFunc(gl.DST_COLOR, gl.ONE);
			gl.uniform4f(this.fadeProg.u.uColor, col[0] * 2 * t, col[1] * 2 * t, col[2] * 2 * t, 1);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.blendFunc(gl.ONE, gl.ONE);
			gl.uniform4f(this.fadeProg.u.uColor, col[0] * 50 * t / 255, col[1] * 50 * t / 255, col[2] * 50 * t / 255, 1);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.disable(gl.BLEND);
		}
		this.triCount = tris;

		if (this.earlyFlush) gl.flush();
		// lunettes : effet sur l'image du monde (couleur + profondeur) avant la recopie
		let src = this.fbTex;
		if (this.fx && !opts.skyOnly && !(this.diag && this.diag.noFinal)) {   // (diag.noFinal : ?diag, sans la passe finale)
			this._mark('fx-prép');
			gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
			const invPV = lux ? new Float32Array(invert(pv)) : null;
			// classement des pixels pour le halo (PREP_FS), dans une image à part créée au premier usage des lunettes
			if (lux) {
				if (!this.prepFb) {
					this.prepTex = gl.createTexture();
					gl.bindTexture(gl.TEXTURE_2D, this.prepTex);
					gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.fbW, this.fbH);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
					this.prepFb = gl.createFramebuffer();
					gl.bindFramebuffer(gl.FRAMEBUFFER, this.prepFb);
					gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.prepTex, 0);
					// carte des zones claires (deux images 16 fois plus petites de côté)
					const tex = () => {
						const t = gl.createTexture(), f = gl.createFramebuffer();
						gl.bindTexture(gl.TEXTURE_2D, t);
						gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, Math.ceil(this.fbW / 16), Math.ceil(this.fbH / 16));
						gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
						gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
						gl.bindFramebuffer(gl.FRAMEBUFFER, f);
						gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
						return [t, f];
					};
					[this.maskRTex, this.maskRFb] = tex();
					[this.maskTex, this.maskFb] = tex();
					this.bloomTex = gl.createTexture();
					gl.bindTexture(gl.TEXTURE_2D, this.bloomTex);
					gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, Math.ceil(this.fbW / 2), Math.ceil(this.fbH / 2));
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
					gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
					this.bloomFb = gl.createFramebuffer();
					gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFb);
					gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.bloomTex, 0);
					if (!this.bloomProg) this.bloomProg = compileEnd(gl, this._bloomStart || compileStart(gl, QUAD_VS, BLOOM_FS));
					if (!this.maskRProg) { const [a, b] = this._maskStart || [compileStart(gl, QUAD_VS, MASKR_FS), compileStart(gl, QUAD_VS, MASKD_FS)]; this.maskRProg = compileEnd(gl, a); this.maskDProg = compileEnd(gl, b); }
				}
				gl.bindFramebuffer(gl.FRAMEBUFFER, this.prepFb);
				gl.viewport(0, 0, vw, vh);
				if (this.tiled && full) gl.clear(gl.COLOR_BUFFER_BIT);   // (recouverte en entier : voir le ciel)
				const Q = this.prepProg;
				gl.useProgram(Q.p);
				gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, null);
				gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fbDepth); gl.uniform1i(Q.u.uDepth, 1);
				gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.fbTex); gl.uniform1i(Q.u.uSrc, 0);
				gl.uniform2f(Q.u.uSize, vw, vh);
				gl.uniformMatrix4fv(Q.u.uInvPV, false, invPV);
				this._setFog(Q.u);
				gl.uniform3fv(Q.u.uSun, lux.sun); gl.uniform3fv(Q.u.uSunCol, lux.sunCol);
				gl.uniform3fv(Q.u.uSkyTop, lux.top); gl.uniform3fv(Q.u.uSkyHor, lux.hor);
				gl.uniform1f(Q.u.uExp, lux.exp); gl.uniform1f(Q.u.uNight, lux.night);
				gl.bindVertexArray(this.quadVao);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				if (often) gl.flush();
				// carte des zones claires : le plus clair de chaque carré de 16 x 16, puis à portée de chaque halo (rayons 7 S et
				// 22 S de FX_FS, S = vh / 300 ; compté en carrés, avec une marge)
				const cw = Math.ceil(vw / 16), chh = Math.ceil(vh / 16), S = vh / 300, k = r => Math.ceil((r + 1) / 16) + 1;
				gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskRFb);
				gl.viewport(0, 0, cw, chh);
				gl.useProgram(this.maskRProg.p);
				gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
				gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.prepTex); gl.uniform1i(this.maskRProg.u.uPrep, 0);
				gl.uniform2i(this.maskRProg.u.uSize, vw, vh);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFb);
				gl.useProgram(this.maskDProg.p);
				gl.bindTexture(gl.TEXTURE_2D, this.maskRTex); gl.uniform1i(this.maskDProg.u.uMaskR, 0);
				gl.uniform2i(this.maskDProg.u.uCells, cw, chh);
				gl.uniform2i(this.maskDProg.u.uK, k(7 * S), k(22 * S));
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				// le halo (BLOOM_FS), dans une image deux fois plus petite de côté
				if (!this._noHalo) {
					const B = this.bloomProg;
					gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFb);
					gl.viewport(0, 0, Math.ceil(vw / 2), Math.ceil(vh / 2));
					if (this.tiled && full) gl.clear(gl.COLOR_BUFFER_BIT);
					gl.useProgram(B.p);
					gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.maskTex); gl.uniform1i(B.u.uMask, 1);
					gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.prepTex); gl.uniform1i(B.u.uPrep, 0);
					gl.uniform2f(B.u.uSize, vw, vh);
					gl.uniform1f(B.u.uNight, lux.night);
					gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
					gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
				}
				if (often) gl.flush();
			}
			// HD (image de la taille de l'écran, sans flou) : directement à l'écran, sans image intermédiaire ni recopie
			const direct = this.hd && vw === this.canvas.width && vh === this.canvas.height;
			this._mark('fx');
			gl.bindFramebuffer(gl.FRAMEBUFFER, direct ? null : this._fxTarget());
			gl.viewport(0, 0, vw, vh);
			if (this.tiled && direct) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);   // (l'écran, recouvert en entier)
			const X = this.fxProg;
			gl.useProgram(X.p);
			gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fbDepth); gl.uniform1i(X.u.uDepth, 1);
			gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.fbTex); gl.uniform1i(X.u.uSrc, 0);
			gl.uniform2f(X.u.uSize, vw, vh);
			gl.uniform1f(X.u.uNear, this.camNear); gl.uniform1f(X.u.uFar, this.camFar);
			gl.uniform1f(X.u.uFocal, this.camSy * vh / 2);
			this._setFog(X.u); gl.uniform1f(X.u.uSat, this.tune().sat);
			setSky(X.u);   // ciel d'origine (SKYO) : le halo d'un kube presque effacé le lit comme celui du ciel
			gl.uniform1i(X.u.uFx, this.fx);
			gl.uniform1i(X.u.uXray, this.xray ? 1 : 0);
			if (lux) {
				gl.uniformMatrix4fv(X.u.uInvPV, false, invPV);
				gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.prepTex); gl.uniform1i(X.u.uPrep, 3);
				gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.maskTex); gl.uniform1i(X.u.uMask, 4);
				gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.bloomTex); gl.uniform1i(X.u.uBloom, 5); gl.activeTexture(gl.TEXTURE0);
				gl.uniform2f(X.u.uBloomSize, Math.ceil(this.fbW / 2), Math.ceil(this.fbH / 2));
				gl.uniform2f(X.u.uBloomLim, Math.ceil(vw / 2) - 0.5, Math.ceil(vh / 2) - 0.5);
				gl.uniform3fv(X.u.uSun, lux.sun); gl.uniform3fv(X.u.uSunCol, lux.sunCol);
				gl.uniform3fv(X.u.uSkyTop, lux.top); gl.uniform3fv(X.u.uSkyHor, lux.hor);
				gl.uniform1f(X.u.uExp, lux.exp); gl.uniform1f(X.u.uNight, lux.night);
				// soleil à l'écran (pour les rayons)
				const L = lux.sun.map(v => v * 1000), cl = [0, 1, 2, 3].map(r => pv[r] * L[0] + pv[4 + r] * L[1] + pv[8 + r] * L[2] + pv[12 + r]);
				if (cl[3] > 0) {
					const sx = (cl[0] / cl[3] * 0.5 + 0.5) * vw, sy = (cl[1] / cl[3] * 0.5 + 0.5) * vh;
					const out = Math.max(0, Math.max(-sx, sx - vw) / vw, Math.max(-sy, sy - vh) / vh);
					gl.uniform3f(X.u.uSunScreen, sx, sy, Math.max(0, 1 - out * 2));
				} else gl.uniform3f(X.u.uSunScreen, 0, 0, 0);
			}
			gl.uniform1f(X.u.uTime, opts.time || 0);
			gl.bindVertexArray(this.quadVao);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);   // pas de boucle au prochain rendu
			gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, null);
			gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, null);
			gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
			if (direct) { gl.bindVertexArray(null); return; }
			src = this.fxTex;
		}

		// recopie à l'écran avec le flou d'origine (plus fort en mouvement)
		this._mark('copie');
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.CULL_FACE);
		gl.disable(gl.BLEND);
		const W = this.canvas.width, H = this.canvas.height, pix = H / (this.hd ? 300 : this.bufH);
		// en mouvement : le flou en deux passes (SEP_FS), si la carte sait dessiner dans une image en nombres flottants
		if (low && this._sepTarget(W, vh)) {
			const S = this.sepProg || (this.sepProg = compileEnd(gl, this._sepStart || compileStart(gl, QUAD_VS, SEP_FS)));
			const tx = this._sepX ||= sepTaps(1.15, 3), ty = this._sepY ||= sepTaps(0.65, 2);
			gl.useProgram(S.p);
			gl.bindVertexArray(this.quadVao);
			gl.activeTexture(gl.TEXTURE0);
			gl.uniform1i(S.u.uSrc, 0);
			gl.uniform2f(S.u.uCanvas, W, H);
			gl.uniform1f(S.u.uPix, pix);
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.sepFb);
			gl.viewport(0, 0, W, vh);
			gl.bindTexture(gl.TEXTURE_2D, src);
			gl.uniform2f(S.u.uSize, vw, vh);
			gl.uniform1i(S.u.uDir, 0); gl.uniform1i(S.u.uN, tx.n); gl.uniform2fv(S.u.uW, tx.a);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, W, H);
			gl.bindTexture(gl.TEXTURE_2D, this.sepTex);
			gl.uniform2f(S.u.uSize, W, vh);
			gl.uniform1i(S.u.uDir, 1); gl.uniform1i(S.u.uN, ty.n); gl.uniform2fv(S.u.uW, ty.a);
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			gl.bindTexture(gl.TEXTURE_2D, null);
			gl.bindVertexArray(null);
			return;
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, W, H);
		if (this.tiled) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);   // (l'écran, recouvert en entier)
		const B = this.blitProg;
		gl.useProgram(B.p);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, src);
		gl.uniform1i(B.u.uSrc, 0);
		gl.uniform2f(B.u.uCanvas, this.canvas.width, this.canvas.height);
		gl.uniform2f(B.u.uSize, vw, vh);
		// un « pixel d'origine » = 1/300 de la hauteur de l'image
		gl.uniform1f(B.u.uPix, pix);
		// BlurFilter(2.5, 1.5, 2) en mouvement, BlurFilter(1.5, 0.5, 3) à l'arrêt -> écart-type équivalent ; HD : pas de flou,
		// agrandie en douceur si elle a été calculée plus petite que l'écran (résolution adaptative)
		const taps = this.hd ? null : low ? (this._tapsLow ||= blurTaps(1.15, 0.65)) : (this._tapsRest ||= blurTaps(0.6, 0));
		gl.uniform1i(B.u.uNT, taps ? taps.n : 0);
		if (taps) gl.uniform3fv(B.u.uTap, taps.a);
		gl.uniform1i(B.u.uLinear, this.hd && (vw !== this.canvas.width || vh !== this.canvas.height) ? 1 : 0);
		gl.bindVertexArray(this.quadVao);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		gl.bindVertexArray(null);
	}

	// mode diagnostic (?diag, js/diag.js) : passe finale recompilée sans le halo, les rayons ou les nuages, pour mesurer sur un
	// téléphone ce que coûte chacun. Rien de tout ça n'est utilisé hors du mode diagnostic.
	diagFx(o) {
		const gl = this.gl;
		if (!this._fxOrig) this._fxOrig = this.fxProg;
		let fs = FX_FS;
		if (o.noHalo) fs = fs.replace('if (mk.r > 0.8 || mk.g > 0.72)', 'if (false)');
		this._noHalo = !!o.noHalo;   // (sans la passe du halo non plus)
		if (o.noRays) fs = fs.replace('if (uSunScreen.z > 0.0) {', 'if (false) {');
		if (o.noClouds) fs = fs.replace('if (haze > 0.0 && (isSky || deep > 0.0)) {', 'if (false) {');
		if (this.fxProg !== this._fxOrig) gl.deleteProgram(this.fxProg.p);
		this.fxProg = fs === FX_FS ? this._fxOrig : compile(gl, QUAD_VS, fs);
	}

	_initAvatars() {
		const gl = this.gl;
		this.avatarProg = compileAvatar(gl);
		this.avatarVao = avatarCube(gl);
		gl.bindVertexArray(null);
	}

	// avatars : [{ x, y, z (pieds), a (angle du regard), color: [r, g, b] }]
	_drawAvatars(list, pv, setSky, particles, lux) {
		const gl = this.gl, A = this.avatarProg, u = A.u, eye = this.eye;
		gl.useProgram(A.p);
		gl.uniform1i(u.uLux, lux ? 1 : 0);
		if (lux) {   // éclairage de la Montre Kwatch, comme pour le monde (carte d'ombre déjà sur l'unité 2)
			gl.uniformMatrix4fv(u.uLPV, false, this.lpv);
			gl.uniform1f(u.uShadowTexel, this.shadowTexel);
			gl.uniform3fv(u.uSun, lux.sun); gl.uniform3fv(u.uSunCol, lux.sunCol); gl.uniform3fv(u.uAmb, lux.amb);
			gl.uniform3fv(u.uSkyTop, lux.top); gl.uniform3fv(u.uSkyHor, lux.hor);
			gl.uniform1f(u.uExp, lux.exp); gl.uniform1f(u.uNight, lux.night);
			gl.uniform2fv(u.uGlowK, this.avGlowK || AV_GLOW_K);
		}
		gl.uniformMatrix4fv(u.uProj, false, pv);
		gl.uniform1f(u.uFogD2, this.fogD2);
		gl.bindVertexArray(this.avatarVao);
		gl.disable(gl.CULL_FACE);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.uniform1i(u.uTex, 0);
		if (setSky) setSky(u);
		gl.uniform1f(u.uSpread, 0);
		u._last = {};   // lot de personnages : drawAvatar n'envoie que les uniformes qui changent
		for (const p of list) {
			const crouch = p.sneak || 0, sneakA = 0, mcRaise = (1 - Math.cos(sneakA)) * (NECK - HIP);
			// nage : le personnage s'enfonce, la surface de l'eau cache le bas du corps ; noyade / lave : il coule
			const origin = [p.x - eye[0], p.y - eye[1], p.z - eye[2] - mcRaise - 0.07 * crouch + (p.bob || 0) - (p.sink || 0)];
			// kube tenu en main (en petit) : sa texture, ou sa couleur s'il est en verre teinté ; rien pour la main vide
			const hb = p.held && !(p.cam > 0.3) ? this.blocks[p.held] : null;   // (pendant une photo : l'appareil à la place)
			const sp = hb && hb.kind === K_SPECIAL ? this.specialIndex[p.held] : -1;
			if (hb) {
				gl.uniform3i(u.uTiles, hb.side, hb.up, hb.down);
				const C = this.specialColors, m = sp >= 0 ? this.specialMult[sp] : 0;
				gl.uniform4f(u.uFlat, ...(sp >= 0 ? [C[sp * 4] * m, C[sp * 4 + 1] * m, C[sp * 4 + 2] * m, C[sp * 4 + 3]] : [0, 0, 0, 0]));
				gl.uniform1i(u.uMirage, hb.kind === K_INVISIBLE ? 1 : 0);
			}
			if (lux) gl.uniform2fv(u.uGlow, this._avatarGlow(p.x, p.y, p.z));
			gl.uniform1f(u.uFogD2, this._fogAt(p.x, p.y));
			drawAvatar(gl, u, p, origin, !!hb, sp >= 0);
		}
		gl.uniform1f(u.uFogD2, this.fogD2);
		u._last = null;   // fin du lot : les gouttes ci-dessous (et l'aperçu de la Garde-robe) envoient tout
		// flash des appareils photo (game.animOther, p.flash) : un éclat devant l'objectif, tourné vers celui qui regarde (une plaque
		// très fine), lumière ajoutée en dégradé rond : un cœur blanc très fort, un halo bleuté, une traînée horizontale
		const flashes = list.filter(p => p.flash > 0);
		if (flashes.length) {
			gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); gl.depthMask(false);
			gl.uniform2f(u.uGlow, 0, 0); gl.uniform1i(u.uPart, 14);
			gl.uniform2f(u.uRot, 1, 0); gl.uniform3f(u.uOff, 0, 0, 0);
			gl.uniform4f(u.uRotK, 0, 0, 0, 0); gl.uniform4f(u.uRoll, 0, 0, 0, 0); gl.uniform4f(u.uRotA, 0, 0, 0, 0); gl.uniform4f(u.uRotB, 0, 0, 0, 0);
			gl.uniform4f(u.uTint, 0, 0, 0, 0);
			for (const p of flashes) {
				// devant l'appareil (src/js/look.js : sur l'œil droit, 2 pixels à droite du milieu de la tête, face avant à 6,5 pixels du
				// cou) : un demi-pixel devant sa face avant, en haut, là où est le flash d'un vrai appareil ; la tête suit le regard
				// (rotation autour du cou, comme l'appareil)
				const pa = p.pitch || 0, f0 = 7 * PX, u0 = 4 * PX, fw = f0 * Math.cos(pa) - u0 * Math.sin(pa), fu = f0 * Math.sin(pa) + u0 * Math.cos(pa);
				const yaw = p.a ?? p.bodyA, c = Math.cos(yaw), s0 = Math.sin(yaw), rt = -2 * PX;
				let fx = p.x + c * fw - s0 * rt, fy = p.y + s0 * fw + c * rt, fz = p.z + NECK + fu + (p.bob || 0) - (p.sink || 0);
				// (la plaque un peu avancée vers celui qui regarde : la tête, juste derrière, ne la coupe pas)
				{ const dx = eye[0] - fx, dy = eye[1] - fy, dz = eye[2] - fz, d = Math.hypot(dx, dy, dz) || 1, m = Math.min(0.15, d * 0.5) / d; fx += dx * m; fy += dy * m; fz += dz * m; }
				const ta = Math.atan2(eye[1] - fy, eye[0] - fx);   // la plaque face à celui qui regarde
				gl.uniform2f(u.uRot, Math.cos(ta), Math.sin(ta));
				// [largeur, hauteur, force, r, g, b]
				for (const [w, h, k, r, g, b] of [[1.6, 1.6, 0.7, 0.85, 0.92, 1], [2.4, 0.16, 0.9, 0.8, 0.9, 1], [0.45, 0.45, 3, 1, 1, 1]]) {
					const f = p.flash, sw = w * (0.6 + 0.4 * f), sh = h * (0.6 + 0.4 * f);
					gl.uniform4f(u.uFlat, r, g, b, k * f);
					gl.uniform3f(u.uOrigin, fx - eye[0], fy - eye[1], fz - sh / 2 - eye[2]);
					gl.uniform3f(u.uSize, 0.002, sw, sh);
					gl.drawArrays(gl.TRIANGLES, 0, 36);
				}
			}
			gl.disable(gl.BLEND); gl.depthMask(true);
		}
		// gouttes de sueur (joueurs épuisés) : petits cubes bleu clair
		if (particles && particles.length) {
			gl.uniform2f(u.uGlow, 0, 0);
			gl.uniform1i(u.uPart, 7);
			gl.uniform2f(u.uRot, 1, 0);
			gl.uniform3f(u.uOff, 0, 0, 0);
			gl.uniform4f(u.uRotK, 0, 0, 0, 0); gl.uniform4f(u.uRoll, 0, 0, 0, 0); gl.uniform4f(u.uRotA, 0, 0, 0, 0); gl.uniform4f(u.uRotB, 0, 0, 0, 0);
			gl.uniform4f(u.uTint, 0, 0, 0, 0);
			for (const d of particles) {
				if (d.s <= 0) continue;
				gl.uniform3f(u.uOrigin, d.x - eye[0], d.y - eye[1], d.z - eye[2]);
				gl.uniform3f(u.uSize, d.s, d.s, d.s * 1.4);
				gl.drawArrays(gl.TRIANGLES, 0, 36);
			}
		}
		gl.bindVertexArray(null);
	}

	// lumière de la lave et des kubes Lumière reçue par un personnage (Montre Kwatch) : même propagation que _glowField (un niveau
	// de moins par kube, en contournant les murs), dans une boîte de GLOW_R kubes autour de lui ; moyenne des cases des jambes et du
	// buste, [lave, Lumière] de 0 à 1. Gardée par case (vidée quand un kube change ou qu'une zone arrive)
	_avatarGlow(x, y, z) {
		const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z + 0.01), key = ix + ',' + iy + ',' + iz;
		if (!this.avGlow) this.avGlow = new Map();
		let g = this.avGlow.get(key);
		if (g) return g;
		g = new Float32Array(2);
		if (this.avGlow.size > 512) this.avGlow.clear();
		this.avGlow.set(key, g);
		const R = GLOW_R, W = 2 * R + 1, A = W * W, lavaId = this.lavaId, lightId = this.lightId, s = this.store, kind = this.kind;
		const z0 = Math.max(0, iz - R), H = Math.min(ZSIZE, iz + R + 2) - z0;
		if (H <= 0) return g;   // bien au-dessus du monde
		const vox = new Uint8Array(A * H);
		let any = false;
		for (let j = 0; j < W; j++)
			for (let i = 0; i < W; i++) {
				const wx = ix + i - R, wy = iy + j - R;
				const zone = s.getZone(wx >> 8, wy >> 8);
				if (!zone) continue;
				const d = zone.blocks, base = (wx & 255) | ((wy & 255) << 8);
				for (let k = 0; k < H; k++) {
					const v = d[base | ((z0 + k) << 16)];
					if (v === 0) continue;
					vox[i + j * W + k * A] = v;
					if (v === lavaId || v === lightId) any = true;
				}
			}
		if (!any) return g;
		const src = [[lavaId, LAVA_LEVEL], [lightId, LIGHT_LEVEL]];
		const opaque = v => v !== 0 && kind[v] === K_SOLID;
		for (let ch = 0; ch < 2; ch++) {
			const [sid, E] = src[ch];
			if (sid <= 0) continue;
			const L = new Uint8Array(A * H);
			let q = [];
			for (let k = 0; k < vox.length; k++) if (vox[k] === sid) { L[k] = E; q.push(k); }
			while (q.length) {
				const nq = [];
				for (const k of q) {
					const l = L[k] - 1;
					if (l <= 0) continue;
					const i = k % W, j = ((k / W) | 0) % W, h = (k / A) | 0;
					const go = n => { if (!opaque(vox[n]) && L[n] < l) { L[n] = l; nq.push(n); } };
					if (i > 0) go(k - 1); if (i < W - 1) go(k + 1);
					if (j > 0) go(k - W); if (j < W - 1) go(k + W);
					if (h > 0) go(k - A); if (h < H - 1) go(k + A);
				}
				q = nq;
			}
			let sum = 0, cnt = 0;
			for (const h of [iz - z0, iz + 1 - z0]) {
				if (h < 0 || h >= H) continue;
				const k = R + R * W + h * A;
				if (opaque(vox[k]) && !L[k]) continue;
				sum += L[k]; cnt++;
			}
			g[ch] = cnt ? Math.min(1, sum / cnt / E) : 0;
		}
		return g;
	}

	// position à l'écran (0..1) d'un point du monde, ou null s'il est derrière la caméra
	project(x, y, z) {
		const m = this.lastPV, e = this.eye;
		if (!m || !e) return null;
		const rx = x - e[0], ry = y - e[1], rz = z - e[2];
		const cx = m[0] * rx + m[4] * ry + m[8] * rz + m[12];
		const cy = m[1] * rx + m[5] * ry + m[9] * rz + m[13];
		const cw = m[3] * rx + m[7] * ry + m[11] * rz + m[15];
		if (cw <= 0.05) return null;
		return { x: (cx / cw + 1) / 2, y: (1 - cy / cw) / 2, d: cw };
	}

	_drawSelect(sel, u) {
		const gl = this.gl;
		const b = this.blocks[sel.id];
		if (!b) return;
		// kube invisible (îles mirages) survolé : rien, il doit rester invisible ; dans la main, il prend la couleur du ciel
		if (b.kind === K_INVISIBLE && !sel.ghost) return;
		// kube spécial (améthyste, rubis, ombre...) : verre teinté, même dans la main avant d'être posé
		const special = b.kind === K_SPECIAL;
		const buf = new Buf(256);
		for (let f = 0; f < 6; f++) {
			const F = FACES[f];
			const tile = special ? this.specialIndex[sel.id] : f === 4 ? b.up : f === 5 ? b.down : b.side;
			const shade = Math.round(b.shade[F.s] * 200);
			let flags = b.anim ? (b.anim === 48 ? 1 : 2) << 2 : 0;
			if (b.kind === K_INVISIBLE) flags |= 16;   // kube mirage : la couleur du ciel, même dans la main
			for (const cr of F.c) buf.push(cr[0], cr[1], cr[2], tile, flags | cr[3] | (cr[4] << 1), shade);
		}
		gl.bindVertexArray(this.selVao);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.selBuf);
		gl.bufferData(gl.ARRAY_BUFFER, buf.a.subarray(0, buf.n), gl.DYNAMIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_BYTE, 12, 0);
		gl.enableVertexAttribArray(1);
		gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, 12, 4);
		gl.enableVertexAttribArray(2);
		gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_BYTE, 12, 8);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
		gl.uniform3f(u.uOrigin, sel.x - this.eye[0], sel.y - this.eye[1], sel.z - this.eye[2]);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
		gl.enable(gl.POLYGON_OFFSET_FILL);
		gl.polygonOffset(-1, -4);
		// comme Kube.hx : le kube sélectionné (ou à poser) est dessiné plus clair (ombrage + 128/256)
		gl.uniform1f(u.uBright, 0.5);
		gl.uniform1f(u.uAlpha, 1);
		if (special) {
			gl.uniform1i(u.uMode, 1);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);   // couleur prémultipliée, comme les kubes spéciaux posés
			gl.depthMask(false);
		}
		gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_INT, 0);
		if (special) { gl.uniform1i(u.uMode, 0); gl.depthMask(true); }
		gl.disable(gl.POLYGON_OFFSET_FILL);
		gl.uniform1f(u.uBright, 0);
		gl.uniform1f(u.uAlpha, 1);
	}
}

export { CH };
