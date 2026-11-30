import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { Client, Value } from '@libsql/client';

const MAGIC = Buffer.from('PARYBACKUP\x01', 'binary');
const MAX_BYTES = 256 * 1024 * 1024;
type BackupCell = null | string | { integer: string } | { real: number } | { blob: string };
type SchemaEntry = { type: 'table' | 'index' | 'trigger' | 'view'; name: string; sql: string };
export type BackupTable = { name: string; columns: string[]; rows: BackupCell[][]; fingerprint: string };
export type DatabaseSnapshot = {
  format: 'pary-database'; version: 1; createdAt: string;
  schema: SchemaEntry[]; tables: BackupTable[];
  sequence: { name: string; seq: string }[]; userVersion: number; applicationId: number;
};
export type DatabaseBackupReport = {
  format: 'pary-backup-v1'; createdAt: string; encrypted: true; bytes: number;
  fingerprint: string; tables: { name: string; rows: number; fingerprint: string }[];
};
export class DatabaseBackupError extends Error {}
const fail = (message: string): never => { throw new DatabaseBackupError(message); };
export function quoteBackupIdentifier(value: string): string { return `"${value.replaceAll('"', '""')}"`; }
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

/** A random 32-byte key, never a password. The caller must keep it separate from the backup. */
export function parseBackupKey(value: string): Buffer {
  const input = value.trim();
  const key = /^[a-fA-F0-9]{64}$/.test(input) ? Buffer.from(input, 'hex') : /^[A-Za-z0-9+/]{43}=$/.test(input) ? Buffer.from(input, 'base64') : undefined;
  if (!key || key.byteLength !== 32) return fail('Ключ резервной копии должен содержать 32 случайных байта в hex или base64.');
  return key;
}
function encodeCell(value: Value): BackupCell {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'bigint') return { integer: value.toString() };
  if (typeof value === 'number' && Number.isFinite(value)) return Number.isInteger(value) ? { integer: String(value) } : { real: value };
  if (value instanceof ArrayBuffer) return { blob: Buffer.from(value).toString('base64') };
  if (ArrayBuffer.isView(value)) return { blob: Buffer.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).toString('base64') };
  return fail('В базе найдено значение неподдерживаемого формата.');
}
export function decodeBackupCell(value: BackupCell): null | string | bigint | number | Uint8Array {
  if (value === null || typeof value === 'string') return value;
  if ('integer' in value && /^-?\d+$/.test(value.integer)) return BigInt(value.integer);
  if ('real' in value && typeof value.real === 'number' && Number.isFinite(value.real)) return value.real;
  if ('blob' in value && typeof value.blob === 'string' && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.blob)) return Buffer.from(value.blob, 'base64');
  return fail('Резервная копия содержит некорректное значение.');
}
export function backupTableFingerprint(columns: string[], rows: BackupCell[][]): string {
  // SQLite is allowed to return rows in a different order after restoration.
  return sha(JSON.stringify({ columns, rows: rows.map(row => JSON.stringify(row)).sort() }));
}
/** All schema and rows are read from a single read-only database transaction. */
export async function exportDatabaseSnapshot(client: Client): Promise<DatabaseSnapshot> {
  const tx = await client.transaction('read');
  try {
    // A remote Turso transaction has a short lifetime. Read its metadata and rows
    // in two round trips, irrespective of the number of application tables.
    const metadata = await tx.batch([
      "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END,name",
      "SELECT name FROM sqlite_schema WHERE name='sqlite_sequence'",
      'PRAGMA user_version',
      'PRAGMA application_id',
    ]);
    const schema: SchemaEntry[] = metadata[0].rows.map(row => ({ type: String(row.type) as SchemaEntry['type'], name: String(row.name), sql: String(row.sql) }));
    if (!schema.length) fail('База пуста: резервная копия не создана.');
    const tableSchema = schema.filter(entry => entry.type === 'table');
    for (const entry of tableSchema) {
      if (/^CREATE\s+VIRTUAL\s+TABLE\b/i.test(entry.sql)) fail('Экспорт виртуальных таблиц требует отдельной проверки.');
    }
    const hasSequence = metadata[1].rows.length > 0;
    const statements = tableSchema.flatMap(entry => [`PRAGMA table_xinfo(${quoteBackupIdentifier(entry.name)})`, `SELECT * FROM ${quoteBackupIdentifier(entry.name)}`]);
    if (hasSequence) statements.push('SELECT name,seq FROM sqlite_sequence ORDER BY name');
    const contents = statements.length ? await tx.batch(statements) : [];
    const tables: BackupTable[] = tableSchema.map((entry, index) => {
      // SELECT * may include generated columns. Only ordinary columns enter the
      // backup so generated values are recomputed by the original schema on restore.
      const columns = contents[index * 2].rows.filter(column => Number(column.hidden) === 0).map(column => String(column.name));
      const result = contents[index * 2 + 1];
      const rows = result.rows.map(row => columns.map(column => encodeCell(row[column])));
      return { name: entry.name, columns, rows, fingerprint: backupTableFingerprint(columns, rows) };
    });
    const sequence = hasSequence ? contents[contents.length - 1].rows.map(row => ({ name: String(row.name), seq: String(row.seq) })) : [];
    const userVersion = Number(Object.values(metadata[2].rows[0])[0]);
    const applicationId = Number(Object.values(metadata[3].rows[0])[0]);
    const snapshot: DatabaseSnapshot = { format: 'pary-database', version: 1, createdAt: new Date().toISOString(), schema, tables, sequence, userVersion, applicationId };
    await tx.commit();
    return snapshot;
  } catch (error) { if (!tx.closed) await tx.rollback(); throw error; }
  finally { tx.close(); }
}

