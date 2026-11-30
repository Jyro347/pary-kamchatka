'use client';
import { useEffect, useState } from 'react';
import { ArrowRight, CalendarClock, History } from 'lucide-react';
import type { Change } from '@/domain/types';
import { relativeDay, clock } from '@/domain/dates';
import { api, errorMessage } from '@/lib/api/client';
import { useRealtime } from '@/lib/ws/realtime';
import { Dialog } from '@/components/ui/dialog';
import { Loading, ErrorState, Empty } from '@/components/ui/states';
import { changeDescription } from '@/domain/schedule-changes';
export { changeDescription } from '@/domain/schedule-changes';
export function HistoryPanel({onClose,onRead,onSummary}:{onClose:()=>void;onRead:()=>void;onSummary?:()=>void}){
 const [changes,setChanges]=useState<Change[]|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 useRealtime(true, event => {
  if (event.type.startsWith('lesson.') || event.type.startsWith('schedule.')) {
   setRetry(value => value + 1);
  }
 });
 useEffect(()=>{
  let active=true;
  api.changes().then(async result=>{
   if(!active)return;
   setChanges(result.changes);
   try{
    const ids=result.changes.map(change=>change.id);
    // Match the server's limit without limiting how much history is displayed.
    for(let offset=0;offset<ids.length&&active;offset+=300){await api.readChanges(ids.slice(offset,offset+300));}
    if(active)onRead();
   }catch(err){if(active)setError(errorMessage(err));}
  }).catch(err=>{if(active)setError(errorMessage(err));});
  return()=>{active=false;};
 },[retry,onRead]);
 return <Dialog title="Изменения расписания" onClose={onClose}>
  <p className="dialog-subtitle">Всё, что поменялось в вашей группе</p>
  {onSummary && <button type="button" className="publication-summary-button history-summary-button" onClick={onSummary}>
    <CalendarClock size={19} aria-hidden="true"/>
    <span>Сводка публикации</span>
    <ArrowRight size={16} aria-hidden="true"/>
  </button>}
  {error && <ErrorState message={error} onRetry={() => { setError(''); setRetry(retry + 1); }}/>}
  {changes === null && !error && <Loading/>}
  {changes && changes.length > 0 && <>
    {onSummary && <h3 className="history-timeline-label">История изменений</h3>}
    <div className="timeline">{changes.map((change, index) => {
      const day = relativeDay(change.publishedAt);
      const firstOfDay = index === 0 || relativeDay(changes[index - 1].publishedAt) !== day;
      return <article key={change.id} className="timeline-item">
        <span className="timeline-dot"><History size={14}/></span>
        <div>
          {firstOfDay && <h3 className="timeline-day">{day}</h3>}
          <div className="timeline-time">{clock(change.publishedAt)}</div>
          <h4>{change.subject}</h4>
          <p>{changeDescription(change)} <ArrowRight size={13}/></p>
        </div>
      </article>;
    })}</div>
  </>}
  {changes?.length === 0 && !error && <Empty title="Пока без изменений" detail="Новые публикации для вашей группы появятся здесь."/>}
 </Dialog>;
}
