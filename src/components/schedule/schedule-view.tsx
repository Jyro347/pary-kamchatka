'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,History,WifiOff,CalendarDays,UserRound} from 'lucide-react';
import type {Schedule,Lesson,Group,ScheduleOverview,Change,PublicationSummary} from '@/domain/types';
import {addDays,dateKey,dayIndex,weekStart,formatDate,clock} from '@/domain/dates';
import {readScheduleDestination,type ScheduleDestination} from '@/domain/schedule-navigation';
import {transitionUI} from '@/lib/ui/transition';
import {api,ApiError,errorMessage} from '@/lib/api/client';
import {useRealtime,type RealtimeEvent} from '@/lib/ws/realtime';
import {saveScheduleSnapshot,readScheduleSnapshot} from '@/lib/offline';
import {ScheduleDay} from './schedule-day';
import {SwipeDays} from './swipe-days';
import {DesktopSchedule} from './desktop-schedule';
import {WeekNotices,ScheduleRefresh} from './schedule-extras';
import {DayShareDialog,type SharedDay} from './day-share';
import {PublicationSummaryButton,PublicationSummaryDialog} from './publication-summary';
import './schedule-sharing.css';
import {PullToRefresh} from './pull-to-refresh';
import {LessonDetail} from '@/components/lessons/lesson-detail';
import {HistoryPanel} from '@/components/changes/history';
import { CAT_PUBLICATION_EVENT } from '@/domain/cat-schedule';
import {ErrorState} from '@/components/ui/states';
const weekdays=['ПН','ВТ','СР','ЧТ','ПТ','СБ'];
export function ScheduleView({group,groups,userId,onGroup,onGroupChange,onExpired,offlineOnly=false,catEnabled=false}:{group:Group;groups?:Group[];userId?:string;onGroup:()=>void;onGroupChange?:(id:string)=>Promise<void>;onExpired:()=>void;offlineOnly?:boolean;catEnabled?:boolean}){
 const [initialTarget]=useState(()=>typeof window==='undefined'?null:readScheduleDestination(window.location.search));
 const [date,setDate]=useState(()=>initialTarget?.date??dateKey()),[data,setData]=useState<Schedule|null>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[offline,setOffline]=useState(offlineOnly),[savedAt,setSavedAt]=useState<number|null>(null),[now,setNow]=useState(()=>Date.now());
 const [selected,setSelected]=useState<Lesson|null>(null),[history,setHistory]=useState(false),[drafts,setDrafts]=useState<Record<string,string>>({});
 const [overview,setOverview]=useState<ScheduleOverview|null>(null),[overviewStale,setOverviewStale]=useState(false);
 const [refreshing,setRefreshing]=useState(false),[refreshStatus,setRefreshStatus]=useState(''),[linkNotice,setLinkNotice]=useState(''),[highlighted,setHighlighted]=useState('');
 const week=weekStart(date),today=dateKey(now),request=useRef(0),contextRequest=useRef(0),weeks=useRef(new Map<string,Schedule>()),refreshLock=useRef(false);
 const pendingTarget=useRef<ScheduleDestination|null>(initialTarget);
 const seenKey = `pary:seen-publications:${userId ?? 'offline'}:${group.id}`;
 const [openSummary, setOpenSummary] = useState<PublicationSummary | null>(null);
 const [sharedDay, setSharedDay] = useState<SharedDay | null>(null);
 const summary = data?.weekStart === week ? data.publicationSummary : undefined;

 function showSummary() {
  if (!summary) return;
  transitionUI(() => { setHistory(false); setOpenSummary(summary); }, { kind: 'dialog' });
 }

 function goToChange(change: Change) {
  setOpenSummary(null);
  const time = change.after.startsAt ?? change.before?.startsAt;
  if (time === undefined) return;
  chooseDate(dateKey(time));
  if (data?.lessons.some(lesson => lesson.id === change.lessonId)) setHighlighted(change.lessonId);
 }

 function shareDay(day: string, schedule: Schedule) {
  setSharedDay({ date: day, group: schedule.group.name, lessons: schedule.lessons.filter(lesson => dateKey(lesson.startsAt) === day) });
 }

 const summaryButton = summary && !openSummary
  ? catEnabled && !offline
    ? <button type="button" className="secondary cat-publication-link" onClick={()=>window.dispatchEvent(new CustomEvent(CAT_PUBLICATION_EVENT,{detail:{groupId:group.id,changes:summary.changes}}))}>Спросить кота об изменениях</button>
    : <PublicationSummaryButton key={`${seenKey}:${summary.id}`} publicationId={summary.id} storageKey={seenKey} count={summary.changes.length} onOpen={showSummary}/>
  : null;
 const applyTarget=useCallback((next:Schedule)=>{
  const target=pendingTarget.current;if(!target)return;
  if(target.groupId&&target.groupId!==next.group.id){pendingTarget.current=null;setLinkNotice('Уведомление относится к другой группе. Выберите нужную группу в профиле.');return;}
  if(weekStart(target.date)!==next.weekStart)return;
  pendingTarget.current=null;
  if(!target.lessonId){setLinkNotice('Открыта неделя из уведомления. Здесь показана её актуальная версия.');return;}
  const lesson=next.lessons.find(lesson=>lesson.id===target.lessonId);
  if(!lesson){setLinkNotice('Эта пара уже перенесена или снята с публикации. Проверьте актуальное расписание выбранной недели.');return;}
  setHighlighted(lesson.id);setSelected(lesson);setDrafts(old=>Object.hasOwn(old,lesson.id)?old:{...old,[lesson.id]:lesson.note||''});
  setLinkNotice('Открыта пара из уведомления. Изменения можно посмотреть в её карточке.');
 },[]);
 const load=useCallback(()=>{
  const id=++request.current;
  return(offlineOnly||!navigator.onLine?Promise.reject(new ApiError('Офлайн')):api.schedule(week)).then(next=>{
   if(id!==request.current||next.group.id!==group.id)return false;
   setError('');const withdrawn=new Set(next.withdrawnWeeks||[]);
   for(const [key,cached]of weeks.current)if(withdrawn.has(key)||(!cached.manual&&cached.source&&withdrawn.has(cached.source.sourceWeekStart)))weeks.current.delete(key);
   weeks.current.set(week,next);setData(next);setOffline(false);const snap=saveScheduleSnapshot(next);setSavedAt(snap?.savedAt||Date.now());applyTarget(next);return true;
  }).catch(err=>{
   if(id!==request.current)return false;
   if(err instanceof ApiError&&err.status===401){onExpired();return false;}
   const snap=readScheduleSnapshot(week,group.id);
   if(snap){const next={...snap,unread:0,serverNow:Date.now()};setData(next);setSavedAt(snap.savedAt);applyTarget(next);}else setData(null);
   setOffline(offlineOnly||!navigator.onLine||(err instanceof ApiError&&err.status===0));if(navigator.onLine&&!offlineOnly)setError(errorMessage(err));return false;
  }).finally(()=>{if(id===request.current)setLoading(false);});
 },[week,group.id,onExpired,offlineOnly,applyTarget]);
 const loadOverview=useCallback(()=>{
  const id=++contextRequest.current;
  if(offlineOnly||!navigator.onLine){setOverviewStale(true);return Promise.resolve(false);}
  return api.scheduleOverview().then(next=>{if(id!==contextRequest.current||next.groupId!==group.id)return false;setOverview(next);setOverviewStale(false);return true;})
   .catch(err=>{if(id===contextRequest.current){setOverviewStale(true);if(err instanceof ApiError&&err.status===401)onExpired();}return false;});
 },[group.id,offlineOnly,onExpired]);
 const realtimeEventMessage = (event: RealtimeEvent): string => {
  const subject = typeof event.payload?.subject === 'string' ? `«${event.payload.subject}» — ` : '';
  switch (event.type) {
    case 'lesson.cancelled': return `${subject}занятие отменено`;
    case 'lesson.restored': return `${subject}занятие восстановлено`;
    case 'lesson.added': return `${subject}добавлена новая пара`;
    case 'lesson.moved': return `${subject}занятие перенесено`;
    case 'lesson.time_changed': return `${subject}изменено время занятия`;
    case 'lesson.room_changed': return `${subject}изменена аудитория`;
    case 'lesson.teacher_changed': return `${subject}изменён преподаватель`;
    case 'lesson.delivery_changed': return `${subject}изменён формат обучения`;
    case 'schedule.updated': return 'Расписание обновлено в реальном времени';
    default: return 'Получено обновление расписания';
  }
 };
 const handleRealtime = useCallback((event: RealtimeEvent) => {
  if (event.group_id && event.group_id !== group.id) return;
  if (event.type === 'connection.ready') {
   void load();
   void loadOverview();
   return;
  }
  if (event.type === 'schedule.broadcast_notice') return;
  if (event.type.startsWith('lesson.') && event.payload?.lesson) {
   const updatedLesson = event.payload.lesson as Lesson;
   const eventWeek = typeof event.payload.weekStart === 'string' ? event.payload.weekStart : null;
   setData(current => {
    if (!current || current.group.id !== group.id) return current;
    if (eventWeek && eventWeek !== current.weekStart) return current;
    const exists = current.lessons.some(item => item.id === updatedLesson.id);
    const nextLessons = exists
     ? current.lessons.map(item => (item.id === updatedLesson.id ? { ...item, ...updatedLesson } : item))
     : [...current.lessons, updatedLesson].sort((a, b) => a.startsAt - b.startsAt);
    const nextSchedule = {
     ...current,
     version: typeof event.version === 'number' ? event.version : current.version,
     unread: current.unread + 1,
     lessons: nextLessons,
    };
    weeks.current.set(current.weekStart, nextSchedule);
    saveScheduleSnapshot(nextSchedule);
    return nextSchedule;
   });
  }
  if (event.type.startsWith('lesson.') || event.type.startsWith('schedule.')) {
   setRefreshStatus(`${realtimeEventMessage(event)} · ${clock(Date.now())}`);
   void load();
   void loadOverview();
  }
 }, [group.id, load, loadOverview]);
 const realtimeStatus = useRealtime(Boolean(userId) && !offlineOnly, handleRealtime);
 useEffect(()=>{
  const counter=request,context=contextRequest;
  const focus=()=>{if(document.visibilityState==='visible'&&!refreshLock.current){void load();void loadOverview();}};
  focus();const clockTimer=setInterval(()=>setNow(Date.now()),15000);
  window.addEventListener('focus',focus);window.addEventListener('online',focus);window.addEventListener('offline',focus);document.addEventListener('visibilitychange',focus);
  return()=>{counter.current++;context.current++;clearInterval(clockTimer);window.removeEventListener('focus',focus);window.removeEventListener('online',focus);window.removeEventListener('offline',focus);document.removeEventListener('visibilitychange',focus);};
 },[load,loadOverview]);
 useEffect(()=>{
  if(!highlighted||selected)return;
  const frame=requestAnimationFrame(()=>{
   const element=Array.from(document.querySelectorAll<HTMLElement>('[data-lesson-id]')).find(element=>element.dataset.lessonId===highlighted&&element.getClientRects().length>0);
   element?.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
  });return()=>cancelAnimationFrame(frame);
 },[highlighted,selected]);
 const historyRead=useCallback(()=>{void load();},[load]);
 async function refresh(){
  if(refreshLock.current||offlineOnly)return false;
  refreshLock.current=true;setRefreshing(true);setRefreshStatus('');
  try{const result=await Promise.all([load(),loadOverview()]);const success=result.every(Boolean);setRefreshStatus(success?'Расписание актуально · '+clock(Date.now()):'Не удалось обновить всё. Проверьте подключение.');return success;}
  finally{refreshLock.current=false;setRefreshing(false);}
 }
 function animateDay(action:()=>void){transitionUI(action,{kind:'local'});}
 function prepareWeek(nextWeek:string){const saved=readScheduleSnapshot(nextWeek,group.id);setData(weeks.current.get(nextWeek)||(saved?{...saved,unread:0,serverNow:Date.now()}:null));setLoading(true);setError('');}
 function chooseDate(next:string){
  pendingTarget.current=null;setLinkNotice('');setHighlighted('');
  const url=new URL(window.location.href);for(const key of ['date','week','lesson','group'])url.searchParams.delete(key);
  window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
  if(next===date)return;animateDay(()=>{if(weekStart(next)!==week){request.current++;prepareWeek(weekStart(next));}setDate(next);});
 }
 function moveWeek(delta:number){const index=dayIndex(date);chooseDate(addDays(week,delta*7+(index===6?0:index)));}
 function openLesson(lesson:Lesson){transitionUI(()=>{setSelected(lesson);setDrafts(old=>Object.hasOwn(old,lesson.id)?old:{...old,[lesson.id]:lesson.note||''});},{kind:'dialog'});}
 function scheduleForDate(nextDate:string){const targetWeek=weekStart(nextDate),current=targetWeek===week,cached=weeks.current.get(targetWeek),snapshot=current||cached?null:readScheduleSnapshot(targetWeek,group.id),nextData=current?data:cached||(snapshot?{...snapshot,unread:0,serverNow:now}:null);return{data:nextData,loading:current?loading:!nextData};}
 function renderDay(nextDate:string){const snapshot=scheduleForDate(nextDate);return <ScheduleDay date={nextDate} data={snapshot.data} loading={snapshot.loading} today={today} offline={offline} now={now} onLesson={openLesson} onNext={chooseDate} highlighted={highlighted} nextLessonId={nextLessonId} onShare={shareDay}/>;}
 const showHistory=()=>transitionUI(()=>setHistory(true),{kind:'dialog'});
 const notices=<WeekNotices date={date} now={now} overview={overview} offline={offline||overviewStale} onDate={chooseDate}/>;
 const nextLessonId=(overview?.lessons??data?.lessons??[]).filter(lesson=>lesson.status==='scheduled'&&lesson.startsAt>now).sort((a,b)=>a.startsAt-b.startsAt)[0]?.id;
 const refreshButton=<ScheduleRefresh busy={refreshing} disabled={offlineOnly} onRefresh={()=>void refresh()}/>;
 const refreshFeedback=refreshStatus&&<p className="schedule-refresh-status" role="status">{refreshStatus}</p>;
 return <section className="schedule-view" data-realtime={realtimeStatus}><div className="mobile-only"><PullToRefresh disabled={offlineOnly} busy={refreshing} onRefresh={refresh}>
  <header className="screen-header schedule-header"><div className="schedule-identity"><span className="brand-mark">п</span><button className="group-button" onClick={onGroup} disabled={offline}><h1>{data?.group.name||group.name}</h1><small>IT-колледж · UTC+12</small></button></div><div className="header-actions">{refreshButton}<button className="icon-button history-button" aria-label="История изменений" disabled={offline} onClick={showHistory}><History size={21}/>{Boolean(data?.unread)&&<i className="unread-dot"/>}</button><button className="icon-button" aria-label="Открыть профиль" disabled={offline} onClick={onGroup}><UserRound size={20}/></button></div></header>
  <div className="week-toolbar"><div className="week-controls"><button className="icon-button" aria-label="Предыдущая неделя" onClick={()=>moveWeek(-1)}><ChevronLeft size={17}/></button><button className="icon-button" aria-label="Следующая неделя" onClick={()=>moveWeek(1)}><ChevronRight size={17}/></button></div><div className="week-caption"><span>{formatDate(week)} — {formatDate(addDays(week,5))}</span></div><button className="today-button" onClick={()=>chooseDate(today)}>Сегодня</button></div>
  <div className="week-switch"><div className="days-strip">{weekdays.map((name,i)=>{const d=addDays(week,i),count=data?.lessons.filter(l=>dateKey(l.startsAt)===d&&l.status!=='cancelled').length||0;return <button key={name} className={`day-button ${d===date?'day-selected':''} ${d===today?'day-today':''}`} aria-pressed={d===date} aria-label={formatDate(d,{weekday:'long',day:'numeric',month:'long'})} onClick={()=>chooseDate(d)}><span>{name}</span><b>{Number(d.slice(-2))}</b><span className="day-dots" aria-hidden="true">{Array.from({length:Math.min(count,5)},(_,n)=><i key={n}/>)}</span><i className="today-dot"/></button>;})}</div></div>
  {summaryButton}
  <div className="week-summary" aria-busy={loading}><span className="week-summary-count">{data?.published?data.lessons.filter(l=>l.status!=='cancelled').length:loading?'…':'—'}<small>ПАР</small></span><div><b>{data?.published||loading?'На выбранной неделе':offline?'Нет локальных данных':'Расписание готовится'}</b><small>{loading?'Обновляем расписание…':data?.published?`Опубликованное расписание · версия ${data.version}`:offline?'Откройте эту неделю с сетью':'Эта неделя ещё не опубликована'}</small></div><CalendarDays size={18}/></div>
  {notices}
  {data?.source&&<div className="schedule-source" title={data.source.fileName||undefined}><span className="badge badge-changed">{data.source.weekType==='upper'?'ВЕРХНЯЯ НЕДЕЛЯ':data.source.weekType==='lower'?'НИЖНЯЯ НЕДЕЛЯ':'РАСПИСАНИЕ'}</span>{data.source.mode==='carryover'&&<p><b>По последнему расписанию</b><small>Новый PDF на эту неделю ещё не загружен. Источник — неделя с {formatDate(data.source.sourceWeekStart)}.</small></p>}</div>}
  {offline&&<div className="offline-banner" role="status"><WifiOff size={16}/><span>Офлайн · только просмотр{savedAt&&<small>Обновлено {formatDate(dateKey(savedAt))}, {clock(savedAt)}</small>}</span></div>}{error&&<ErrorState message={error} onRetry={()=>void load()}/>}
  {linkNotice&&<p className="notification-context" role="status">{linkNotice}</p>}{refreshFeedback}
  <p className="swipe-days-hint">Листайте дни влево и вправо</p><SwipeDays date={date} renderDay={renderDay} onNavigate={chooseDate}/>
 </PullToRefresh></div>
 <DesktopSchedule group={group} groups={groups} data={data} date={date} now={now} loading={loading} offline={offline} error={error} savedAt={savedAt} scheduleForDate={scheduleForDate} onDate={chooseDate} onMoveWeek={moveWeek} onLesson={openLesson} onGroup={onGroup} onGroupChange={onGroupChange} onHistory={showHistory} onRetry={()=>void load()} notices={<>{notices}{linkNotice&&<p className="notification-context" role="status">{linkNotice}</p>}{refreshFeedback}</>} refreshControl={refreshButton} summaryControl={summaryButton} onShare={shareDay} nextLessonId={nextLessonId} highlighted={highlighted}/>
 {selected&&<LessonDetail key={selected.id} lesson={data?.lessons.find(l=>l.id===selected.id)||selected} now={now} offline={offline} draft={drafts[selected.id]??selected.note??''} onDraft={value=>setDrafts({...drafts,[selected.id]:value})} onClose={()=>transitionUI(()=>setSelected(null),{kind:'dialog'})} onSaved={async()=>{await load();}}/>}
 {history&&<HistoryPanel onClose={()=>transitionUI(()=>setHistory(false),{kind:'dialog'})} onRead={historyRead} onSummary={summary ? showSummary : undefined}/>}
 {openSummary && <PublicationSummaryDialog summary={openSummary} group={group.name} onClose={() => setOpenSummary(null)} onChange={goToChange}/>}
 {sharedDay && <DayShareDialog day={sharedDay} onClose={() => setSharedDay(null)}/>}
 </section>;
}
