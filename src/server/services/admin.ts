import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { groups, lessons, scheduleWeeks } from '../db/schema';
import { validateWeek } from '../validation';
import { scheduleFallbackService } from './schedule-fallback';
import type { ScheduleSource } from '@/domain/types';
export async function listWeeks(week:string):Promise<{groups:{id:string;name:string;published:boolean;version:number;lessonCount:number;source?:ScheduleSource}[]}> {
  validateWeek(week);
  for(const group of await getDb().select({id:groups.id}).from(groups))await scheduleFallbackService.ensure(group.id,week);
  const rows=await getDb().select({id:groups.id,name:groups.name,published:scheduleWeeks.published,version:scheduleWeeks.version,lessonCount:sql<number>`count(${lessons.id})`}).from(groups)
    .leftJoin(scheduleWeeks,and(eq(scheduleWeeks.groupId,groups.id),eq(scheduleWeeks.weekStart,week)))
    .leftJoin(lessons,and(eq(lessons.groupId,groups.id),eq(lessons.weekStart,week),eq(scheduleWeeks.published,true),eq(lessons.status,'scheduled'),sql`NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=${lessons.id})`)).groupBy(groups.id,groups.name,scheduleWeeks.published,scheduleWeeks.version).orderBy(groups.id);
  return {groups:await Promise.all(rows.map(async row=>({...row,published:row.published||false,version:row.version||0,lessonCount:Number(row.lessonCount),source:await scheduleFallbackService.getSource(row.id,week)})))};
}
