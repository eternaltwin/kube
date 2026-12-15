// Monde d'origine (musée) : fabrique ses données directement à partir de l'archive publique d'Eternaltwin
// (gitlab.com/eternaltwin/kube/world-archive, un pg_dump PostgreSQL au format « custom »), sans PostgreSQL, Docker ni Python.
// Même résultat, octet pour octet, que tools/musee/export.py :
//   <dossier>/w/<cx div 16>/<cx>_<cy>.bin : une grande zone (colonne data de la table chunks, telle quelle)
//   <dossier>/zones.json : zones nommées [x, y, nom, propriétaire, description (texte), année de fin de location]
// Le dump est lu au fil de l'eau (fichier local ou adresse https, reprise automatique si la connexion coupe) : rien n'est gardé
// à part le résultat. Lancé par le panneau admin dans un thread à part (game/musee.mjs), ou à la main :
//   node server/game/musee-fabrique.mjs <fichier .pgdump ou adresse> <dossier de sortie>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { decodeEntities } from './entites-html.mjs';

export const ARCHIVE_URL = 'https://gitlab.com/eternaltwin/kube/world-archive/-/raw/main/kube_db-2022-04-02.pgdump';

// ------------------------------------------------------------------ source : fichier ou adresse, lue par morceaux
// Une adresse est relue à partir de l'octet où elle s'est arrêtée (en-tête Range) si la connexion coupe, jusqu'à 20 fois.
async function* source(src, info) {
	if (!/^https?:\/\//.test(src)) {
		info.total = fs.statSync(src).size;
		for await (const c of fs.createReadStream(src, { highWaterMark: 1 << 20 })) yield c;
		return;
	}
	let pos = 0, essais = 0;
	for (;;) {
		try {
			const res = await fetch(src, { headers: pos ? { Range: `bytes=${pos}-` } : {} });
			if (!res.ok || (pos && res.status !== 206)) throw new Error('téléchargement : HTTP ' + res.status);
			if (!pos) info.total = +res.headers.get('content-length') || 0;
			for await (const c of res.body) { pos += c.length; yield Buffer.from(c.buffer, c.byteOffset, c.length); }
			if (info.total && pos < info.total) throw new Error('téléchargement interrompu');
			return;
		} catch (e) {
			if (++essais > 20) throw e;
			info.log?.(`connexion coupée (${e.message}) ; reprise à ${Math.round(pos / 1e6)} Mo`);
			await new Promise(r => setTimeout(r, 5000 * Math.min(essais, 6)));
		}
	}
}

// lecture des octets du dump, dans l'ordre (le format est lu d'un bout à l'autre, sans retour en arrière)
class Lecteur {
	constructor(it) { this.it = it; this.buf = Buffer.alloc(0); this.p = 0; this.lu = 0; }
	async need(n) {
		while (this.buf.length - this.p < n) {
			const { value, done } = await this.it.next();
			if (done) throw new Error('fin du dump inattendue');
			this.buf = this.p < this.buf.length ? Buffer.concat([this.buf.subarray(this.p), value]) : value;
			this.p = 0;
		}
	}
	async bytes(n) { await this.need(n); const b = this.buf.subarray(this.p, this.p + n); this.p += n; this.lu += n; return b; }
	async byte() { return (await this.bytes(1))[0]; }
	async int() {   // octet de signe puis intSize octets, poids faible d'abord
		const b = await this.bytes(1 + this.intSize);
		let v = 0;
		for (let i = this.intSize; i >= 1; i--) v = v * 256 + b[i];
		return b[0] ? -v : v;
	}
	async str() { const n = await this.int(); return n < 0 ? null : (await this.bytes(n)).toString('utf8'); }
	async eof() {
		if (this.buf.length - this.p > 0) return false;
		const { value, done } = await this.it.next();
		if (done) return true;
		this.buf = value; this.p = 0; return false;
	}
}

