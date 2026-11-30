import { sqliteTable, text, integer, primaryKey, uniqueIndex, index, foreignKey } from 'drizzle-orm/sqlite-core';

export const groups = sqliteTable('groups', { id: text('id').primaryKey(), name: text('name').notNull() });
export const users = sqliteTable('users', {
  id: text('id').primaryKey(), login: text('login').notNull().unique(), passwordHash: text('password_hash').notNull(),
  role: text('role', {enum:['student','admin']}).notNull().default('student'), groupId: text('group_id').notNull().references(()=>groups.id),
  createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(),
  loginChangeRequired: integer('login_change_required', {mode:'boolean'}).notNull().default(true),
});
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(), userId: text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}), tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at').notNull(), createdAt: integer('created_at').notNull(),
}, t=>[index('sessions_user_idx').on(t.userId),index('sessions_expiry_idx').on(t.expiresAt)]);
export const accountRecovery = sqliteTable('account_recovery', {
  userId:text('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),
  codeHash:text('code_hash').notNull(), createdAt:integer('created_at').notNull(),
});
export const scheduleWeeks = sqliteTable('schedule_weeks', {
  id:text('id').primaryKey(), groupId:text('group_id').notNull().references(()=>groups.id), weekStart:text('week_start').notNull(),
  published:integer('published',{mode:'boolean'}).notNull().default(false), version:integer('version').notNull().default(0), updatedAt:integer('updated_at').notNull(),
},t=>[uniqueIndex('weeks_group_date_unique').on(t.groupId,t.weekStart)]);
export const scheduleManualWeeks = sqliteTable('schedule_manual_weeks', {
  groupId:text('group_id').notNull().references(()=>groups.id), weekStart:text('week_start').notNull(),
  updatedBy:text('updated_by').notNull().references(()=>users.id), updatedAt:integer('updated_at').notNull(),
},t=>[primaryKey({columns:[t.groupId,t.weekStart]}),foreignKey({columns:[t.groupId,t.weekStart],foreignColumns:[scheduleWeeks.groupId,scheduleWeeks.weekStart]})]);
export const lessons = sqliteTable('lessons', {
  id:text('id').primaryKey(), groupId:text('group_id').notNull().references(()=>groups.id), weekStart:text('week_start').notNull(),
  startsAt:integer('starts_at').notNull(), endsAt:integer('ends_at').notNull(), subject:text('subject').notNull(), teacher:text('teacher').notNull(),
  room:text('room'), lessonType:text('lesson_type'), status:text('status',{enum:['scheduled','cancelled']}).notNull().default('scheduled'),
  deliveryMode:text('delivery_mode',{enum:['onsite','remote']}).notNull().default('onsite'), createdAt:integer('created_at').notNull(), updatedAt:integer('updated_at').notNull(),
},t=>[index('lessons_group_week_idx').on(t.groupId,t.weekStart,t.startsAt),foreignKey({columns:[t.groupId,t.weekStart],foreignColumns:[scheduleWeeks.groupId,scheduleWeeks.weekStart]})]);
export const attendance = sqliteTable('attendance', {
  userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}), lessonId:text('lesson_id').notNull().references(()=>lessons.id),
  value:text('value',{enum:['present','absent','cancelled']}).notNull(), updatedAt:integer('updated_at').notNull(),
},t=>[primaryKey({columns:[t.userId,t.lessonId]})]);
export const catFeedings = sqliteTable('cat_feedings', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  requestId: text('request_id').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.requestId] })]);
export const lessonNotes = sqliteTable('lesson_notes', {
  userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}), lessonId:text('lesson_id').notNull().references(()=>lessons.id), text:text('text').notNull(), updatedAt:integer('updated_at').notNull(),
},t=>[primaryKey({columns:[t.userId,t.lessonId]})]);
export const notificationPreferences = sqliteTable('notification_preferences', {
  userId:text('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}), beforeLesson:integer('before_lesson',{mode:'boolean'}).notNull().default(false),
  lessonStart:integer('lesson_start',{mode:'boolean'}).notNull().default(false), scheduleChanges:integer('schedule_changes',{mode:'boolean'}).notNull().default(false), cancellations:integer('cancellations',{mode:'boolean'}).notNull().default(false),
});
export const scheduleChanges = sqliteTable('schedule_changes', {
  id:text('id').primaryKey(), lessonId:text('lesson_id').notNull().references(()=>lessons.id), groupId:text('group_id').notNull().references(()=>groups.id),
  kind:text('kind').notNull(), beforeJson:text('before_json'), afterJson:text('after_json').notNull(), publishedAt:integer('published_at').notNull(),
},t=>[index('changes_group_time_idx').on(t.groupId,t.publishedAt)]);
export const changeReads = sqliteTable('change_reads', {
  userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}), groupId:text('group_id').notNull().references(()=>groups.id), changeId:text('change_id').notNull().references(()=>scheduleChanges.id,{onDelete:'cascade'}), readAt:integer('read_at').notNull(),
},t=>[primaryKey({columns:[t.userId,t.groupId,t.changeId]})]);
export const importDrafts = sqliteTable('import_drafts', {
  id:text('id').primaryKey(), weekStart:text('week_start').notNull(), state:text('state',{enum:['review','published','cancelled']}).notNull().default('review'),
  dataJson:text('data_json').notNull(), createdAt:integer('created_at').notNull(), updatedAt:integer('updated_at').notNull(), createdBy:text('created_by').references(()=>users.id),
},t=>[index('draft_state_time_idx').on(t.state,t.createdAt)]);
export const rateLimits = sqliteTable('rate_limits', {
  key:text('key').primaryKey(), windowStart:integer('window_start').notNull(), count:integer('count').notNull().default(0),
},t=>[index('rate_window_idx').on(t.windowStart)]);
export const seedState = sqliteTable('seed_state',{key:text('key').primaryKey(),value:text('value').notNull()});
export const lessonArchives = sqliteTable('lesson_archives',{lessonId:text('lesson_id').primaryKey().references(()=>lessons.id),reason:text('reason').notNull(),createdAt:integer('created_at').notNull()});
export const changeArchives = sqliteTable('change_archives',{changeId:text('change_id').primaryKey().references(()=>scheduleChanges.id),reason:text('reason').notNull(),createdAt:integer('created_at').notNull()});
