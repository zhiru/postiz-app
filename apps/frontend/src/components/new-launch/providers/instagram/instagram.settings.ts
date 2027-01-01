// Settings controls register after the saved form values arrive. Compare
// the defaults the Instagram provider actually uses, not registration order.
export function instagramSettings(values: Record<string, unknown>) {
  const {
    post_type, made_with_ai, is_trial_reel, graduation_strategy,
    collaborators, audio, ...other
  } = values;
  return {
    ...other,
    post_type: post_type === 'reel' ? 'post' : post_type || 'post',
    made_with_ai: made_with_ai ?? false,
    is_trial_reel: is_trial_reel ?? false,
    graduation_strategy: is_trial_reel ? graduation_strategy || 'MANUAL' : undefined,
    collaborators: collaborators ?? [],
    audio: audio || undefined,
  };
}
