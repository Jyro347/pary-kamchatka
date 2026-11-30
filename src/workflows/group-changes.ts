import { deliverGroupChangesStep, deliverWithdrawalStep } from '../server/workflows/reminder-step';

export async function groupChangesWorkflow(groupId: string, week: string, sinceMs: number) {
  'use workflow';
  await deliverGroupChangesStep(groupId, week, sinceMs);
}

export async function scheduleWithdrawalWorkflow(groupId: string, week: string, eventKey: string) {
  'use workflow';
  await deliverWithdrawalStep(groupId, week, eventKey);
}
