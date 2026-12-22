export const dynamic = 'force-dynamic';
import { notFound } from 'next/navigation';
import { MaliProfiles } from '@gitroom/frontend/components/mali/mali-profiles';

export default function ProfilesPage() {
  if (process.env.MALI_COMPATIBILITY_PORT !== 'true') notFound();
  return <MaliProfiles />;
}
