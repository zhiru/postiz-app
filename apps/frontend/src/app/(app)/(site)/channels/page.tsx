import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { ChannelsComponent } from '@gitroom/frontend/components/channels/channels.component';
import i18next from '@gitroom/react/translation/i18next';
import {
  cookieName,
  fallbackLng,
  languages,
} from '@gitroom/react/translation/i18n.config';

export async function generateMetadata(): Promise<Metadata> {
  const selected = (await cookies()).get(cookieName)?.value;
  const language = selected && languages.includes(selected) ? selected : fallbackLng;
  await i18next.loadLanguages(language);
  return { title: i18next.getFixedT(language)('channels', 'Channels') };
}

export default async function Page() {
  return <ChannelsComponent />;
}
