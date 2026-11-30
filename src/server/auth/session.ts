import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { getDb } from '../db';
import { sessions, users } from '../db/schema';
import { ApiError } from '../errors';
import type { Profile } from '../../domain/types';
export const SESSION_COOKIE = 'pary_session';
export const SESSION_AGE_SECONDS = 30*24*60*60;
export function tokenHash(token:string):string {return createHash('sha256').update(token).digest('hex');}
export function profileFromUser(user:typeof users.$inferSelect):Profile {return {id:user.id,login:user.login,role:user.role,groupId:user.groupId,createdAt:user.createdAt,loginChangeRequired:user.loginChangeRequired};}
export function newSession(userId:string,now=Date.now()) {const token=randomBytes(32).toString('base64url');return {token,record:{id:randomUUID(),userId,tokenHash:tokenHash(token),expiresAt:now+SESSION_AGE_SECONDS*1000,createdAt:now}};}
export async function createSession(userId:string,now=Date.now()):Promise<string> {const session=newSession(userId,now);await getDb().insert(sessions).values(session.record);return session.token;}
export async function getUserByToken(token:string|undefined,now=Date.now()):Promise<Profile|null> {if(!token||!/^[-_A-Za-z0-9]{43}$/.test(token))return null;const [row]=await getDb().select({user:users}).from(sessions).innerJoin(users,eq(sessions.userId,users.id)).where(and(eq(sessions.tokenHash,tokenHash(token)),gt(sessions.expiresAt,now))).limit(1);return row?profileFromUser(row.user):null;}
export async function requireUser(token:string|undefined,now=Date.now()):Promise<Profile> {const user=await getUserByToken(token,now);if(!user)throw new ApiError('Сессия закончилась. Войдите в профиль.',401,'UNAUTHORIZED');return user;}
export function assertAdmin(user:Profile):void {if(user.role!=='admin')throw new ApiError('Этот раздел доступен только администратору.',403,'FORBIDDEN');}
export async function revokeSession(token:string|undefined):Promise<void> {if(token)await getDb().delete(sessions).where(eq(sessions.tokenHash,tokenHash(token)));}
