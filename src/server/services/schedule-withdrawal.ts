import { randomUUID } from 'node:crypto';
import type { Client } from '@libsql/client';
import { getClient } from '../db';
import { ApiError } from '../errors';
import { deleteWeekSchema, parse, validateWeek } from '../validation';
import { archiveWeek, reconcileSchedule } from './schedule-fallback';

export class ScheduleWithdrawalService {
  constructor(private readonly client?: Client) {}
  async remove(week: string, versions: Record<string,number>): Promise<{ok:true;affectedWeeks:number;restored:false}> {
    validateWeek(week);parse(deleteWeekSchema,{versions});
    const tx=await (this.client??getClient()).transaction('write');
    try {
      const published=(await tx.execute({sql:'SELECT group_id,version FROM schedule_weeks WHERE week_start=? AND published=1',args:[week]})).rows;
      if(published.length!==Object.keys(versions).length||published.some(row=>versions[String(row.group_id)]!==Number(row.version))) {
        throw new ApiError('Расписание изменилось. Обновите неделю и подтвердите удаление заново.',409,'SCHEDULE_CONFLICT');
      }
      const dependent=(await tx.execute({sql:"SELECT s.group_id,s.week_start FROM schedule_week_sources s WHERE mode='carryover' AND source_week_start=? AND week_start<>? AND NOT EXISTS (SELECT 1 FROM schedule_manual_weeks m WHERE m.group_id=s.group_id AND m.week_start=s.week_start)",args:[week,week]})).rows;
      const allGroups=(await tx.execute('SELECT id FROM groups')).rows.map(row=>String(row.id));
      const now=Date.now(), affected=new Set([week,...dependent.map(row=>String(row.week_start))]);
      // Revoke every publication revision from the selected week, so no stale draft can revive its PDF.
      const drafts=(await tx.execute("SELECT id,week_start,state,data_json FROM import_drafts WHERE state IN ('published','review')")).rows;
      for(const row of drafts) {
        const selected=String(row.week_start)===week;
        if(!selected&&!(row.state==='review'&&affected.has(String(row.week_start)))) continue;
        const data=JSON.parse(String(row.data_json));data.state='cancelled';
        await tx.execute({sql:"UPDATE import_drafts SET state='cancelled',data_json=?,updated_at=? WHERE id=?",args:[JSON.stringify(data),now,row.id]});
      }
      for(const groupId of allGroups) {
        await tx.execute({sql:'INSERT INTO schedule_weeks (id,group_id,week_start,published,version,updated_at) VALUES (?,?,?,0,0,?) ON CONFLICT(group_id,week_start) DO NOTHING',args:[randomUUID(),groupId,week,now]});
        await archiveWeek(tx,groupId,week,now);
        await tx.execute({sql:'INSERT INTO schedule_week_withdrawals (group_id,week_start,created_at) VALUES (?,?,?) ON CONFLICT(group_id,week_start) DO UPDATE SET created_at=excluded.created_at',args:[groupId,week,now]});
      }
      for(const row of dependent) {
        const groupId=String(row.group_id),dependentWeek=String(row.week_start);
        await archiveWeek(tx,groupId,dependentWeek,now);
        await reconcileSchedule(tx,groupId,dependentWeek);
      }
      await tx.commit();
      return {ok:true,affectedWeeks:affected.size,restored:false};
    } catch(error) { if(!tx.closed) await tx.rollback();throw error; }
    finally { tx.close(); }
  }
}
export const deleteWeek=(week:string,versions:Record<string,number>)=>new ScheduleWithdrawalService().remove(week,versions);
