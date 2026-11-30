import { notificationService } from '../services/notifications';

export async function deliverReminderStep(jobId: string, kind: 'beforeLesson' | 'lessonStart') {
  'use step';
  return notificationService.deliverReminder(jobId, kind);
}
export async function continueRemindersStep(jobId: string) {
  'use step';
  return notificationService.continueReminders(jobId);
}
export async function deliverGroupChangesStep(groupId: string, week: string, sinceMs: number) {
  'use step';
  return notificationService.notifyChanges(groupId, week, sinceMs);
}
export async function deliverWithdrawalStep(groupId: string, week: string, eventKey: string) {
  'use step';
  return notificationService.notifyWithdrawal(groupId, week, eventKey);
}
