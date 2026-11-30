import 'dotenv/config';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeDb, getClient } from '../src/server/db';
import { cleanupDemoSchedule } from '../src/server/services/demo-cleanup';

export { cleanupDemoSchedule };

async function run(): Promise<void> {
  const client = getClient();
  await client.execute('PRAGMA foreign_keys=ON');
  const tx = await client.transaction('write');
  try {
    const result = await cleanupDemoSchedule(tx);
    await tx.commit();
    console.log(`Демонстрационные записи скрыты: ${result.lessons} занятий, ${result.changes} изменений.`);
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally { tx.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run().catch(error => {
    console.error(error instanceof Error ? error.message : 'Не удалось скрыть демонстрационные записи.');
    process.exitCode = 1;
  }).finally(closeDb);
}
