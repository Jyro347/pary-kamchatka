import { createHmac, randomUUID } from 'node:crypto';
import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { SESSION_COOKIE, SESSION_AGE_SECONDS, requireUser, assertAdmin, getUserByToken, tokenHash } from '@/server/auth/session';
import { assertOrigin, enforceRateLimit, enforceAccountRateLimit, assertRegistrationHoneypot, requestIp } from '@/server/auth/security';
import { ApiError } from '@/server/errors';
import { attendanceSchema, confirmSchema, deleteWeekSchema, draftSchema, noteSchema, parse, pdfImportOptionsSchema, readsSchema, validateWeek } from '@/server/validation';
import { getAttendance,getBootstrap,getChanges,getSchedule,login,logout,readChanges,register,saveAttendance,saveNote,updateProfile } from '@/server/services/student';
import { changeCredentials,issueRecoveryCode } from '@/server/services/account';
import { AccountManagementService } from '@/server/services/account-management';
import { AdminBackupService } from '@/server/services/admin-backups';
import { teacherDirectoryService } from '@/server/services/teacher-directory';
import { ScheduleOverviewService } from '@/server/services/schedule-overview';
import { feedCat, readCatMonth, readCatProgress } from '@/server/services/cat-progress';
import { notificationStatus, savePushSubscription, removePushSubscription, testPushNotification, planReminderJobs, notifyGroupChanges, notifyScheduleWithdrawal, revokeSessionSubscriptions } from '@/server/services/notifications';
import { listWeeks } from '@/server/services/admin';
import { getAdminSchedule, listAdminUsers, saveAdminSchedule } from '@/server/services/admin-schedule';
import { deleteWeek } from '@/server/services/schedule-withdrawal';
import { createImportDraft,getImportDraft,confirmImportDraft,cancelImportDraft,publishImportDraft } from '@/server/services/import';
import { dateKey, monthKey, weekStart } from '@/domain/dates';
import { MAX_PDF_BYTES, type PdfImportOptions } from '@/domain/college-schedule';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{path:string[]}>};
const NO_STORE={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie'};
function json(data:unknown,status=200):NextResponse {return NextResponse.json(data,{status,headers:NO_STORE});}
// A committed edit must still succeed when a push provider is temporarily unavailable.
function background(work:()=>Promise<unknown>):void {
  if(process.env.NODE_ENV==='test')return;
  after(async()=>{try{await work();}catch{console.warn('push_background_failed');}});
}
function scheduleUpdates(groupIds:string[],week:string,since:number):void {
  const groups=[...new Set(groupIds)];
  const fastapiUrl=process.env.FASTAPI_INTERNAL_URL||process.env.NEXT_PUBLIC_API_URL||'http://127.0.0.1:8000';
  const secret=process.env.INTERNAL_EVENT_SECRET;
  background(async()=>{
    if(secret){
      await fetch(`${fastapiUrl.replace(/\/+$/,'')}/api/v1/internal/events`,{
        method:'POST',
        headers:{'Content-Type':'application/json','X-Internal-Secret':secret},
        body:JSON.stringify({event_type:'schedule.updated',group_ids:groups,week_start:week,payload:{weekStart:week,since}}),
      }).catch(()=>undefined);
    }
    for(let offset=0;offset<groups.length;offset+=3){
      const results=await Promise.allSettled(groups.slice(offset,offset+3).flatMap(groupId=>[
        notifyGroupChanges(groupId,week,since),planReminderJobs(groupId),
      ]));
      if(results.some(result=>result.status==='rejected'))console.warn('push_background_failed');
    }
  });
}
function signRealtimeToken(userId:string,sessionToken:string,purpose:'api'|'ws'):{token:string;expiresAt:number} {
  const secret=process.env.REALTIME_TOKEN_SECRET||process.env.INTERNAL_EVENT_SECRET||'';
  const insecure=new Set(['','change-me-in-production','pary-local-internal-secret','replace-with-unique-32-char-random-secret']);
  if(process.env.NODE_ENV==='production'&&(insecure.has(secret)||secret.length<24)){
    throw new ApiError('Не настроен безопасный секрет REALTIME_TOKEN_SECRET.',503,'CONFIG_ERROR');
  }
  const effectiveSecret=secret||'pary-local-internal-secret';
  const ttl=purpose==='ws'?60_000:300_000;
  const expiresAt=Date.now()+ttl;
  const payload=Buffer.from(JSON.stringify({sub:userId,sid:tokenHash(sessionToken),purpose,exp:expiresAt,jti:randomUUID()})).toString('base64url');
  const sig=createHmac('sha256',effectiveSecret).update(payload).digest('base64url');
  return {token:`${payload}.${sig}`,expiresAt};
}
async function sensitiveAction(request:Request,userId:string):Promise<void> {
  await enforceRateLimit('account',requestIp(request));
  await enforceAccountRateLimit('account',userId);
}
function sessionCookie(response:NextResponse,token:string,maxAge=SESSION_AGE_SECONDS):NextResponse {
  response.cookies.set(SESSION_COOKIE,token,{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',path:'/',maxAge});
  return response;
}
function submittedLogin(payload:unknown):string {return typeof payload==='object'&&payload!==null&&'login' in payload&&typeof payload.login==='string'?payload.login.trim().toUpperCase().slice(0,80):'';}
function cookieToken(request:Request):string|undefined {const raw=request.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(SESSION_COOKIE+'='));return raw?raw.slice(SESSION_COOKIE.length+1):undefined;}
async function body(request:Request,maximum=16384):Promise<unknown> {if(Number(request.headers.get('content-length')||0)>maximum)throw new ApiError('Запрос слишком большой.',413);const raw=await request.text();if(Buffer.byteLength(raw)>maximum)throw new ApiError('Запрос слишком большой.',413);try{return JSON.parse(raw);}catch{throw new ApiError('Отправьте корректные данные формы.');}}
async function pdfUpload(request:Request):Promise<{weekStart:string;fileName:string;bytes:Uint8Array;options:PdfImportOptions}> {
  const contentType=request.headers.get('content-type')||'';
  if(!/^multipart\/form-data\s*;/i.test(contentType)||!/(?:^|;)\s*boundary=(?:"[^"]+"|[^;\s]+)/i.test(contentType))throw new ApiError('Отправьте PDF через форму загрузки.',415,'IMPORT_CONTENT_TYPE');
  const maximum=MAX_PDF_BYTES+16*1024;
  const declared=request.headers.get('content-length');
  if(declared&&(!/^\d+$/.test(declared)||Number(declared)>maximum))throw new ApiError('PDF должен быть не больше 4 МБ.',413,'IMPORT_SIZE');
  if(!request.body)throw new ApiError('Выберите PDF для загрузки.',400,'INVALID_IMPORT');
  const deadline=Date.now()+15_000;
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];
  let length=0;
  async function bounded<T>(work:Promise<T>):Promise<T> {
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new ApiError('Загрузка прервалась. Повторите отправку PDF.',408,'IMPORT_TIMEOUT')),Math.max(0,deadline-Date.now()));})]);}
    finally{clearTimeout(timer);}
  }
  try {
    while(true){
      const part=await bounded(reader.read());
      if(part.done)break;
      length+=part.value.byteLength;
      if(length>maximum)throw new ApiError('PDF должен быть не больше 4 МБ.',413,'IMPORT_SIZE');
      chunks.push(part.value);
    }
  } catch(error) {void reader.cancel().catch(()=>undefined);throw error;}
  finally{reader.releaseLock();}
  if(!length)throw new ApiError('Выберите непустой PDF.',400,'INVALID_IMPORT');
  const payload=new Uint8Array(length);
  let offset=0;
  for(const chunk of chunks){payload.set(chunk,offset);offset+=chunk.byteLength;}
  let form:FormData;
  try{form=await bounded(new Request(request.url,{method:'POST',headers:{'content-type':contentType},body:payload}).formData());}
  catch(error){if(error instanceof ApiError)throw error;throw new ApiError('Не удалось прочитать форму загрузки PDF.',400,'INVALID_MULTIPART');}
  const expected=new Set(['file','weekStart','options']);
  for(const [key] of form){if(!expected.has(key)||form.getAll(key).length!==1)throw new ApiError('Форма должна содержать один PDF и параметры расписания.',400,'INVALID_MULTIPART');}
  if([...expected].some(key=>!form.has(key)))throw new ApiError('Укажите PDF, неделю и время пар.',400,'INVALID_MULTIPART');
  const file=form.get('file'),selectedWeek=form.get('weekStart'),rawOptions=form.get('options');
  if(!file||typeof file==='string'||typeof selectedWeek!=='string'||typeof rawOptions!=='string')throw new ApiError('Проверьте поля формы загрузки.',400,'INVALID_MULTIPART');
  if(file.type!=='application/pdf')throw new ApiError('Выберите файл PDF.',400,'INVALID_PDF');
  if(!file.size||file.size>MAX_PDF_BYTES)throw new ApiError('Выберите непустой PDF размером до 4 МБ.',413,'IMPORT_SIZE');
  if(selectedWeek.length>10||rawOptions.length>8192)throw new ApiError('Параметры расписания слишком большие.',400,'INVALID_IMPORT');
  const metadata=parse(draftSchema,{weekStart:selectedWeek,fileName:file.name});
  validateWeek(metadata.weekStart);
  let options:PdfImportOptions;
  try{options=parse(pdfImportOptionsSchema,JSON.parse(rawOptions));}
  catch(error){if(error instanceof ApiError)throw error;throw new ApiError('Проверьте тип недели и время пар.',400,'INVALID_IMPORT');}
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-')throw new ApiError('Файл не является PDF.',400,'INVALID_PDF');
  return {weekStart:metadata.weekStart,fileName:metadata.fileName,bytes,options};
}
async function handle(request:Request,context:Context):Promise<NextResponse> {
  try {
    const {path}=await context.params, key=path.join('/'),method=request.method, token=cookieToken(request), url=new URL(request.url);
    if(method!=='GET')assertOrigin(request);
    if(method==='GET'&&key==='bootstrap')return json(await getBootstrap(token));
    if(method==='GET'&&key==='teachers')return NextResponse.json(await teacherDirectoryService.catalog(),{headers:{'Cache-Control':'public, max-age=0, must-revalidate'}});
    if(method==='POST'&&(key==='auth/register'||key==='auth/login')) {
      await enforceRateLimit(key==='auth/register'?'register':'login',requestIp(request));
      const payload=await body(request);
      if(key==='auth/register') {
        assertRegistrationHoneypot(payload);
        const result=await register(payload);
        return sessionCookie(json({user:result.user,preferences:result.preferences,recoveryCode:result.recoveryCode},201),result.token);
      }
      await enforceAccountRateLimit('login',submittedLogin(payload));
      const result=await login(payload);
      return sessionCookie(json({user:result.user,preferences:result.preferences}),result.token);
    }
    if(method==='POST'&&key==='auth/recover') {
      await enforceRateLimit('recovery',requestIp(request));
      const payload=await body(request);
      await enforceAccountRateLimit('recovery',submittedLogin(payload));
      return sessionCookie(json(await new AccountManagementService().recoverPassword(payload)),'',0);
    }
    if(method==='POST'&&key==='auth/logout') {
      const current=await getUserByToken(token);
      if(current)await revokeSessionSubscriptions(current.id,token);
      await logout(token);return sessionCookie(json({ok:true}),'',0);
    }
    const user=await requireUser(token);
    if(method==='GET'&&key==='auth/realtime-token') {
      if(user.loginChangeRequired)throw new ApiError('Измените логин, чтобы продолжить.',403,'LOGIN_CHANGE_REQUIRED');
      const purpose=url.searchParams.get('purpose')==='ws'?'ws':'api';
      if(!token)throw new ApiError('Сессия закончилась.',401,'UNAUTHORIZED');
      return json(signRealtimeToken(user.id,token,purpose));
    }
    if(method==='PATCH'&&key==='account/credentials') {
      await sensitiveAction(request,user.id);
      const result=await changeCredentials(user,await body(request),token);
      return sessionCookie(json({user:result.user,preferences:result.preferences}),result.token);
    }
    if(user.loginChangeRequired)throw new ApiError('Измените логин, чтобы продолжить.',403,'LOGIN_CHANGE_REQUIRED');
    if(method==='DELETE'&&key==='account') {
      await sensitiveAction(request,user.id);
      const result=await new AccountManagementService().deleteSelf(user.id,await body(request),token);
      return sessionCookie(json(result),'',0);
    }
    if(method==='GET'&&key==='notifications')return json(await notificationStatus(user.id));
    if(key==='notifications/subscriptions'&&(method==='POST'||method==='DELETE')) {
      await sensitiveAction(request,`push:${user.id}`);
      const payload=await body(request);
      const result=method==='POST'?await savePushSubscription(user.id,payload,token):await removePushSubscription(user.id,payload);
      if(method==='POST')background(()=>planReminderJobs(user.groupId));
      return json(result);
    }
    if(method==='POST'&&key==='notifications/test') {
      await sensitiveAction(request,`push-test:${user.id}`);
      return json(await testPushNotification(user.id,await body(request)));
    }
    if(method==='POST'&&key==='account/recovery-code') {
      await sensitiveAction(request,user.id);
      return json(await issueRecoveryCode(user,await body(request),token));
    }
    if(path[0]==='admin') {
      assertAdmin(user);
      if(method==='GET'&&key==='admin/users/report')return json(await new AccountManagementService().report(user.id));
      if(method==='POST'&&path[1]==='users'&&path.length===4&&path[3]==='recovery') {
        await sensitiveAction(request,user.id);
        return json(await new AccountManagementService().issueRecovery(user.id,path[2],await body(request),token));
      }
      if(key==='admin/teachers') {
        if(method==='GET')return json(await teacherDirectoryService.list(user.id));
        if(method==='POST')return json(await teacherDirectoryService.create(user.id,await body(request)),201);
        if(method==='PATCH')return json(await teacherDirectoryService.update(user.id,await body(request)));
        if(method==='DELETE')return json(await teacherDirectoryService.remove(user.id,await body(request)));
      }
      if(key==='admin/backups') {
        if(method==='GET')return json(await new AdminBackupService().status(user.id));
        if(method==='POST') {
          await sensitiveAction(request,user.id);
          const backup=await new AdminBackupService().download(user.id,await body(request),token);
          return new NextResponse(new Uint8Array(backup.bytes),{headers:{...NO_STORE,'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="pary-${new Date().toISOString().replace(/[:.]/g,'-')}.parybackup"`,'X-Content-Type-Options':'nosniff'}});
        }
      }
      if(method==='GET'&&key==='admin/users')return json(await listAdminUsers());
      if(method==='GET'&&key==='admin/schedule')return json(await getAdminSchedule(url.searchParams.get('groupId')||'',url.searchParams.get('weekStart')||weekStart(dateKey())));
      if(method==='PATCH'&&key==='admin/schedule') {
        const since=Date.now(),result=await saveAdminSchedule(user.id,await body(request,128*1024));
        scheduleUpdates([result.group.id],result.weekStart,since);
        return json(result);
      }
      if(method==='GET'&&key==='admin/weeks')return json(await listWeeks(url.searchParams.get('week')||weekStart(dateKey())));
      if(method==='DELETE'&&path[1]==='weeks'&&path.length===3){
        validateWeek(path[2]);const data=parse(deleteWeekSchema,await body(request));
        const result=await deleteWeek(path[2],data.versions);
        background(()=>notifyScheduleWithdrawal(Object.keys(data.versions),path[2],JSON.stringify(Object.entries(data.versions).sort(([a],[b])=>a.localeCompare(b)))));
        return json(result);
      }
      if(method==='POST'&&key==='admin/drafts') {const data=await pdfUpload(request);return json(await createImportDraft(data.weekStart,data.fileName,data.bytes,data.options,user.id),201);}
      if(path[1]==='drafts'&&path[2]&&path[2].length<=120){
        if(method==='GET'&&path.length===3)return json(await getImportDraft(path[2]));
        if(method==='PATCH'&&path.length===3){const data=parse(confirmSchema,await body(request));return json(await confirmImportDraft(path[2],data.confirmedIds));}
        if(method==='DELETE'&&path.length===3)return json(await cancelImportDraft(path[2]));
        if(method==='POST'&&path.length===4&&path[3]==='publish') {
          const since=Date.now(),result=await publishImportDraft(path[2]);
          scheduleUpdates(result.items.map(item=>item.groupId),result.weekStart,since);
          return json(result);
        }
      }
    }
    if(method==='GET'&&key==='schedule/overview')return json(await new ScheduleOverviewService().get(user));
    if(method==='GET'&&key==='schedule') {
      const result=await getSchedule(user,url.searchParams.get('week')||weekStart(dateKey()));
      background(()=>planReminderJobs(user.groupId));return json(result);
    }
    if(method==='GET'&&key==='attendance')return json(await getAttendance(user,url.searchParams.get('month')||monthKey()));
    if(method==='GET'&&key==='cat')return json(await readCatProgress(user.id));
    if(method==='GET'&&key==='cat/month')return json(await readCatMonth(user.id, user.groupId));
    if(method==='POST'&&key==='cat/feed'){
      const { requestId } = parse(z.object({ requestId: z.uuid() }).strict(), await body(request, 1024));
      return json(await feedCat(user.id, requestId));
    }
    if(method==='PATCH'&&key==='profile') {
      const result=await updateProfile(user,await body(request));
      background(()=>planReminderJobs(result.user.groupId));return json(result);
    }
    if(method==='GET'&&key==='changes')return json(await getChanges(user));
    if(method==='POST'&&key==='changes/read'){const data=parse(readsSchema,await body(request));return json(await readChanges(user,data.ids));}
    if(method==='PATCH'&&path[0]==='lessons'&&path[1]&&path[1].length<=120&&path.length===3){
      if(path[2]==='note'){const data=parse(noteSchema,await body(request));return json(await saveNote(user,path[1],data.text));}
      if(path[2]==='attendance'){const data=parse(attendanceSchema,await body(request));return json(await saveAttendance(user,path[1],data.value));}
    }
    throw new ApiError('Этот запрос не поддерживается.',404,'NOT_FOUND');
  } catch(error) {
    if(error instanceof ApiError)return json({error:error.message,code:error.code},error.status);
    if(error instanceof Error&&error.message.startsWith('Не удалось разобрать PDF:'))return json({error:error.message,code:'INVALID_PDF'},400);
    // Never expose SQL, credentials, submitted passwords or session tokens in API responses/logs.
    const configurationError=error instanceof Error&&error.message.startsWith('Production требует');
    return json({error:configurationError?error.message:'Сервер временно недоступен. Проверьте подключение базы и повторите запрос.',code:configurationError?'DATABASE_CONFIG':'SERVER_ERROR'},503);
  }
}
export const GET=handle;
export const POST=handle;
export const PATCH=handle;
export const DELETE=handle;
