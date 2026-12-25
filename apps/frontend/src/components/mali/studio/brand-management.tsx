'use client';
import { Fragment } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  Link2,
  BookOpenText,
  Repeat2,
  Import,
  MessagesSquare,
  ChartNoAxesCombined,
  Files,
  KeyRound,
  UsersRound,
  Cable,
  Activity,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { Actions, Home, Loading, useData, s, usePanel, Button } from './common';
import { Pick } from './pick';
import { Reviews } from './reviews';
import { Persona, Credentials } from './brand';
import { Team, Channels } from './control';
import { Repost } from './repost';
import { Instagram, Comments, Publications } from './social';
import { Report, Health } from './report';

function Tools({ area }: { area: string }) {
  const t = useT(),
    router = useRouter();
  const { home, manager, refresh, notice } = usePanel();
  const groups = [
    {
      title: t('ms_content', 'Content'),
      list: [
        {
          id: 'revisao',
          label: t('ms_client_review', 'Client review'),
          icon: Link2,
          Page: Reviews,
          manage: true,
        },
        {
          id: 'persona',
          label: t('ms_persona_knowledge', 'Persona & knowledge'),
          icon: BookOpenText,
          Page: Persona,
        },
        {
          id: 'repost',
          label: t('ms_repost', 'Repost'),
          icon: Repeat2,
          Page: Repost,
        },
        {
          id: 'instagram',
          label: t('ms_import_instagram_posts', 'Import Instagram posts'),
          icon: Import,
          Page: Instagram,
        },
        {
          id: 'publicacoes',
          label: t('ms_published_posts', 'Published posts'),
          icon: Files,
          Page: Publications,
        },
      ],
    },
    {
      title: t('ms_activity', 'Activity'),
      list: [
        {
          id: 'comentarios',
          label: t('ms_comments', 'Comments'),
          icon: MessagesSquare,
          Page: Comments,
        },
        {
          id: 'relatorios',
          label: t('ms_reports', 'Reports'),
          icon: ChartNoAxesCombined,
          Page: Report,
        },
        {
          id: 'status',
          label: t('ms_status_incidents', 'Status & incidents'),
          icon: Activity,
          Page: Health,
        },
      ],
    },
    {
      title: t('ms_administration', 'Administration'),
      list: [
        {
          id: 'credenciais',
          label: t('ms_providers_models', 'Providers & models'),
          icon: KeyRound,
          Page: Credentials,
          manage: true,
        },
        {
          id: 'equipe',
          label: t('ms_team_api_key', 'Team & API key'),
          icon: UsersRound,
          Page: Team,
          manage: true,
        },
        {
          id: 'canais',
          label: t('ms_zernio_channels', 'Zernio & channels'),
          icon: Cable,
          Page: Channels,
          manage: true,
        },
      ],
    },
  ]
    .map((g) => ({
      ...g,
      list: g.list.filter((v) => manager || !('manage' in v && v.manage)),
    }))
    .filter((g) => g.list.length > 0);
  const tools = groups.flatMap((g) => g.list);
  const current = tools.find((v) => v.id === area) || tools[0];
  const Page = current.Page;
  const title = t('ms_brand_management', 'Brand management');
  return (
    <main data-brand="" className={s.page}>
      <div className={s.wrap}>
        <div className={s.between}>
          <div className={s.row}>
            <h1>{title}</h1>
            <span className={s.tag}>{home.profile.name}</span>
          </div>
          <div className={s.row}>
            <ShieldCheck />
            <p>
              {process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true'
                ? t('ml_review_only', 'Approvals do not publish automatically.')
                : t(
                'ms_test_mode_no_public_posts_or_external_messages',
                'Test mode. No public posts or external messages.',
              )}
            </p>
          </div>
        </div>
        <div className={s.body}>
          <nav className={s.tools} aria-label={title}>
            {groups.map((g) => (
              <Fragment key={g.title}>
                <h3>{g.title}</h3>
                {g.list.map(({ id, label, icon: Icon }) => (
                  <Link
                    key={id}
                    href={'/marca/' + id}
                    prefetch={false}
                    aria-current={id === current.id ? 'page' : undefined}
                  >
                    <Icon aria-hidden="true" />
                    {label}
                  </Link>
                ))}
              </Fragment>
            ))}
          </nav>
          <div className={s.stack}>
            <div className={s.mobile}>
              <Pick
                label={t('ms_brand_tools', 'Brand tools')}
                options={tools.map((v) => ({ id: v.id, name: v.label }))}
                value={current.id}
                onChange={(id) => router.push('/marca/' + id)}
              />
            </div>
            <div className={s.between}>
              <h2>{current.label}</h2>
              <Button
                tone="subtle"
                icon={RefreshCw}
                onClick={() => {
                  void refresh()
                    .then(() => notice(t('ms_updated', 'Updated')))
                    .catch(() =>
                      notice(
                        t('ms_unable_to_refresh', 'Unable to refresh.'),
                        true,
                      ),
                    );
                }}
              >
                {t('ms_refresh', 'Refresh')}
              </Button>
            </div>
            <Page key={home.profile.id + current.id} />
          </div>
        </div>
      </div>
    </main>
  );
}
export function Studio({ area }: { area: string }) {
  const page = useData<Home>('home');
  if (page.error || !page.data)
    return <Loading error={page.error} retry={() => void page.mutate()} />;
  return (
    <Actions key={page.data.profile.id + area} home={page.data}>
      <Tools area={area} />
    </Actions>
  );
}
