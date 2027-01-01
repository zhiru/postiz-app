import type { Values } from './store';

type Draft = {
  date: { valueOf(): number };
  channelDates: Record<string, { valueOf(): number }>;
  repeater?: number;
  tags: { value: string }[];
  selectedIntegrations: {
    integration: { id: string };
    ref?: { current: { settingsChanged?(): boolean } | null };
  }[];
  global: Values[];
  internal: { integration: { id: string }; integrationValue: Values[] }[];
};

// Tiptap emits dir="auto" on every paragraph, including after Ctrl+Z on
// a plain-text post. Keep formatting, explicit direction and blank lines.
function caption(html = '') {
  const value = (html || '')
    .replace(/<p dir="auto">/g, '<p>')
    .replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z0-9]+);)/gi, '&amp;');
  return /^<p>(?:<br\s*\/?>)?<\/p>$/i.test(value) ? '' : value;
}

function rows(items: Values[]) {
  return items.map(({ content, delay, media }) => ({
    content: caption(content),
    delay: delay || 0,
    media: (media || []).map((item) => {
      const { id, path, alt, thumbnail, thumbnailTimestamp, aiGenerated } =
        item as typeof item & { alt?: string; thumbnailTimestamp?: number };
      return [id, path, alt || '', thumbnail || '', thumbnailTimestamp, !!aiGenerated];
    }),
  }));
}

// Take an immutable snapshot only at mount and dismiss. Editor refs, focus,
// current tab, preview slide and generated text block ids aren't post data.
export function composerSnapshot(draft: Draft, notify: boolean) {
  const channels = draft.selectedIntegrations.map(({ integration }) => integration.id).sort();
  return JSON.stringify({
    date: draft.date.valueOf(),
    repeat: draft.repeater || 0,
    tags: draft.tags.map((item) => item.value).sort(),
    notify,
    global: rows(draft.global),
    channels: channels.map((id) => {
      const own = draft.internal.find(({ integration }) => integration.id === id);
      return [id, draft.channelDates[id]?.valueOf(), own && rows(own.integrationValue)];
    }),
  });
}

export function hasComposerChanges(initial: string, draft: Draft, notify: boolean) {
  return (
    initial !== composerSnapshot(draft, notify) ||
    draft.selectedIntegrations.some(({ ref }) => ref?.current?.settingsChanged?.())
  );
}
