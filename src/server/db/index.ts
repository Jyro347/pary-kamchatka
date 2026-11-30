import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as schema from './schema';

let client: Client | undefined;
let database: LibSQLDatabase<typeof schema> | undefined;
export function databaseConfig(env:NodeJS.ProcessEnv=process.env):{url:string;authToken?:string} {
  const production=env.NODE_ENV==='production';
  const localTestRequested=production&&env.PARY_LOCAL_PRODUCTION_TEST==='1';
  if(localTestRequested&&env.VERCEL)throw new Error('Production требует удалённую Turso: PARY_LOCAL_PRODUCTION_TEST запрещён на Vercel.');
  const localTest=localTestRequested&&!env.VERCEL&&env.DATABASE_URL?.startsWith('file:');
  const url=localTest?env.DATABASE_URL!:env.TURSO_DATABASE_URL||env.DATABASE_URL||(production?'':'file:.data/pary.db');
  const authToken=env.TURSO_AUTH_TOKEN;
  if(localTestRequested&&!localTest)throw new Error('Production требует явный DATABASE_URL=file: для локальной проверки PWA. Автоматическая локальная база запрещена.');
  if(production&&!localTest&&(!/^(libsql|https|wss):\/\//.test(url)||!authToken))throw new Error('Production требует TURSO_DATABASE_URL удалённой базы и TURSO_AUTH_TOKEN. Локальная база запрещена.');
  if(!url)throw new Error('Не задан URL базы данных.');
  return {url,authToken:localTest?undefined:authToken};
}
export function getClient(): Client {
  if (client) return client;
  const {url,authToken}=databaseConfig();
  if (url.startsWith('file:')) {
    const file = url.slice(5);
    if (file !== ':memory:') mkdirSync(dirname(resolve(file)), {recursive:true});
  }
  client = createClient({url, authToken, timeout:5000});
  return client;
}
export function getDb(): LibSQLDatabase<typeof schema> {
  if (!database) database = drizzle(getClient(), {schema});
  return database;
}
export function closeDb(): void { client?.close(); client = undefined; database = undefined; }
