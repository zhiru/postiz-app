import { notFound } from 'next/navigation';
import { PilotReview } from '@gitroom/frontend/components/mali/pilot-review';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Aprovações · Mali Posts',
  robots: { index: false, follow: false },
};

export default function PilotPage() {
  if (
    (process.env.MALI_PILOT !== 'true' && process.env.NEXT_PUBLIC_MALI_PRODUCTION !== 'true') ||
    process.env.MALI_COMPATIBILITY_PORT !== 'true'
  )
    notFound();
  return <PilotReview />;
}
