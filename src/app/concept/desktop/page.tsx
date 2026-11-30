import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DesktopConcept } from '@/components/concept/desktop-concept';

export const metadata: Metadata = {
  title: 'Пары · концепция для компьютера',
  robots: { index: false, follow: false },
};

export default function DesktopConceptPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <DesktopConcept />;
}
