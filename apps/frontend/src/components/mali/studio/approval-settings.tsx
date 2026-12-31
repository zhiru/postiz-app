'use client';
import { useState } from 'react';
import { ChevronDown, ClipboardCheck, Save } from 'lucide-react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Box, Button, Loading, s, useData, usePanel } from './common';
import { Pick } from './pick';

type Person = { id: string; name: string };
type Policy = {
  rule: string;
  revision: string | null;
  reviewerId: string | null;
  finalId: string | null;
  canEdit: boolean;
  enabled: boolean;
  people: Person[];
};

export function ApprovalSettings() {
  const data = useData<{ approval?: Policy }>('brand');
  if (data.error || !data.data)
    return <Loading error={data.error} retry={() => void data.mutate()} />;
  const rule = data.data.approval;
  return rule ? (
    <PolicyEditor key={rule.revision || 'manual'} current={rule} />
  ) : null;
}

function PolicyEditor({ current }: { current: Policy }) {
  const { home, run, busy } = usePanel();
  const t = useT();
  const [rule, choose] = useState(current.rule);
  const [reviewer, review] = useState(current.reviewerId || '');
  const [final, confirm] = useState(current.finalId || '');
  const manual = rule === 'MANUAL';
  const two = rule === 'OWNER';
  const modes = [
    { id: 'MANUAL', name: t('mb_manual', 'Manual scheduling') },
    { id: 'MANAGER', name: t('mb_manager', 'One assigned reviewer') },
    { id: 'OWNER', name: t('mb_owner', 'Team review, then another approver') },
    { id: 'CLIENT', name: t('mb_client', 'Team review, then the client') },
    { id: 'FLEX', name: t('mb_flex', 'Choose team or client per post') },
  ];
  const people = [
    { id: '', name: t('mb_choose', 'Select a person') },
    ...current.people,
  ];
  const valid = (id: string) => current.people.some((p) => p.id === id);
  const disabled = !current.canEdit || busy;
  const reviewerId = manual ? null : reviewer;
  const finalId = two ? final : null;
  const unchanged =
    rule === current.rule &&
    reviewerId === current.reviewerId &&
    finalId === current.finalId;

  return (
    <Box
      title={t('mb_rules', 'Approval and scheduling')}
      icon={ClipboardCheck}
      aside={<span className={s.tag}>{home.profile.name}</span>}
    >
      <details>
        <summary>
          {modes.find((m) => m.id === current.rule)?.name}
          <ChevronDown aria-hidden="true" />
        </summary>
        <div className={s.form}>
          <Pick
            label={t('mb_rule', 'Approval rule')}
            value={rule}
            options={modes}
            onChange={choose}
            disabled={disabled}
          />
          {!manual && (
            <div className={s.columns}>
              <Pick
                label={
                  rule === 'MANAGER'
                    ? t('mb_final', 'Final approver')
                    : t('mb_internal', 'Internal reviewer')
                }
                options={people}
                value={reviewer}
                onChange={review}
                disabled={disabled}
              />
              {two && (
                <Pick
                  label={t('mb_final', 'Final approver')}
                  options={people}
                  value={final}
                  onChange={confirm}
                  disabled={disabled}
                />
              )}
            </div>
          )}
          {two && final && final === reviewer && (
            <p role="alert">
              {t('mb_owner_required', 'Choose two different people.')}
            </p>
          )}
          {current.canEdit ? (
            <div className={s.actions}>
              <Button
                icon={Save}
                disabled={
                  unchanged ||
                  (!manual && !valid(reviewer)) ||
                  (two && (!valid(final) || final === reviewer))
                }
                onClick={async () => {
                  if (
                    !window.confirm(
                      t(
                        'mb_change_rule',
                        'Changing the rule requires a new decision on drafts. Continue?',
                      ),
                    )
                  )
                    return;
                  await run(
                    'brand',
                    {
                      action: 'review-policy',
                      profileId: home.profile.id,
                      rule,
                      reviewerId,
                      finalId,
                      revision: current.revision,
                    },
                    t('mb_policy_done', 'Approval rule saved for this brand.'),
                  );
                }}
              >
                {t('mb_policy_save', 'Save approval rule')}
              </Button>
            </div>
          ) : (
            <small>
              {t('mb_manage_rule', 'The brand owner can edit this rule.')}
            </small>
          )}
        </div>
      </details>
      {current.rule !== 'MANUAL' && (
        <small>
          {current.enabled
            ? t(
                'mb_enabled',
                'Final approval schedules eligible Instagram drafts at the future time shown.',
              )
            : t(
                'mb_held',
                'Automatic scheduling is paused. Approved posts stay in drafts.',
              )}
        </small>
      )}
    </Box>
  );
}
