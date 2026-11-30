import { sleep } from 'workflow';
import { continueRemindersStep, deliverReminderStep } from '../server/workflows/reminder-step';

/** Durable timers are stored by Workflow, so an open browser is not required. */
export async function lessonReminderWorkflow(jobId: string, startsAt: number) {
  'use workflow';
  await sleep(new Date(startsAt - 5 * 60_000));
  await deliverReminderStep(jobId, 'beforeLesson');
  await sleep(new Date(startsAt));
  await deliverReminderStep(jobId, 'lessonStart');
  await continueRemindersStep(jobId);
}
