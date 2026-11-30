import type {Client} from '@libsql/client';
import {addDays,dateKey,weekStart} from '@/domain/dates';
import type {Profile,ScheduleOverview} from '@/domain/types';
import {getClient} from '../db';
import {ApiError} from '../errors';
import {ScheduleFallbackService} from './schedule-fallback';
import {lessonFromRow} from './import';
import {readTeacherResolver} from './teacher-directory';

/** Current-time context stays separate from the historical week being browsed. */
export class ScheduleOverviewService{
 constructor(private client:Client=getClient()){}
 async get(user:Profile,now=Date.now()):Promise<ScheduleOverview>{
  const account=(await this.client.execute({sql:'SELECT group_id FROM users WHERE id=?',args:[user.id]})).rows[0];
  if(!account)throw new ApiError('Войдите в профиль.',401,'UNAUTHORIZED');
  const groupId=String(account.group_id),week=weekStart(dateKey(now)),next=addDays(week,7);
  const fallback=new ScheduleFallbackService(this.client);
  await fallback.ensure(groupId,week);await fallback.ensure(groupId,next);
  const [publication,lessons,horizon]=await this.client.batch([
   {sql:"SELECT s.week_start,w.updated_at FROM schedule_week_sources s JOIN schedule_weeks w ON w.group_id=s.group_id AND w.week_start=s.week_start JOIN import_drafts d ON d.id=s.draft_id WHERE s.group_id=? AND s.mode='pdf' AND w.published=1 AND d.state='published' ORDER BY s.week_start DESC LIMIT 1",args:[groupId]},
   {sql:"SELECT l.* FROM lessons l JOIN schedule_weeks w ON w.group_id=l.group_id AND w.week_start=l.week_start WHERE l.group_id=? AND l.week_start>=? AND l.week_start<=? AND w.published=1 AND l.status='scheduled' AND l.ends_at>? AND NOT EXISTS(SELECT 1 FROM lesson_archives a WHERE a.lesson_id=l.id) ORDER BY l.starts_at LIMIT 3",args:[groupId,week,next,now]},
   {sql:'SELECT count(*) AS count FROM schedule_weeks WHERE group_id=? AND week_start IN (?,?) AND published=1',args:[groupId,week,next]},
  ],'read');
  const resolve=await readTeacherResolver(this.client),row=publication.rows[0];
  return{groupId,serverNow:now,horizonPublished:Number(horizon.rows[0]?.count)===2,publication:row?{weekStart:String(row.week_start),publishedAt:Number(row.updated_at)}:null,lessons:lessons.rows.map(row=>{const lesson=lessonFromRow(row);return{...lesson,teacher:resolve(lesson.teacher)};})};
 }
}
