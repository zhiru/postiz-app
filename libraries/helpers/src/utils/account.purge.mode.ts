export type AccountPurgeMode = 'off' | 'dry-run' | 'on';

/**
 * What the daily account purge does, from ACCOUNT_PURGE_MODE: "dry-run" counts
 * what it would remove and writes nothing, "on" removes it. Anything else,
 * unset included, is off, so a typo never starts deleting. Read by the backend,
 * which starts the workflow when it boots, and by the orchestrator on every
 * run, so switching mode is an environment change and never a workflow change.
 */
export const accountPurgeMode = (
  value = process.env.ACCOUNT_PURGE_MODE
): AccountPurgeMode => {
  const mode = (value || '').trim().toLowerCase();
  // This port is an evaluation. The stock plan does not yet cover the
  // additional profile, credential and workflow data. Reject a conflicting
  // configuration instead of reporting a partial purge as successful.
  if (
    (process.env.MALI_COMPATIBILITY_PORT === 'true' || process.env.MALI_PILOT === 'true') &&
    (mode === 'on' || mode === 'dry-run')
  ) {
    throw new Error('Mali evaluation requires ACCOUNT_PURGE_MODE=off');
  }
  return mode === 'on' || mode === 'dry-run' ? mode : 'off';
};

/** Legal hold: workspace or user ids the purge leaves alone, from ACCOUNT_PURGE_HOLD. */
export const accountPurgeHolds = (value = process.env.ACCOUNT_PURGE_HOLD) =>
  new Set(
    (value || '')
      .split(/[\s,]+/)
      .map((id) => id.trim())
      .filter(Boolean)
  );
