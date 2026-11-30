import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getClient, getDb } from '../db';
import { accountRecovery, attendance, changeReads, changeArchives, groups, lessonArchives, lessonNotes, lessons, notificationPreferences, scheduleChanges, scheduleWeeks, sessions, users } from '../db/schema';
import { ApiError } from '../errors';
import { getUserByToken, newSession, profileFromUser, revokeSession } from '../auth/session';
import { hashPassword, verifyPassword } from '../auth/password';
import { createRecoveryCode } from '../auth/recovery';
import { attendanceSchema, noteSchema, parse, profileSchema, readsSchema, registerSchema, loginSchema, validateMonth, validateWeek } from '../validation';
import { attendanceStats } from '../../domain/attendance';
import type { AttendanceMark, AttendanceReport, Bootstrap, Change, Lesson, Preferences, Profile, Schedule } from '../../domain/types';
import { scheduleFallbackService } from './schedule-fallback';
import { withTeacherName, type TeacherNameResolver } from '@/domain/teachers';
import { readTeacherResolver } from './teacher-directory';
import type { StoredDraft } from './import';

export const DEFAULT_PREFERENCES:Preferences = {beforeLesson:false,lessonStart:false,scheduleChanges:false,cancellations:false};
async function freshProfile(user:Profile):Promise<Profile> {const [row]=await getDb().select().from(users).where(eq(users.id,user.id)).limit(1);if(!row)throw new ApiError('Профиль не найден. Войдите снова.',401,'UNAUTHORIZED');return profileFromUser(row);}
async function requireGroup(groupId:string) {const [group]=await getDb().select().from(groups).where(eq(groups.id,groupId)).limit(1);if(!group)throw new ApiError('Такой группы нет. Выберите группу из списка.');return group;}
export async function getPreferences(userId:string):Promise<Preferences> {const [row]=await getDb().select().from(notificationPreferences).where(eq(notificationPreferences.userId,userId)).limit(1);return row?{beforeLesson:row.beforeLesson,lessonStart:row.lessonStart,scheduleChanges:row.scheduleChanges,cancellations:row.cancellations}:{...DEFAULT_PREFERENCES};}
export async function register(input:unknown,now=Date.now()):Promise<{user:Profile;preferences:Preferences;token:string;recoveryCode:string}> {
  const data=parse(registerSchema,input);
  await requireGroup(data.groupId);
  const passwordHash=await hashPassword(data.password);
  const recovery=createRecoveryCode();
  const id=randomUUID();
  const session=newSession(id,now);
  const created=await getDb().transaction(async tx=>{
    const [row]=await tx.insert(users).values({
      id,login:data.login,passwordHash,role:'student',groupId:data.groupId,createdAt:now,updatedAt:now,loginChangeRequired:false,
    }).onConflictDoNothing({target:users.login}).returning();
    if(!row)throw new ApiError('Этот логин уже занят. Выберите другой.',409,'LOGIN_TAKEN');
    await tx.insert(notificationPreferences).values({userId:id,...DEFAULT_PREFERENCES});
    await tx.insert(accountRecovery).values({userId:id,codeHash:recovery.codeHash,createdAt:now});
    await tx.insert(sessions).values(session.record);
    return row;
  });
  return {user:profileFromUser(created),preferences:{...DEFAULT_PREFERENCES},token:session.token,recoveryCode:recovery.recoveryCode};
}
export async function login(input:unknown,now=Date.now()):Promise<{user:Profile;preferences:Preferences;token:string}> {
  const data=parse(loginSchema,input);
  const [row]=await getDb().select().from(users).where(eq(users.login,data.login.toUpperCase())).limit(1);
  // A missing account still performs the same scrypt work as a known account.
  const fallback=`scrypt$131072$8$1$${'0'.repeat(32)}$${'0'.repeat(128)}`;
  const valid=await verifyPassword(data.password,row?.passwordHash||fallback);
  if(!row||!valid)throw new ApiError('Неверный логин или пароль.',401,'INVALID_CREDENTIALS');
  const session=newSession(row.id,now);
  const authenticated=await getDb().transaction(async tx=>{
    const [current]=await tx.select().from(users).where(eq(users.id,row.id)).limit(1);
    if(!current||current.login!==row.login||current.passwordHash!==row.passwordHash)throw new ApiError('Неверный логин или пароль.',401,'INVALID_CREDENTIALS');
    await tx.insert(sessions).values(session.record);
    return current;
  });
  return {user:profileFromUser(authenticated),preferences:await getPreferences(row.id),token:session.token};
}
export async function logout(token:string|undefined):Promise<void> {await revokeSession(token);}
export async function getBootstrap(token?:string):Promise<Bootstrap> {const user=await getUserByToken(token);return {user,groups:await getDb().select().from(groups).orderBy(groups.id),preferences:user?await getPreferences(user.id):null};}
function changeFromRow(row:typeof scheduleChanges.$inferSelect,subject:string,resolve:TeacherNameResolver):Change {return {id:row.id,lessonId:row.lessonId,groupId:row.groupId,kind:row.kind,before:row.beforeJson?withTeacherName(JSON.parse(row.beforeJson),resolve):null,after:withTeacherName(JSON.parse(row.afterJson),resolve),publishedAt:row.publishedAt,subject};}
async function changesForGroup(groupId:string,resolve?:TeacherNameResolver):Promise<Change[]> {resolve??=await readTeacherResolver(getClient());const rows=await getDb().select({change:scheduleChanges,subject:lessons.subject}).from(scheduleChanges).innerJoin(lessons,eq(scheduleChanges.lessonId,lessons.id)).leftJoin(changeArchives,eq(changeArchives.changeId,scheduleChanges.id)).leftJoin(lessonArchives,eq(lessonArchives.lessonId,lessons.id)).where(and(eq(scheduleChanges.groupId,groupId),isNull(changeArchives.changeId),isNull(lessonArchives.lessonId))).orderBy(desc(scheduleChanges.publishedAt),desc(scheduleChanges.id));return rows.map(r=>changeFromRow(r.change,r.subject,resolve!));}
async function unreadCount(user:Profile):Promise<number> {const [result]=await getDb().select({count:sql<number>`count(*)`}).from(scheduleChanges).leftJoin(changeArchives,eq(changeArchives.changeId,scheduleChanges.id)).leftJoin(lessonArchives,eq(lessonArchives.lessonId,scheduleChanges.lessonId)).leftJoin(changeReads,and(eq(changeReads.changeId,scheduleChanges.id),eq(changeReads.userId,user.id),eq(changeReads.groupId,user.groupId))).where(and(eq(scheduleChanges.groupId,user.groupId),isNull(changeReads.changeId),isNull(changeArchives.changeId),isNull(lessonArchives.lessonId)));return Number(result?.count||0);}
async function personalLessons(user:Profile,where:ReturnType<typeof eq>):Promise<Lesson[]> {
  const rows=await getDb().select({lesson:lessons,attendance:attendance.value,note:lessonNotes.text}).from(lessons)
    .leftJoin(attendance,and(eq(attendance.lessonId,lessons.id),eq(attendance.userId,user.id)))
    .leftJoin(lessonNotes,and(eq(lessonNotes.lessonId,lessons.id),eq(lessonNotes.userId,user.id)))
    .where(and(eq(lessons.groupId,user.groupId),where,sql`NOT EXISTS (SELECT 1 FROM lesson_archives a WHERE a.lesson_id=${lessons.id})`)).orderBy(asc(lessons.startsAt));
  const resolve=await readTeacherResolver(getClient());
  const allChanges=await changesForGroup(user.groupId,resolve);
  return rows.map(({lesson,attendance:mark,note})=>({id:lesson.id,groupId:lesson.groupId,startsAt:lesson.startsAt,endsAt:lesson.endsAt,subject:lesson.subject,teacher:resolve(lesson.teacher),room:lesson.room,lessonType:lesson.lessonType,status:lesson.status,deliveryMode:lesson.deliveryMode,updatedAt:lesson.updatedAt,attendance:mark,note:note||'',changes:allChanges.filter(c=>c.lessonId===lesson.id)}));
}
async function getPublicationSummary(groupId: string, week: string) {
  const { rows } = await getClient().execute({
    sql: `SELECT d.id, d.data_json, d.updated_at FROM schedule_week_sources s
      JOIN import_drafts d ON d.id = s.draft_id
      WHERE s.group_id = ? AND s.week_start = ? AND s.mode = 'pdf' AND d.state = 'published'`,
    args: [groupId, week],
  });
  const row = rows[0];
  if (!row) return undefined;
  const draft = JSON.parse(String(row.data_json)) as StoredDraft;
  const items = draft.items?.filter(item => item.groupId === groupId && item.kind !== 'unchanged') ?? [];
  if (!items.length) return undefined;
  const resolve = await readTeacherResolver(getClient());
  return {
    id: String(row.id),
    changes: items.map(item => ({
      id: item.id, lessonId: item.lessonId, groupId, publishedAt: Number(row.updated_at),
      kind: item.kind === 'cancelled' && item.reviewReason?.startsWith('Эта пара отсутствует в PDF') ? 'removed' : item.kind,
      subject: item.after.subject,
      before: item.before ? withTeacherName(item.before, resolve) : null,
      after: withTeacherName(item.after, resolve),
    })),
  };
}

