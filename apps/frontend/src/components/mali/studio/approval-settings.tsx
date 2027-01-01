'use client';
import { useState } from 'react';
import { ChevronDown, ClipboardCheck, Save, X } from 'lucide-react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Box, Button, Loading, s, useData, usePanel } from './common';
import { Pick } from './pick';

type Person = { id: string; name: string };
type Policy = {
  rule: string;
  revision: string | null;
  reviewerId: string | null;
  finalId: string | null;
  additionalReviewerIds?: string[];
  additionalFinalIds?: string[];
  clientFirst?: boolean;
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

function Assignees({ label, people, ids, change, disabled, excluded }: {
  label: string;
  people: Person[];
  ids: string[];
  change: (ids: string[]) => void;
  disabled: boolean;
  excluded: string[];
}) {
  const t = useT();
  const available = people.filter((p) => !ids.includes(p.id) && !excluded.includes(p.id));
  return (
    <div className={s.form}>
      <Pick
        label={label}
        value=""
        options={[{ id: '', name: available.length
          ? t('ma_add_person', 'Add a person')
          : t('ma_all_people', 'All eligible people selected') }, ...available]}
        onChange={(id) => {
          if (available.some((p) => p.id === id)) change([...ids, id]);
        }}
        disabled={disabled || !available.length}
      />
      <div className={s.actions} role="group" aria-label={label} aria-live="polite">
        {ids.map((id) => {
          const name = people.find((p) => p.id === id)?.name || t('ma_inactive', 'Access inactive');
          return disabled ? <span key={id} className={s.tag}>{name}</span> : (
            <Button
              key={id}
              icon={X}
              aria-label={t('ma_remove_person', 'Remove {name}').replace('{name}', name)}
              onClick={() => change(ids.filter((v) => v !== id))}
            >
              {name}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

function PolicyEditor({ current }: { current: Policy }) {
  const { home, run, busy } = usePanel();
  const t = useT();
  const selected = current.clientFirst ? 'CLIENT_FIRST' : current.rule;
  const [mode, choose] = useState(selected);
  const rule = mode === 'CLIENT_FIRST' ? 'MANAGER' : mode;
  const initial = current.reviewerId ? [current.reviewerId, ...(current.additionalReviewerIds || [])] : [];
  const last = current.finalId ? [current.finalId, ...(current.additionalFinalIds || [])] : [];
  const [reviewers, review] = useState(initial);
  const [finals, confirm] = useState(last);
  const manual = rule === 'MANUAL';
  const two = rule === 'OWNER';
  const modes = [
    { id: 'MANUAL', name: t('mb_manual', 'Manual scheduling') },
    { id: 'MANAGER', name: t('ma_any', 'Any assigned approver') },
    { id: 'CLIENT_FIRST', name: t('ma_customer', 'Optional client review, then internal approval') },
    { id: 'OWNER', name: t('mb_owner', 'Team review, then another approver') },
    { id: 'CLIENT', name: t('mb_client', 'Team review, then the client') },
    { id: 'FLEX', name: t('mb_flex', 'Choose team or client per post') },
  ];
  const valid = (id: string) => current.people.some((p) => p.id === id);
  const disabled = !current.canEdit || busy;
  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((id) => b.includes(id));
  const overlap = two && finals.some((id) => reviewers.includes(id));
  const unchanged = mode === selected && (manual || same(reviewers, initial)) &&
    (!two || same(finals, last));

  return (
    <Box
      title={t('mb_rules', 'Approval and scheduling')}
      icon={ClipboardCheck}
      aside={<span className={s.tag}>{home.profile.name}</span>}
    >
      <details>
        <summary>
          {modes.find((m) => m.id === selected)?.name}
          <ChevronDown aria-hidden="true" />
        </summary>
        <div className={s.form}>
          <Pick
            label={t('mb_rule', 'Approval rule')}
            value={mode}
            options={modes}
            onChange={choose}
            disabled={disabled}
          />
          {!manual && (
            <>
              <small>{t('ma_per_step', 'One person per step is enough. Everyone selected can act on that step.')}</small>
              {mode === 'CLIENT_FIRST' && (
                <small>{t('ma_first_hint', 'An approval link asks the client to review this post first. A comment-only link does not add a step.')}</small>
              )}
              <div className={s.columns}>
                <Assignees
                  label={rule === 'MANAGER'
                    ? t('ma_final', 'Final approvers')
                    : t('ma_internal', 'Internal reviewers')}
                  people={current.people}
                  ids={reviewers}
                  change={review}
                  excluded={two ? finals : []}
                  disabled={disabled}
                />
                {two && (
                  <Assignees
                    label={t('ma_final', 'Final approvers')}
                    people={current.people}
                    ids={finals}
                    change={confirm}
                    excluded={reviewers}
                    disabled={disabled}
                  />
                )}
              </div>
            </>
          )}
          {overlap && (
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
                  (!manual && (!reviewers.length || !reviewers.every(valid))) ||
                  (two && (!finals.length || !finals.every(valid) || overlap))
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
                      reviewerId: manual ? null : reviewers[0],
                      additionalReviewerIds: manual ? [] : reviewers.slice(1),
                      finalId: two ? finals[0] : null,
                      additionalFinalIds: two ? finals.slice(1) : [],
                      clientFirst: mode === 'CLIENT_FIRST',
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
