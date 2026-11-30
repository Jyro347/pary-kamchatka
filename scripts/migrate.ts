import 'dotenv/config';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getClient, closeDb } from '../src/server/db';
import { migrateCollegeTimezone } from './timezone-migration';
import { cleanupDemoSchedule } from '../src/server/services/demo-cleanup';
export async function migrate():Promise<void> {
  const client=getClient();
  await client.execute('PRAGMA foreign_keys = ON');
  await client.execute('CREATE TABLE IF NOT EXISTS pary_migrations (name TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)');
  const files=(await readdir(resolve('drizzle'))).filter(name=>/^\d+.*\.sql$/.test(name)).sort();
  for(const file of files){
    const sql=await readFile(resolve('drizzle',file),'utf8');const statements=sql.split(';').map(s=>s.trim()).filter(Boolean);
    const tx=await client.transaction('write');
    try{const applied=await tx.execute({sql:'SELECT name FROM pary_migrations WHERE name = ?',args:[file]});if(!applied.rows.length){if(file==='0002_fixed_utc12.sql')await migrateCollegeTimezone(tx);for(const statement of statements)await tx.execute(statement);if(file==='0003_schedule_visibility.sql')await cleanupDemoSchedule(tx);await tx.execute({sql:'INSERT INTO pary_migrations (name,applied_at) VALUES (?,?)',args:[file,Date.now()]});}await tx.commit();}
    catch(error){if(!tx.closed)await tx.rollback();throw error;}finally{tx.close();}
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  migrate().then(()=>console.log('Миграция выполнена.')).catch(error=>{console.error(error instanceof Error?error.message:'Ошибка миграции.');process.exitCode=1;}).finally(closeDb);
}
