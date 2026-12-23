// Base de données PostgreSQL (schéma : server/schema.sql, appliqué par « npm run db:sync », hors du serveur).
// Connexion : KUBE_DB_URL (postgres://utilisateur:mot de passe@hôte:port/base) ou DATABASE_URL, sinon KUBE_DB_HOST, KUBE_DB_PORT,
// KUBE_DB_NAME, KUBE_DB_USER, KUBE_DB_PASS (l'ancien KUBE_DB_DSN « pgsql:host=…;dbname=… » est aussi compris).
// Chaque requête HTTP prend une connexion du pool à sa première requête SQL et la rend à la fin (transaction annulée si
// elle est restée ouverte). Les requêtes s'écrivent avec des « ? », comme avant ; les dates sont en UTC.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { cfg } from '../config.mjs';

// valeurs telles que le jeu les attend : dates en texte UTC (« 2026-12-03 10:00:00 »), BIGINT (COUNT, identifiants) et
// NUMERIC (SUM) en nombres
pg.types.setTypeParser(1114, v => v);    // TIMESTAMP
pg.types.setTypeParser(1082, v => v);    // DATE
pg.types.setTypeParser(20, v => parseInt(v, 10));
pg.types.setTypeParser(1700, v => parseFloat(v));

function connection() {
	const url = cfg('db_url') || process.env.DATABASE_URL;
	if (url) return { connectionString: url };
	const c = { host: cfg('db_host'), port: cfg('db_port'), database: cfg('db_name'), user: cfg('db_user'), password: cfg('db_pass') };
	const dsn = cfg('db_dsn');   // ancien format (PDO)
	if (dsn) for (const part of String(dsn).replace(/^pgsql:/, '').split(';')) {
		const [k, v] = part.split('=').map(s => s?.trim());
		if (k === 'host') c.host ??= v; else if (k === 'port') c.port ??= +v; else if (k === 'dbname') c.database ??= v;
	}
	for (const k of Object.keys(c)) if (c[k] === null || c[k] === undefined) delete c[k];
	if (c.password !== undefined) c.password = String(c.password);
	return c;
}

export const pool = new pg.Pool({
	...connection(),
	max: cfg('db_pool', 20),
	idleTimeoutMillis: 60000,
	connectionTimeoutMillis: 10000,
	options: '-c TimeZone=UTC',
	application_name: 'kube',
});
pool.on('error', e => console.error('Kube base : connexion perdue :', e.message));

// « ? » -> « $1, $2… » (hors des textes entre apostrophes), une fois par requête différente
const converted = new Map();
function sqlPg(sql) {
	let out = converted.get(sql);
	if (out === undefined) {
		let n = 0, quote = false;
		out = '';
		for (const ch of sql) {
			if (ch === "'") quote = !quote;
			out += ch === '?' && !quote ? '$' + ++n : ch;
		}
		if (converted.size < 5000) converted.set(sql, out);
	}
	return out;
}
// un booléen n'est jamais envoyé tel quel : les colonnes « oui / non » sont des SMALLINT 0 / 1
const param = v => v === true ? 1 : v === false ? 0 : v === undefined ? null : v;

export class Db {
	constructor() { this.client = null; this.connecting = null; this.tx = false; this.queue = Promise.resolve(); }

	async conn() {
		if (this.client) return this.client;
		this.connecting ??= pool.connect().then(c => { this.client = c; this.connecting = null; return c; });
		return this.connecting;
	}
	// requêtes d'une même connexion l'une après l'autre (plusieurs lancées ensemble, Promise.all, attendent leur tour)
	query(sql, args = [], rowMode) {
		const run = async () => (await this.conn()).query({ text: sqlPg(sql), values: args.map(param), rowMode });
		const p = this.queue.then(run, run);
		this.queue = p.catch(() => { });
		return p;
	}
	// résultat complet (rowCount : lignes touchées)
	q(sql, args) { return this.query(sql, args); }
	async one(sql, args) { return (await this.query(sql, args)).rows[0] ?? null; }
	async all(sql, args) { return (await this.query(sql, args)).rows; }
	async rows(sql, args) { return (await this.query(sql, args, 'array')).rows; }   // lignes en listes [v1, v2…]
	async val(sql, args) { const r = (await this.query(sql, args, 'array')).rows[0]; return r === undefined ? null : r[0] ?? null; }
	// INSERT … : identifiant de la ligne créée
	async insertId(sql, args) { return (await this.query(sql + ' RETURNING id', args)).rows[0].id; }
	// insère row (colonne -> valeur) ; si la clé existe déjà, remplace les colonnes update (aucune : la ligne existante reste)
	async upsert(table, row, key, update) {
		const cols = Object.keys(row);
		const set = update.map(c => `${c} = EXCLUDED.${c}`).join(', ');
		await this.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT (${key.join(', ')}) `
			+ (update.length ? `DO UPDATE SET ${set}` : 'DO NOTHING'), Object.values(row));
	}
	async begin() { await this.query('BEGIN'); this.tx = true; }
	async commit() { await this.query('COMMIT'); this.tx = false; }
	// connexion rendue au pool (fin de requête, ou avant un long travail sans base) ; une requête suivante en reprend une
	async release() {
		await this.queue;   // requêtes encore en cours
		const c = this.client ?? (this.connecting ? await this.connecting.catch(() => null) : null);
		this.client = null; this.connecting = null; this.queue = Promise.resolve();
		if (!c) return;
		let broken = null;
		if (this.tx) { this.tx = false; try { await c.query('ROLLBACK'); } catch (e) { broken = e; } }
		c.release(broken ?? undefined);
	}
}

// schéma de la base (schema.sql, à côté du dossier core/ : server/ ou build/) : appliqué par « npm run db:sync » (dbsync.mjs), pas
// par le serveur, dont le compte n'a pas forcément le droit de changer le schéma. Tout est « IF NOT EXISTS » : une base existante
// ne perd rien. L'empreinte du fichier appliqué est gardée (schema_sync) : le serveur refuse de démarrer sur une base pas à jour.
const SCHEMA = fileURLToPath(new URL('../schema.sql', import.meta.url));
const schemaSql = () => fs.readFileSync(SCHEMA, 'utf8');
export const schemaHash = () => crypto.createHash('sha256').update(schemaSql()).digest('hex');
export async function migrate() {
	const sql = schemaSql();
	await pool.query(sql);
	await pool.query(`INSERT INTO schema_sync (id, hash, at) VALUES (1, $1, CURRENT_TIMESTAMP) ON CONFLICT (id) DO UPDATE SET hash = $1, at = CURRENT_TIMESTAMP`,
		[crypto.createHash('sha256').update(sql).digest('hex')]);
}
// au démarrage du serveur : 'ok', 'missing' (base vide ou jamais synchronisée), 'old' (schema.sql a changé depuis le dernier
// db:sync) ou 'unknown' (table schema_sync illisible pour ce compte : on démarre quand même)
export async function schemaState() {
	try {
		const r = await pool.query('SELECT hash FROM schema_sync WHERE id = 1');
		if (!r.rows.length) return 'missing';
		return r.rows[0].hash === schemaHash() ? 'ok' : 'old';
	} catch (e) {
		if (e.code === '42P01') return 'missing';   // table absente
		if (e.code === '42501') return 'unknown';   // pas le droit de la lire
		throw e;
	}
}
