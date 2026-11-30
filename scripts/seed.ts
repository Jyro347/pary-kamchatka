import 'dotenv/config';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { getDb, closeDb } from '../src/server/db';
import { groups,scheduleWeeks,lessons,scheduleChanges,seedState } from '../src/server/db/schema';
import { DEMO_GROUPS,demoWeek } from '../src/data/fixtures';
import { dateKey,seedWeek } from '../src/domain/dates';
import { validateDate } from '../src/server/validation';
export async function seed(baseDate?:string):Promise<string> {
  const db=getDb();if(baseDate)validateDate(baseDate);
  const [saved]=await db.select().from(seedState).where(eq(seedState.key,'initial_week')).limit(1);
  const week=baseDate?seedWeek(baseDate):saved?.value||seedWeek(dateKey());
  await db.transaction(async tx=>{
    await tx.insert(groups).values(DEMO_GROUPS).onConflictDoNothing();
    await tx.insert(seedState).values({key:'initial_week',value:week}).onConflictDoNothing();
    for(let i=0;i<DEMO_GROUPS.length;i++){
      const group=DEMO_GROUPS[i],id=`week:${group.id}:${week}`;
      // Never change an existing week, including its publication/version state.
      const [existing]=await tx.select().from(scheduleWeeks).where(and(eq(scheduleWeeks.groupId,group.id),eq(scheduleWeeks.weekStart,week))).limit(1);
      if(existing)continue;
      const data=demoWeek(group,week,i), createdAt=data.lessons[0].updatedAt;
      await tx.insert(scheduleWeeks).values({id,groupId:group.id,weekStart:week,published:true,version:1,updatedAt:createdAt});
      await tx.insert(lessons).values(data.lessons.map(l=>({...l,weekStart:week,createdAt})));
      await tx.insert(scheduleChanges).values(data.changes.map(c=>({id:c.id,lessonId:c.lessonId,groupId:c.groupId,kind:c.kind,beforeJson:JSON.stringify(c.before),afterJson:JSON.stringify(c.after),publishedAt:c.publishedAt})));
    }
  });
  return week;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const argIndex=process.argv.indexOf('--date');seed(argIndex>=0?process.argv[argIndex+1]:process.env.SEED_BASE_DATE).then(week=>console.log(`Начальные данные сохранены для недели ${week}.`)).catch(error=>{console.error(error instanceof Error?error.message:'Ошибка seed.');process.exitCode=1;}).finally(closeDb);}
