export const dynamic = 'force-dynamic';
import { notFound } from 'next/navigation';
import { MaliProfileGate } from '@gitroom/frontend/components/mali/mali-profiles';
import { NeuralTalkPublication } from '@gitroom/frontend/components/mali/neuraltalk-publication';

export default function NeuralTalkPage() {
  if (process.env.MALI_COMPATIBILITY_PORT !== 'true') notFound();
  return <MaliProfileGate><NeuralTalkPublication /></MaliProfileGate>;
}