// ------------------------------------------------------------------ format custom de pg_dump (pg_backup_archiver.c, pg_backup_custom.c)
async function enTete(L) {
	const magic = (await L.bytes(5)).toString('latin1');
	if (magic !== 'PGDMP') throw new Error("ce n'est pas un pg_dump au format custom");
	const vmaj = await L.byte(), vmin = await L.byte(); await L.byte();
	const v = vmaj * 100 + vmin;
	if (v < 112 || v > 116) throw new Error(`version du format pg_dump non prise en charge : ${vmaj}.${vmin}`);
	L.intSize = await L.byte(); L.offSize = await L.byte();
	if (await L.byte() !== 1) throw new Error("ce n'est pas un pg_dump au format custom");
	let comp;
	if (v >= 115) { comp = await L.byte(); comp = comp === 0 ? 0 : comp === 1 ? -1 : 99; }   // 1 = gzip
	else comp = await L.int();
	if (comp !== 0 && comp !== -1 && !(comp >= 1 && comp <= 9)) throw new Error('compression du dump non prise en charge');
	for (let i = 0; i < 7; i++) await L.int();   // date
	await L.str(); await L.str(); await L.str();    // base, version du serveur, version de pg_dump
	const toc = [], n = await L.int();
	for (let i = 0; i < n; i++) {
		const e = { id: await L.int(), data: await L.int() };
		await L.str(); await L.str();                    // tableoid, oid
		e.tag = await L.str(); e.desc = await L.str();
		await L.int();                                   // section
		await L.str(); await L.str();                    // defn, dropStmt
		e.copy = await L.str();
		e.ns = await L.str();
		await L.str();                                   // tablespace
		await L.str();                                   // tableam (1.14+)
		if (v >= 116) await L.int();                     // relkind
		await L.str(); await L.str();                    // owner, « false » (anciens WITH OIDS)
		while (await L.str() !== null);                  // dépendances
		await L.byte(); await L.bytes(L.offSize);        // position des données (inutile : lecture dans l'ordre)
		toc.push(e);
	}
	return { comp, toc };
}

// colonnes d'une instruction « COPY public.t (a, b, c) FROM stdin; »
const colonnes = copy => copy.slice(copy.indexOf('(') + 1, copy.lastIndexOf(')')).split(',').map(s => s.trim().replace(/^"|"$/g, ''));

// champ du format texte de COPY : \N = null, barres obliques inverses à défaire
function champ(s) {
	if (s === undefined) throw new Error('rangée incomplète dans le dump');
	if (s === '\\N') return null;
	if (s.indexOf('\\') < 0) return s;
	return s.replace(/\\(?:([0-7]{1,3})|x([0-9a-fA-F]{1,2})|(.))/g, (_, o, x, c) => {
		if (o) return String.fromCharCode(parseInt(o, 8));
		if (x) return String.fromCharCode(parseInt(x, 16));
		return { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }[c] ?? c;
	});
}

// Lit tout le dump ; pour chaque ligne des tables demandées, appelle onLigne[table](champs bruts, index des colonnes).
async function lireDump(src, onLigne, info) {
	const L = new Lecteur(source(src, info)[Symbol.asyncIterator]());
	const { comp, toc } = await enTete(L);
	const parId = new Map(toc.filter(e => e.desc === 'TABLE DATA' && e.ns === 'public' && onLigne[e.tag]).map(e => [e.id, e]));
	if (parId.size !== Object.keys(onLigne).length) throw new Error('tables absentes du dump : ' + Object.keys(onLigne).join(', '));
	let faites = 0;
	while (faites < parId.size && !(await L.eof())) {
		const type = await L.byte(), id = await L.int();
		if (type !== 1) throw new Error('bloc de type ' + type + ' inattendu');
		const e = parId.get(id);
		let traiter = null, z = null, reste = '', idx = null, erreur = null;
		if (e) {
			const cols = colonnes(e.copy);
			idx = Object.fromEntries(cols.map((c, i) => [c, i]));
			const f = onLigne[e.tag];
			// une ligne par rangée ; la fin des données (« \. ») et les lignes vides qui la suivent sont sautées
			const ligne = l => { if (l && l !== '\\.') f(l.split('\t'), idx); };
			traiter = texte => {
				if (erreur) return;
				try {
					const lignes = (reste + texte).split('\n');
					reste = lignes.pop();
					lignes.forEach(ligne);
				} catch (err) { erreur = err; z?.destroy(); }
			};
			traiter.fin = () => { if (!erreur) ligne(reste); };
			if (comp) {
				z = zlib.createInflate();
				z.setEncoding('utf8');   // les caractères coupés entre deux morceaux sont recollés par le décodeur
				z.on('data', traiter);
				z.on('error', err => { erreur ??= err; });
			}
		}
		for (;;) {
			const n = await L.int();
			if (n === 0) break;
			const b = await L.bytes(n);
			if (!e) continue;
			if (z) { if (!z.write(b) && !erreur) await new Promise(r => { z.once('drain', r); z.once('close', r); }); }
			else traiter(b.toString('utf8'));   // dump sans compression (rare) : supposé sans caractère coupé entre blocs
			if (erreur) throw erreur;
			info.progress?.(L.lu);
		}
		if (z) await new Promise(r => { z.once('end', r); z.once('close', r); z.end(); });
		if (erreur) throw erreur;
		if (e) { traiter.fin(); faites++; }
		info.progress?.(L.lu);
	}
	if (faites < parId.size) throw new Error('données des tables introuvables dans le dump');
}

