import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getDb,closeDb } from '../src/server/db';
import { users,groups,notificationPreferences } from '../src/server/db/schema';
import { hashPassword } from '../src/server/auth/password';
import { parse,passwordSchema } from '../src/server/validation';
async function main(){const login=(process.env.ADMIN_LOGIN||'').trim().toUpperCase(),password=process.env.ADMIN_PASSWORD||'';if(!/^[A-Z0-9_-]{3,80}$/.test(login))throw new Error('Задайте ADMIN_LOGIN: 3–80 латинских букв, цифр, дефисов или _.');parse(passwordSchema,password);const db=getDb();const [existing]=await db.select().from(users).where(eq(users.login,login));if(existing)throw new Error('Этот логин уже существует. Команда не меняет существующие профили.');const [group]=await db.select().from(groups).limit(1);if(!group)throw new Error('Сначала запустите db:migrate и db:seed.');const now=Date.now(),id=randomUUID(),passwordHash=await hashPassword(password);await db.transaction(async tx=>{await tx.insert(users).values({id,login,passwordHash,role:'admin',groupId:group.id,createdAt:now,updatedAt:now,loginChangeRequired:false});await tx.insert(notificationPreferences).values({userId:id});});console.log(`Администратор ${login} создан. Пароль в лог не записывается.`);}
main().catch(error=>{console.error(error instanceof Error?error.message:'Ошибка создания администратора.');process.exitCode=1;}).finally(closeDb);
