import { notFound } from 'next/navigation';
import { StoryComposer } from '@gitroom/frontend/components/mali/story-composer';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Instagram Stories',
  robots: { index: false, follow: false },
};

export default function StoriesPage() {
  if (
    process.env.MALI_COMPATIBILITY_PORT !== 'true' ||
    process.env.NEXT_PUBLIC_MALI_PRODUCTION !== 'true'
  )
    notFound();
  return <StoryComposer />;
}
