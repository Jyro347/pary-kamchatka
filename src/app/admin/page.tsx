import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getUserByToken, SESSION_COOKIE } from '@/server/auth/session';
import { getBootstrap } from '@/server/services/student';
import { AdminView } from '@/components/admin/admin-view';
import { dateKey, seedWeek } from '@/domain/dates';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export default async function AdminPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = await getUserByToken(token);
  if (!user || user.role !== 'admin' || user.loginChangeRequired) redirect('/');
  const { groups } = await getBootstrap(token);
  return <AdminView groups={groups} initialWeek={seedWeek(dateKey())}/>;
}
