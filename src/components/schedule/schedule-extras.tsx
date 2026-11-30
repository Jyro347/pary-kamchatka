'use client';
import {ArrowRight,CalendarCheck,CalendarClock,RefreshCw} from 'lucide-react';
import {addDays,dateKey,dayIndex,formatDate,weekStart} from '@/domain/dates';
import {selectedWeekRelation} from '@/domain/schedule-navigation';
import type {ScheduleOverview} from '@/domain/types';
import './schedule-extras.css';

export function WeekNotices({date,now,overview,offline,onDate}:{date:string;now:number;overview:ScheduleOverview|null;offline:boolean;onDate:(date:string)=>void}){
 const relation=selectedWeekRelation(date,now),week=weekStart(date),publication=overview?.publication;
 const today=dateKey(now),sundayPreview=dayIndex(today)===6&&week===addDays(weekStart(today),7);
 const available=!offline&&publication&&publication.weekStart>week&&publication.weekStart>=weekStart(dateKey(now));
 return <div className="schedule-notices">
  {relation!=='current'&&!sundayPreview&&<div className="schedule-week-notice"><CalendarClock size={19}/><div><strong>{relation==='past'?'Вы смотрите прошедшую неделю':'Вы смотрите будущую неделю'}</strong><p>{formatDate(week)} — {formatDate(addDays(week,5))}</p></div><button onClick={()=>onDate(dateKey(now))}>К текущей <ArrowRight size={15}/></button></div>}
  {available&&<div className="schedule-week-notice schedule-publication"><CalendarCheck size={20}/><div><strong>Опубликовано новое расписание</strong><p>На {formatDate(publication.weekStart)} — {formatDate(addDays(publication.weekStart,5))}</p></div><button onClick={()=>onDate(publication.weekStart)}>Открыть <ArrowRight size={15}/></button></div>}
 </div>;
}
export function ScheduleRefresh({busy,disabled,onRefresh}:{busy:boolean;disabled:boolean;onRefresh:()=>void}){
 return <button className="icon-button schedule-refresh" aria-label="Обновить расписание" title="Обновить расписание" disabled={busy||disabled} aria-busy={busy} onClick={onRefresh}><RefreshCw size={15} className={busy?'is-spinning':''}/></button>;
}
