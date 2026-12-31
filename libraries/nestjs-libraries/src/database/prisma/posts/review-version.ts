import { createHash } from 'node:crypto';
import type { PilotDraft } from './pilot-reviews.repository';

export const edition = (p: PilotDraft) => p.comments[0]?.reviewEdition ?? 1;

export function version(p: PilotDraft, rev = edition(p)) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        p.id,
        rev,
        p.group,
        p.integrationId,
        p.integration.profile,
        p.title,
        p.content,
        p.image,
        p.publishDate,
        p.settings,
      ]),
    )
    .digest('hex');
}

// Reverting an edit should not reactivate an invitation to an older save.
export function binding(p: PilotDraft) {
  return createHash('sha256')
    .update(version(p) + '|' + p.updatedAt.toISOString())
    .digest('hex');
}
export function sameEdition(
  p: PilotDraft,
  c: PilotDraft['comments'][number],
  current = version(p),
) {
  return (
    c.reviewVersion === current &&
    (!c.reviewLinkId || c.reviewLink?.studioVersion === binding(p))
  );
}
