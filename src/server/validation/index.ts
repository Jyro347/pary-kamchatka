import { z } from 'zod';
import { ApiError } from '../errors';
import { dayIndex } from '../../domain/dates';

export const passwordSchema = z.string().min(8,'Пароль должен содержать минимум 8 символов.').max(128,'Пароль слишком длинный.');
export const loginSchema = z.object({login:z.string().trim().min(1,'Введите логин.').max(80),password:z.string().min(1,'Введите пароль.').max(128)}).strict();
const currentPasswordSchema = z.string().min(1,'Введите текущий пароль.').max(128,'Пароль слишком длинный.');
const accountLoginSchema = z.string().trim().toUpperCase().min(3,'Логин должен содержать минимум 3 символа.').max(80,'Логин слишком длинный.').regex(/^[A-Z0-9_-]+$/,'Используйте латинские буквы, цифры, дефис или подчёркивание.');
export const registerSchema = z.object({groupId:z.string().min(1).max(64),login:accountLoginSchema,password:passwordSchema,passwordConfirm:z.string(),website:z.string().max(200).optional()}).strict().refine(v=>v.password===v.passwordConfirm,{message:'Пароли не совпадают.',path:['passwordConfirm']});
export const credentialsSchema = z.object({currentPassword:currentPasswordSchema,login:accountLoginSchema.optional(),password:passwordSchema.optional(),passwordConfirm:z.string().max(128).optional()}).strict()
  .refine(v=>v.login!==undefined||v.password!==undefined,'Введите новый логин или пароль.')
  .refine(v=>v.password!==undefined?v.password===v.passwordConfirm:v.passwordConfirm===undefined,{message:'Пароли не совпадают.',path:['passwordConfirm']});
export const recoveryIssueSchema = z.object({currentPassword:currentPasswordSchema}).strict();
export const recoverPasswordSchema = z.object({login:z.string().trim().min(1,'Введите логин.').max(80).toUpperCase(),recoveryCode:z.string().trim().min(1,'Введите код восстановления.').max(120),password:passwordSchema,passwordConfirm:z.string().max(128)}).strict()
  .refine(v=>v.password===v.passwordConfirm,{message:'Пароли не совпадают.',path:['passwordConfirm']});
export const preferencesSchema = z.object({beforeLesson:z.boolean(),lessonStart:z.boolean(),scheduleChanges:z.boolean(),cancellations:z.boolean()}).strict();
export const profileSchema = z.object({groupId:z.string().min(1).max(64).optional(),preferences:preferencesSchema.optional()}).strict().refine(v=>v.groupId!==undefined||v.preferences!==undefined,'Нет изменений для сохранения.');
export const noteSchema = z.object({text:z.string().max(2000,'Заметка не может быть длиннее 2000 символов.')}).strict();
export const attendanceSchema = z.object({value:z.enum(['present','absent','cancelled']).nullable()}).strict();
export const readsSchema = z.object({ids:z.array(z.string().min(1).max(120)).max(300)}).strict();
export const draftSchema = z.object({weekStart:z.string(),fileName:z.string().min(1).max(250).refine(v=>/\.pdf$/i.test(v),'Выберите PDF-файл.')}).strict();
const bellSchema = z.object({slot:z.number().int().min(1).max(7),startMinute:z.number().int().min(0).max(1439),endMinute:z.number().int().min(1).max(1440)}).strict().refine(value=>value.endMinute>value.startMinute,'Окончание пары должно быть позже начала.');
const bellsSchema = z.array(bellSchema).min(1).max(7).superRefine((items,ctx)=>{const sorted=[...items].sort((a,b)=>a.slot-b.slot);if(new Set(items.map(item=>item.slot)).size!==items.length)ctx.addIssue({code:'custom',message:'Номера пар не должны повторяться.'});if(sorted.some((item,index)=>index>0&&item.startMinute<sorted[index-1].endMinute))ctx.addIssue({code:'custom',message:'Время пар не должно пересекаться.'});});
export const pdfImportOptionsSchema = z.object({weekType:z.enum(['upper','lower']),bellTimes:z.object({weekdays:bellsSchema,saturday:bellsSchema}).strict()}).strict();
export const confirmSchema = z.object({confirmedIds:z.array(z.string().min(1).max(120)).max(1000)}).strict();
export const deleteWeekSchema = z.object({versions:z.record(z.string().min(1).max(64),z.number().int().nonnegative()).refine(value=>Object.keys(value).length>0&&Object.keys(value).length<=64,'Обновите выбранную неделю перед удалением.')}).strict();
const scheduleText = (maximum:number) => z.string().trim().max(maximum,'Поле слишком длинное.').refine(value=>!/[\x00-\x1f\x7f]/.test(value),'Уберите переносы строк и управляющие символы.');
const lessonTimestamp = z.number().int().min(0).max(8_640_000_000_000_000).refine(value=>value%60_000===0,'Укажите время с точностью до минуты.');
export const adminLessonSchema = z.object({
  id:z.string().min(1).max(120).optional(),startsAt:lessonTimestamp,endsAt:lessonTimestamp,
  subject:scheduleText(300).min(1,'Введите название предмета.'),teacher:scheduleText(200),
  room:scheduleText(100).nullable(),lessonType:scheduleText(100).nullable(),
  status:z.enum(['scheduled','cancelled']),deliveryMode:z.enum(['onsite','remote']),
}).strict().refine(value=>value.endsAt>value.startsAt,'Окончание пары должно быть позже начала.');
export const adminScheduleQuerySchema = z.object({groupId:z.string().min(1).max(64),weekStart:z.string().length(10)}).strict();
export const adminScheduleSaveSchema = adminScheduleQuerySchema.extend({version:z.number().int().nonnegative(),changes:z.array(adminLessonSchema).min(1,'Нет изменений для сохранения.').max(100,'За один раз можно изменить не больше 100 пар.')}).strict();
export function parse<T>(schema:z.ZodType<T>,input:unknown):T {const result=schema.safeParse(input);if(!result.success)throw new ApiError(result.error.issues[0]?.message||'Проверьте данные формы.');return result.data;}
export function validateDate(date:string):string {if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T12:00:00Z'))||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date)throw new ApiError('Укажите корректную дату.');return date;}
export function validateWeek(week:string):string {validateDate(week);if(dayIndex(week)!==0)throw new ApiError('Учебная неделя должна начинаться в понедельник.');return week;}
export function validateMonth(month:string):string {if(!/^\d{4}-\d{2}$/.test(month))throw new ApiError('Укажите месяц в формате ГГГГ-ММ.');validateDate(month+'-01');return month;}
