import { ReactNode } from 'react';
import { MaliProfileGate } from '@gitroom/frontend/components/mali/mali-profiles';

export default function AutomationsLayout({ children }: { children: ReactNode }) {
  return <MaliProfileGate>{children}</MaliProfileGate>;
}
