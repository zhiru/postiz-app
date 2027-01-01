import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { instagramSettings } from './providers/instagram/instagram.settings';
import { composerSnapshot, hasComposerChanges } from './composer-changes';

const row = () => ({ id: 'row', delay: 0, content: '<p>Draft</p>', media: [
  { id: '1', path: 'cover.jpg', alt: 'Cover' },
  { id: '2', path: 'back.jpg', alt: '' },
] });
const draft = () => ({
  date: new Date(50000), channelDates: { b: new Date(70000) },
  repeater: 2, tags: [{ value: 'demo', label: 'Demo' }],
  selectedIntegrations: ['a', 'b'].map((id) => ({
    integration: { id }, settings: { post_type: 'post' },
    ref: { current: { settingsChanged: () => false } },
  })),
  global: [{ ...row(), content: '', media: [] as ReturnType<typeof row>['media'] }],
  internal: ['a', 'b'].map((id) => ({
    integration: { id }, integrationValue: [row()],
  })),
  current: 'a', tab: 0, hide: false, locked: false,
});

describe('composer close guard', () => {
  it('ignores navigation, new references, generated ids and empty editor markup', () => {
    const d = draft();
    const initial = composerSnapshot(d, false);
    d.current = 'b';
    d.tab++;
    d.hide = true;
    d.global[0].content = '<p></p>';
    d.internal[0].integrationValue[0].id = 'new-editor-instance';
    d.selectedIntegrations = draft().selectedIntegrations.reverse();
    assert.equal(hasComposerChanges(initial, d, false), false);
    assert.equal(hasComposerChanges(initial, d, true), true);
  });

  it('ignores the direction attribute Tiptap adds on undo, not formatting or blank lines', () => {
    const d = draft();
    const row = d.internal[0].integrationValue[0];
    for (const original of ['', '<p>One</p><p></p><p>Two</p>']) {
      row.content = original;
      const initial = composerSnapshot(d, false);
      row.content = (original || '<p></p>').replaceAll('<p>', '<p dir="auto">');
      assert.equal(hasComposerChanges(initial, d, false), false);
      row.content += '<p dir="auto"></p>';
      assert.equal(hasComposerChanges(initial, d, false), true);
    }
    row.content = '<p>One</p>';
    const initial = composerSnapshot(d, false);
    row.content = '<p dir="auto"><strong>One</strong></p>';
    assert.equal(hasComposerChanges(initial, d, false), true);
  });

  it('ignores delayed Instagram defaults, not unsaved channel settings', () => {
    const loaded = instagramSettings({ post_type: 'reel' });
    const fields = {
      post_type: 'post', is_trial_reel: false, made_with_ai: false,
      collaborators: [], graduation_strategy: 'MANUAL', audio: undefined,
    };
    assert.deepEqual(instagramSettings(fields), loaded);
    for (const change of [
      { made_with_ai: true }, { post_type: 'story' }, { is_trial_reel: true },
      { audio: 'track' }, { collaborators: ['partner'] },
    ]) assert.notDeepEqual(instagramSettings({ ...fields, ...change }), loaded);
  });

  it('keeps literal ampersands equivalent across a text to HTML round trip', () => {
    const d = draft();
    const row = d.internal[0].integrationValue[0];
    row.content = '<p>Tom & Jerry &amp; Co.</p>';
    const initial = composerSnapshot(d, false);
    row.content = '<p dir="auto">Tom &amp; Jerry &amp; Co.</p>';
    assert.equal(hasComposerChanges(initial, d, false), false);
    row.content = '<p dir="auto">Tom &amp;amp; Jerry &amp; Co.</p>';
    assert.equal(hasComposerChanges(initial, d, false), true);
  });

  const edit: Record<string, (d: ReturnType<typeof draft>) => void> = {
    caption: d => { d.internal[0].integrationValue[0].content += '!'; },
    global: d => { d.global[0].content = '<p>Hello</p>'; },
    delay: d => { d.internal[1].integrationValue[0].delay++; },
    followUp: d => { d.internal[0].integrationValue.push(row()); },
    order: d => { d.internal[0].integrationValue[0].media.reverse(); },
    alt: d => { d.internal[1].integrationValue[0].media[0].alt = 'New'; },
    channel: d => { d.selectedIntegrations.pop(); },
    tags: d => { d.tags.pop(); },
    repeat: d => { d.repeater++; },
    date: d => { d.date = new Date(80000); },
    sibling: d => { d.channelDates.b = new Date(90000); },
    settings: d => { d.selectedIntegrations[1].ref.current.settingsChanged = () => true; },
  };
  for (const [name, change] of Object.entries(edit)) {
    it('protects ' + name + ' until undone', () => {
      const d = draft();
      const initial = composerSnapshot(d, true);
      change(d);
      assert.equal(hasComposerChanges(initial, d, true), true);
      Object.assign(d, draft());
      assert.equal(hasComposerChanges(initial, d, true), false);
    });
  }

  it('closes a blank new post and detects typing even before picking a channel', () => {
    const d = { ...draft(), selectedIntegrations: [], internal: [] };
    const initial = composerSnapshot(d, false);
    assert.equal(hasComposerChanges(initial, d, false), false);
    d.global[0].content = '<p>Text</p>';
    assert.equal(hasComposerChanges(initial, d, false), true);
    d.global[0].content = '<p><br></p>';
    assert.equal(hasComposerChanges(initial, d, false), false);
  });
});