export function validateDatabaseSnapshot(input: unknown): DatabaseSnapshot {
  if (!input || typeof input !== 'object') return fail('Неверный формат резервной копии.');
  const value = input as DatabaseSnapshot;
  if (value.format !== 'pary-database' || value.version !== 1 || !Array.isArray(value.schema) || !Array.isArray(value.tables) || !Array.isArray(value.sequence) || !Number.isInteger(value.userVersion) || !Number.isInteger(value.applicationId) || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) return fail('Неверный формат резервной копии.');
  const tableNames = new Set<string>();
  for (const table of value.tables) {
    if (!table || typeof table.name !== 'string' || table.name.startsWith('sqlite_') || tableNames.has(table.name) || !Array.isArray(table.columns) || !table.columns.length || table.columns.some(column => typeof column !== 'string') || new Set(table.columns).size !== table.columns.length || !Array.isArray(table.rows)) fail('Неверная таблица в резервной копии.');
    tableNames.add(table.name);
    for (const row of table.rows) {
      if (!Array.isArray(row) || row.length !== table.columns.length) fail('Неверная строка в резервной копии.');
      for (const cell of row) { if (cell !== null && typeof cell !== 'string' && (typeof cell !== 'object' || Array.isArray(cell))) fail('Неверное значение резервной копии.'); decodeBackupCell(cell); }
    }
    if (table.fingerprint !== backupTableFingerprint(table.columns, table.rows)) fail('Контрольная сумма таблицы не совпадает.');
  }
  const schemaNames = new Set<string>();
  for (const entry of value.schema) {
    if (!entry || !['table', 'index', 'trigger', 'view'].includes(entry.type) || typeof entry.name !== 'string' || entry.name.startsWith('sqlite_') || typeof entry.sql !== 'string' || !/^CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\b/i.test(entry.sql) || schemaNames.has(entry.name)) fail('Неверная схема резервной копии.');
    schemaNames.add(entry.name);
    if (entry.type === 'table' && !tableNames.has(entry.name)) fail('В резервной копии отсутствует содержимое таблицы.');
  }
  if (value.schema.filter(entry => entry.type === 'table').length !== tableNames.size) fail('Схема и данные резервной копии не совпадают.');
  for (const sequence of value.sequence) if (!sequence || !tableNames.has(sequence.name) || !/^\d+$/.test(sequence.seq)) fail('Неверная последовательность резервной копии.');
  return value;
}

export function encryptDatabaseSnapshot(snapshot: DatabaseSnapshot, key: Uint8Array): Buffer {
  if (key.byteLength !== 32) fail('Некорректный ключ резервной копии.');
  const plain = Buffer.from(JSON.stringify(validateDatabaseSnapshot(snapshot)));
  if (plain.byteLength > MAX_BYTES) fail('Резервная копия превышает допустимый размер.');
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(MAGIC);
  const encrypted = Buffer.concat([cipher.update(gzipSync(plain)), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted]);
}
export function decryptDatabaseBackup(bytes: Uint8Array, key: Uint8Array): DatabaseSnapshot {
  try {
    const data = Buffer.from(bytes);
    if (key.byteLength !== 32 || data.length < MAGIC.length + 29 || data.length > MAX_BYTES || !data.subarray(0, MAGIC.length).equals(MAGIC)) return fail('Неверная резервная копия или ключ.');
    const offset = MAGIC.length, decipher = createDecipheriv('aes-256-gcm', key, data.subarray(offset, offset + 12));
    decipher.setAAD(MAGIC); decipher.setAuthTag(data.subarray(offset + 12, offset + 28));
    const plain = gunzipSync(Buffer.concat([decipher.update(data.subarray(offset + 28)), decipher.final()]), { maxOutputLength: MAX_BYTES });
    return validateDatabaseSnapshot(JSON.parse(plain.toString('utf8')));
  } catch (error) { if (error instanceof DatabaseBackupError) throw error; return fail('Не удалось открыть резервную копию: неверный ключ или файл повреждён.'); }
}
export function databaseBackupReport(snapshot: DatabaseSnapshot, bytes: Uint8Array): DatabaseBackupReport {
  return { format: 'pary-backup-v1', createdAt: snapshot.createdAt, encrypted: true, bytes: bytes.byteLength, fingerprint: sha(Buffer.from(bytes)), tables: snapshot.tables.map(table => ({ name: table.name, rows: table.rows.length, fingerprint: table.fingerprint })) };
}
export async function createDatabaseBackup(client: Client, key: Uint8Array): Promise<{ bytes: Buffer; report: DatabaseBackupReport }> {
  const snapshot = await exportDatabaseSnapshot(client), bytes = encryptDatabaseSnapshot(snapshot, key);
  return { bytes, report: databaseBackupReport(snapshot, bytes) };
}
