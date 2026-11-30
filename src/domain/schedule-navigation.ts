import {dateKey,weekStart} from './dates';
import type {Lesson} from './types';

export type ScheduleDestination={date:string;lessonId?:string;groupId?:string};
export function validScheduleDate(value:string|null|undefined):value is string{
 if(!value||!/^20\d{2}-\d{2}-\d{2}$/.test(value))return false;
 const time=Date.parse(value+'T00:00:00Z');return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
const identifier=(value:string|null,max:number)=>value&&value.length<=max&&/^[A-Za-z0-9:_-]+$/.test(value)?value:undefined;
export function readScheduleDestination(search:string):ScheduleDestination|null{
 const params=new URLSearchParams(search),date=params.get('date')??params.get('week');
 if(!validScheduleDate(date))return null;
 return{date,lessonId:identifier(params.get('lesson'),120),groupId:identifier(params.get('group'),64)};
}
export function scheduleLink(destination:ScheduleDestination):string{
 if(!validScheduleDate(destination.date))return '/';
 const params=new URLSearchParams({date:destination.date});
 const lesson=identifier(destination.lessonId??null,120),group=identifier(destination.groupId??null,64);
 if(lesson)params.set('lesson',lesson);if(group)params.set('group',group);
 return '/?'+params.toString();
}
export function selectedWeekRelation(date:string,now:number):'past'|'current'|'future'{
 const selected=weekStart(date),current=weekStart(dateKey(now));return selected<current?'past':selected>current?'future':'current';
}
export function upcomingLesson(lessons:Lesson[],now:number):{lesson:Lesson;live:boolean;minutes:number}|null{
 const active=lessons.filter(lesson=>lesson.status==='scheduled'&&lesson.endsAt>now).sort((a,b)=>a.startsAt-b.startsAt);
 const lesson=active.find(lesson=>lesson.startsAt<=now)??active[0];
 if(!lesson)return null;
 const live=lesson.startsAt<=now;return{lesson,live,minutes:Math.max(1,Math.ceil(((live?lesson.endsAt:lesson.startsAt)-now)/60000))};
}
export function minutesLabel(minutes:number):string{
 if(minutes<60)return `${minutes} мин`;
 const hours=Math.floor(minutes/60),rest=minutes%60;return `${hours} ч${rest?` ${rest} мин`:''}`;
}
