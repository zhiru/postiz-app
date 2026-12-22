import { notFound } from 'next/navigation';
import { MaliProfileGate } from '@gitroom/frontend/components/mali/mali-profiles';
import { Studio } from '@gitroom/frontend/components/mali/studio/brand-management';

export const dynamic = 'force-dynamic';

export default async function BrandPage({
  params,
}: {
  params: Promise<{ area?: string[] }>;
}) {
  if (
    process.env.NEXT_PUBLIC_MALI_STUDIO !== 'true' ||
    process.env.MALI_COMPATIBILITY_PORT !== 'true'
  )
    notFound();
  const { area = [] } = await params;
  if (
    area.length > 1 ||
    (area[0] &&
      !/^(revisao|persona|repost|instagram|comentarios|relatorios|publicacoes|credenciais|equipe|canais|status)$/.test(
        area[0],
      ))
  )
    notFound();
  return (
    <MaliProfileGate>
      <Studio area={area[0] || 'revisao'} />
    </MaliProfileGate>
  );
}