// ------------------------------------------------------------------ zones.json : comme export.py
function texte(h) {
	h = h.replace(/<br\s*\/?>|<\/p>/gi, '\n');
	h = h.replace(/<[^>]+>/g, '');
	return [...stripPy(decodeEntities(h).replace(/\n{3,}/g, '\n\n'))].slice(0, 600).join('');
}
// trim de Python : espaces Unicode compris
const ESP = /^[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;   // str.isspace de Python
function stripPy(s) { return s.replace(ESP, ''); }

export async function fabriquer(src, dest, info = {}) {
	fs.mkdirSync(path.join(dest, 'w'), { recursive: true });
	const dirs = new Set(), zones = [];
	let n = 0, taille = 0;
	await lireDump(src, {
		chunks(f, c) {
			const d = champ(f[c.data]);
			if (d === null) return;
			const cx = +f[c.cx], cy = +f[c.cy];
			if (!d.startsWith('\\x')) throw new Error('bytea attendu au format hex');
			const data = Buffer.from(d.slice(2), 'hex');
			const dir = path.join(dest, 'w', String(Math.floor(cx / 16)));
			if (!dirs.has(dir)) { fs.mkdirSync(dir, { recursive: true }); dirs.add(dir); }
			fs.writeFileSync(path.join(dir, `${cx}_${cy}.bin`), data);
			n++; taille += data.length;
			if (n % 20000 === 0) info.log?.(`${n} grandes zones, ${Math.round(taille / 1e6)} Mo`);
		},
		zones(f, c) {
			const name = champ(f[c.name]);
			if (name === null || name === '') return;
			const fin = champ(f[c.location_end]);
			zones.push([+f[c.x], +f[c.y], [...decodeEntities(name)].slice(0, 60).join(''), champ(f[c.owner]) || '',
				texte(champ(f[c.description]) ?? ''), fin === null ? null : +fin.slice(0, 4)]);
		},
	}, info);
	fs.writeFileSync(path.join(dest, 'zones.json'), JSON.stringify(zones));
	info.log?.(`total : ${n} grandes zones, ${Math.round(taille / 1e6)} Mo, ${dirs.size} dossiers ; ${zones.length} zones nommées`);
	return { grandesZones: n, octets: taille, zones: zones.length };
}

// ------------------------------------------------------------------ lancement : thread du serveur ou ligne de commande
if (!isMainThread && workerData?.musee) {
	const { src, dest } = workerData;
	const info = {
		log: m => parentPort.postMessage({ log: m }),
		progress: lu => { const t = Date.now(); if (t - (info.t || 0) > 1000) { info.t = t; parentPort.postMessage({ lu, total: info.total }); } },
	};
	fabriquer(src, dest, info).then(r => parentPort.postMessage({ fini: r }), e => parentPort.postMessage({ erreur: e.message }));
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [src = ARCHIVE_URL, dest = 'archive'] = process.argv.slice(2);
	const t0 = Date.now();
	const info = { log: m => console.log(m), progress: lu => { const t = Date.now(); if (t - (info.t || 0) > 10000) { info.t = t; console.log(`${Math.round(lu / 1e6)} / ${Math.round((info.total || 0) / 1e6)} Mo lus`); } } };
	fabriquer(src, dest, info).then(r => console.log(JSON.stringify(r), Math.round((Date.now() - t0) / 1000) + ' s'), e => { console.error(e); process.exit(1); });
}
