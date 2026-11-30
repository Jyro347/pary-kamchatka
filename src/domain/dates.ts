// Fixed UTC+12. The IANA Etc/GMT signs are reversed; this zone has no DST.
export const TIME_ZONE = 'Etc/GMT-12';
export function dateKey(time: number | Date = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {timeZone: TIME_ZONE, year:'numeric',month:'2-digit',day:'2-digit'}).format(time);
}
export function addDays(date: string, days: number): string { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); }
export function dayIndex(date: string): number { return (new Date(date+'T12:00:00Z').getUTCDay()+6)%7; }
export function weekStart(date: string): string { return addDays(date, -dayIndex(date)); }
export function seedWeek(date: string): string { return dayIndex(date)===6 ? addDays(weekStart(date),7) : weekStart(date); }
export function clock(time: number): string {return new Intl.DateTimeFormat('ru-RU',{timeZone:TIME_ZONE,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(time);}
// UTC midnight is local noon, preserving the supplied civil date at UTC+12.
export function formatDate(date: string, options: Intl.DateTimeFormatOptions = {day:'numeric',month:'long'}): string {return new Intl.DateTimeFormat('ru-RU',{...options,timeZone:TIME_ZONE}).format(new Date(date+'T00:00:00Z'));}
export function monthKey(time: number = Date.now()): string {return dateKey(time).slice(0,7);}
export function shiftMonth(month: string, delta: number): string {const d=new Date(month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,7);}
export function relativeDay(time: number, now = Date.now()): string {const date=dateKey(time), today=dateKey(now);return date===today?'Сегодня':date===addDays(today,-1)?'Вчера':formatDate(date,{day:'numeric',month:'long'});}
export function temporalStatus(lesson: {startsAt:number;endsAt:number;status:string}, now: number): string | null {if(lesson.status==='cancelled')return null;if(lesson.startsAt<=now&&now<lesson.endsAt)return 'Сейчас';const mins=Math.ceil((lesson.startsAt-now)/60000);return mins>0&&mins<=60?`Через ${mins} мин`:null;}
