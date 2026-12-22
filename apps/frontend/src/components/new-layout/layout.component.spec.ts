import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const layout = readFileSync(
  fileURLToPath(new URL('./layout.component.tsx', import.meta.url)),
  'utf8'
);
const rail = readFileSync(
  fileURLToPath(new URL('./rail.tsx', import.meta.url)),
  'utf8'
);

describe('app chrome', () => {
  it('keeps Founding member on the rail, not in the header', () => {
    assert.doesNotMatch(layout, /data-hdr-thanks/);
    assert.doesNotMatch(layout, /showFoundingChip/);
    assert.doesNotMatch(layout, /t\('founding_member'/);
    assert.match(rail, /isFoundingRail/);
    assert.match(rail, /t\('founding_member', 'Founding member'\)/);
  });
});

const brand = readFileSync(
  fileURLToPath(new URL('../mali/mali-profiles.tsx', import.meta.url)),
  'utf8'
);

describe('Mali navigation', () => {
  it('keeps the profile above the scrolling links and the organization in the footer', () => {
    const order = ['<MaliBrandSwitcher', 'data-sb-links=', '<MaliNavigation', 'data-sb-foot=', '<OrganizationSelector'];
    const offsets = order.map(marker => rail.indexOf(marker));
    assert.ok(offsets.every((position, i) => position > (offsets[i - 1] ?? -1)));
    assert.match(brand, /data-keepdrawer="1" data-mali-switch/);
  });

  it('restores focus on expansion and provides an accessible retry if profiles fail', () => {
    assert.match(brand, /focusOnExpand\.current = true/);
    assert.match(brand, /selector\?\.focus\(\)/);
    assert.match(brand, /role="alert"[\s\S]*?void mutate\(\)/);
  });

  it('lets a tablet expand the brand without resetting the desktop preference', () => {
    assert.match(layout, /tablet \? !tabletExpanded : railCookie === '1'/);
    assert.match(layout, /if \(tablet\) setTabletExpanded\(\(open\) => !open\);\s*else setRailCookie/);
    assert.doesNotMatch(layout, /autoCollapsed/);
  });

  it('keeps approvals available for the selected brand and the comparison under More', () => {
    assert.match(brand, /studio && current && approvalLink/);
    assert.doesNotMatch(brand, /current\?\.isDefault && approvalLink/);
    assert.match(rail, /withComparison && group\.key === 'more'[\s\S]*?path="\/comparativo\/"[\s\S]*?documentLink/);
  });
});
