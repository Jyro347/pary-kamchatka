'use client';
import { useEffect, useState } from 'react';
import { Check, X, Ban, MapPin, UserRound, Clock3, NotebookPen } from 'lucide-react';
import type { AttendanceMark, Lesson } from '@/domain/types';
import { clock, dateKey, formatDate } from '@/domain/dates';
import { api, errorMessage } from '@/lib/api/client';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/states';
import { changeDescription } from '@/components/changes/history';
import './attendance-buttons.css';
export function LessonDetail({lesson:initialLesson,now,offline,draft,onDraft,onClose,onSaved}:{lesson:Lesson;now:number;offline:boolean;draft:string;onDraft:(value:string)=>void;onClose:()=>void;onSaved:()=>Promise<void>}){
 const [fetchedLesson,setFetchedLesson]=useState<Lesson|null>(null);
 const lesson=fetchedLesson&&fetchedLesson.updatedAt>=initialLesson.updatedAt?fetchedLesson:initialLesson;
 useEffect(()=>{
  if(offline)return;
  const controller=new AbortController();
  api.lessonDetail(initialLesson.id,controller.signal).then(next=>setFetchedLesson(next)).catch(()=>{});
  return()=>controller.abort();
 },[initialLesson.id,initialLesson.updatedAt,offline]);
 const [pendingMark,setPendingMark]=useState<AttendanceMark|null|undefined>(undefined);
 const [savingNote,setSavingNote]=useState(false),[markError,setMarkError]=useState(''),[noteError,setNoteError]=useState(''),[saved,setSaved]=useState(false);
 const marking=pendingMark!==undefined;
 const mark=marking?pendingMark:lesson.attendance||null;
 const reason=offline?'Офлайн: для сохранения нужна сеть.':lesson.status==='cancelled'?'Отменённая пара не учитывается в посещаемости.':now<lesson.startsAt?'«Был» и «Не был» доступны с начала пары. Отмену можно отметить заранее.':null;
 async function attendance(value:AttendanceMark|null){
   if(marking)return;
   setPendingMark(value);setMarkError('');
   try{await api.attendance(lesson.id,value);await onSaved();}
   catch(err){setMarkError(errorMessage(err));}
   finally{setPendingMark(undefined);}
 }
 async function save(){
   if(savingNote)return;
   setSavingNote(true);setNoteError('');setSaved(false);
   try{await api.note(lesson.id,draft);await onSaved();setSaved(true);}
   catch(err){setNoteError(errorMessage(err));}
   finally{setSavingNote(false);}
 }
 return <Dialog title="О занятии" onClose={onClose} fullScreen>
   <div className="lesson-detail">
     <span className="eyebrow">{formatDate(dateKey(lesson.startsAt),{weekday:'long',day:'numeric',month:'long'})}</span>
     <h2>{lesson.subject}</h2>
     <div className="detail-meta"><span><Clock3 size={17}/>{clock(lesson.startsAt)} — {clock(lesson.endsAt)} · UTC+12</span><span><UserRound size={17}/>{lesson.teacher}</span>{lesson.room&&<span><MapPin size={17}/>Аудитория {lesson.room}</span>}</div>
     <div className="lesson-labels">{lesson.status==='cancelled'?<span className="badge badge-cancelled">ОТМЕНЕНО</span>:lesson.deliveryMode==='remote'?<span className="badge badge-remote">ДИСТАНТ</span>:<span className="badge">ОЧНО</span>}{lesson.lessonType&&<span className="lesson-type">{lesson.lessonType}</span>}</div>
     {lesson.changes?.length?<div className="detail-changes">{lesson.changes.map(c=><p key={c.id}>{changeDescription(c)}</p>)}</div>:null}
     <section className="detail-section">
       <h3>Посещаемость <small>Личная отметка</small></h3>
       <div className="attendance-buttons" aria-busy={marking}>
         <button aria-pressed={mark==='present'} data-unavailable={Boolean(reason)} disabled={marking||Boolean(reason)} className={`secondary attendance-choice ${mark==='present'?'selected-present':''}`} onClick={()=>attendance('present')}><Check size={19}/><span>Был</span></button>
         <button aria-pressed={mark==='absent'} data-unavailable={Boolean(reason)} disabled={marking||Boolean(reason)} className={`secondary attendance-choice ${mark==='absent'?'selected-absent':''}`} onClick={()=>attendance('absent')}><X size={19}/><span>Не был</span></button>
         <button aria-pressed={mark==='cancelled'} data-unavailable={offline||lesson.status==='cancelled'} disabled={marking||offline||lesson.status==='cancelled'} className={`secondary attendance-choice attendance-cancelled ${mark==='cancelled'?'selected-cancelled':''}`} onClick={()=>attendance('cancelled')}><Ban size={19}/><span>Отменили</span></button>
       </div>
       {reason&&<p className="helper">{reason}</p>}
       <p className="helper">«Отменили» — личная отметка. Такая пара не считается пропуском.</p>
       <div className="attendance-clear" data-visible={Boolean(mark)}>
         <button className="text-button" aria-hidden={!mark} tabIndex={mark?0:-1} disabled={!mark||marking||offline} onClick={()=>attendance(null)}>Снять отметку</button>
       </div>
       {markError&&<ErrorState message={markError}/>}
     </section>
     <section className="detail-section">
       <label className="note-label" htmlFor="lesson-note"><NotebookPen size={18}/> Моя заметка <small>{draft.length}/2000</small></label>
       <textarea id="lesson-note" value={draft} maxLength={2000} placeholder="Что важно запомнить об этой паре?" rows={4} onChange={e=>{onDraft(e.target.value);setSaved(false);}}/>
       <p className="helper">Видна только вам. Черновик сохранится, пока приложение открыто.</p>
       {noteError&&<ErrorState message={noteError}/>}
       <button disabled={savingNote||offline} className="primary" onClick={save}>{savingNote?'Сохраняем…':saved?'Заметка сохранена':'Сохранить заметку'} {saved&&<Check size={18}/>}</button>
       {offline&&<p className="helper">Для сохранения заметки подключитесь к сети.</p>}
     </section>
   </div>
 </Dialog>;
}