export async function getSchedule(user:Profile,week:string,now=Date.now()):Promise<Schedule> {
  validateWeek(week);user=await freshProfile(user);const group=await requireGroup(user.groupId);
  await scheduleFallbackService.ensure(user.groupId,week);
  const [row]=await getDb().select().from(scheduleWeeks).where(and(eq(scheduleWeeks.groupId,user.groupId),eq(scheduleWeeks.weekStart,week))).limit(1);
  const withdrawn=await getDb().all<{week_start:string}>(sql`SELECT week_start FROM schedule_week_withdrawals WHERE group_id=${user.groupId}`);
  const manual=(await getDb().all(sql`SELECT 1 FROM schedule_manual_weeks WHERE group_id=${user.groupId} AND week_start=${week}`)).length>0;
  const publicationSummary = row?.published ? await getPublicationSummary(user.groupId, week) : undefined;
  return {group,weekStart:week,published:row?.published||false,version:row?.version||0,lessons:row?.published?await scheduleFallbackService.numberLessons(user.groupId,week,await personalLessons(user,eq(lessons.weekStart,week))):[],source:await scheduleFallbackService.getSource(user.groupId,week),withdrawnWeeks:withdrawn.map(item=>item.week_start),manual,unread:await unreadCount(user),serverNow:now,publicationSummary};
}
async function editableLesson(user:Profile,lessonId:string) {const [lesson]=await getDb().select().from(lessons).where(and(eq(lessons.id,lessonId),eq(lessons.groupId,user.groupId))).limit(1);if(!lesson)throw new ApiError('Занятие вашей группы не найдено.',404,'LESSON_NOT_FOUND');return lesson;}
async function returnedLesson(user:Profile,lessonId:string):Promise<Lesson> {const [lesson]=await personalLessons(user,eq(lessons.id,lessonId));if(!lesson)throw new ApiError('Занятие не найдено.',404);return lesson;}
export async function saveNote(user:Profile,lessonId:string,text:string,now=Date.now()):Promise<Lesson> {
  const data=parse(noteSchema,{text});user=await freshProfile(user);await editableLesson(user,lessonId);
  await getDb().transaction(async tx=>{
    // Ownership is checked again inside the write transaction, including a simultaneous group change.
    const [owner]=await tx.select().from(users).where(eq(users.id,user.id));const [lesson]=await tx.select().from(lessons).where(eq(lessons.id,lessonId));const [archived]=await tx.select().from(lessonArchives).where(eq(lessonArchives.lessonId,lessonId));if(archived)throw new ApiError('Занятие снято с расписания. Обновите неделю.',409,'LESSON_ARCHIVED');
    if(!owner||!lesson||lesson.groupId!==owner.groupId)throw new ApiError('Можно редактировать только занятия текущей группы.',403,'FORBIDDEN');
    if(!data.text.trim())await tx.delete(lessonNotes).where(and(eq(lessonNotes.userId,user.id),eq(lessonNotes.lessonId,lessonId)));
    else await tx.insert(lessonNotes).values({userId:user.id,lessonId,text:data.text,updatedAt:now}).onConflictDoUpdate({target:[lessonNotes.userId,lessonNotes.lessonId],set:{text:data.text,updatedAt:now}});
  });
  return returnedLesson(user,lessonId);
}
export async function saveAttendance(user:Profile,lessonId:string,value:AttendanceMark|null,now=Date.now()):Promise<Lesson> {
  const data=parse(attendanceSchema,{value});user=await freshProfile(user);await editableLesson(user,lessonId);
  await getDb().transaction(async tx=>{
    const [owner]=await tx.select().from(users).where(eq(users.id,user.id));const [lesson]=await tx.select().from(lessons).where(eq(lessons.id,lessonId));const [archived]=await tx.select().from(lessonArchives).where(eq(lessonArchives.lessonId,lessonId));if(archived)throw new ApiError('Занятие снято с расписания. Обновите неделю.',409,'LESSON_ARCHIVED');
    if(!owner||!lesson||lesson.groupId!==owner.groupId)throw new ApiError('Можно отмечать только занятия текущей группы.',403,'FORBIDDEN');
    if(data.value!==null&&lesson.status==='cancelled')throw new ApiError('Отменённую пару нельзя отметить.',409,'ATTENDANCE_CANCELLED');
    if((data.value==='present'||data.value==='absent')&&lesson.startsAt>now)throw new ApiError('«Был» и «Не был» доступны с начала пары. Отмену можно отметить заранее.',409,'ATTENDANCE_FUTURE');
    if(data.value===null)await tx.delete(attendance).where(and(eq(attendance.userId,user.id),eq(attendance.lessonId,lessonId)));
    else await tx.insert(attendance).values({userId:user.id,lessonId,value:data.value,updatedAt:now}).onConflictDoUpdate({target:[attendance.userId,attendance.lessonId],set:{value:data.value,updatedAt:now}});
  });
  return returnedLesson(user,lessonId);
}
export async function getAttendance(user:Profile,month:string,now=Date.now()):Promise<AttendanceReport> {validateMonth(month);user=await freshProfile(user);return attendanceStats(await personalLessons(user,sql`1 = 1`),month,now);}
export async function updateProfile(user:Profile,input:unknown,now=Date.now()):Promise<{user:Profile;preferences:Preferences}> {
  const data=parse(profileSchema,input);user=await freshProfile(user);if(data.groupId)await requireGroup(data.groupId);
  await getDb().transaction(async tx=>{if(data.groupId)await tx.update(users).set({groupId:data.groupId,updatedAt:now}).where(eq(users.id,user.id));if(data.preferences)await tx.insert(notificationPreferences).values({userId:user.id,...data.preferences}).onConflictDoUpdate({target:notificationPreferences.userId,set:data.preferences});});
  return {user:await freshProfile(user),preferences:await getPreferences(user.id)};
}
export async function getChanges(user:Profile):Promise<{changes:Change[];unread:number}> {user=await freshProfile(user);return {changes:await changesForGroup(user.groupId),unread:await unreadCount(user)};}
export async function readChanges(user:Profile,ids:string[]):Promise<{unread:number}> {
  const data=parse(readsSchema,{ids});user=await freshProfile(user);const unique=[...new Set(data.ids)];
  if(unique.length){const rows=await getDb().select({id:scheduleChanges.id}).from(scheduleChanges).where(and(eq(scheduleChanges.groupId,user.groupId),inArray(scheduleChanges.id,unique)));if(rows.length!==unique.length)throw new ApiError('Можно прочитать только изменения выбранной группы.',403,'FORBIDDEN');await getDb().insert(changeReads).values(rows.map(r=>({userId:user.id,groupId:user.groupId,changeId:r.id,readAt:Date.now()}))).onConflictDoNothing();}
  return {unread:await unreadCount(user)};
}
