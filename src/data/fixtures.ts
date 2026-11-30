import { addDays } from '../domain/dates';
import type { Group, Lesson, Change } from '../domain/types';
export const DEMO_GROUPS:Group[]=[
  {id:'g26-d',name:'26 Д'},{id:'g26-ib',name:'26 ИБ'},{id:'g26-ai',name:'26 ИИ'},{id:'g26-is',name:'26 ИС'},
  {id:'g2611-d',name:'26.11 Д'},{id:'g25-d',name:'25 Д'},{id:'g25-ib',name:'25 ИБ'},{id:'g25-isp',name:'25 ИСп'},
  {id:'g24-isp',name:'24 ИСп'},{id:'g2511-isv',name:'25.11 ИСв'},{id:'g24-isv',name:'24 ИСв'},{id:'g24-ib',name:'24 ИБ'},
  {id:'g2511-d',name:'25.11 Д'},{id:'g24-d',name:'24 Д'},
];
export function collegeTimestamp(date:string,hour:number,minute=0):number {
  const [year,month,day]=date.split('-').map(Number);
  return Date.UTC(year,month-1,day,hour,minute)-12*60*60_000;
}
const SUBJECTS=['Английский язык','Математика','React','Основы Linux','Node.js','C#','Информатика','Физическая культура','Информационная безопасность','Тестирование','Алгоритмы и структуры данных','DevOps'];
const TEACHERS=['Елена Андреевна Смирнова','Алексей Викторович Кузнецов','Мария Сергеевна Волкова','Дмитрий Павлович Соколов','Ольга Игоревна Крылова','Артём Валерьевич Морозов'];
export function demoWeek(group:Group,week:string,groupIndex:number):{lessons:Lesson[];changes:Change[]} {
  const result:Lesson[]=[],changes:Change[]=[];const dayCounts=[3,2,0,3,2,2];const publishedAt=collegeTimestamp(addDays(week,-1),15);
  for(let day=0;day<6;day++)for(let slot=0;slot<dayCounts[day];slot++){
    const startsAt=collegeTimestamp(addDays(week,day),9+slot*2,groupIndex%2?30:0), id=`seed:${group.id}:${week}:${day}:${slot}`;
    const lesson:Lesson={id,groupId:group.id,startsAt,endsAt:startsAt+90*60000,subject:SUBJECTS[(day*3+slot+groupIndex)%SUBJECTS.length],teacher:TEACHERS[(day+slot+groupIndex)%TEACHERS.length],room:String(301+(groupIndex+slot)%8),lessonType:slot%2?'Практика':'Лекция',status:day===4&&slot===1?'cancelled':'scheduled',deliveryMode:day===3&&slot===0?'remote':'onsite',updatedAt:publishedAt};
    if(day===1&&slot===0){const before={...lesson,room:'303'};lesson.room='407';changes.push({id:`${id}:room`,lessonId:id,groupId:group.id,kind:'room_changed',before,after:{...lesson},subject:lesson.subject,publishedAt});}
    if(day===3&&slot===0){const before={...lesson,deliveryMode:'onsite' as const,room:'305'};lesson.room=null;changes.push({id:`${id}:remote`,lessonId:id,groupId:group.id,kind:'remote',before,after:{...lesson},subject:lesson.subject,publishedAt:publishedAt+60000});}
    if(lesson.status==='cancelled')changes.push({id:`${id}:cancelled`,lessonId:id,groupId:group.id,kind:'cancelled',before:{...lesson,status:'scheduled'},after:{...lesson},subject:lesson.subject,publishedAt:publishedAt+120000});
    result.push(lesson);
  }
  return {lessons:result,changes};
}
