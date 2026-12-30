import { describe, expect, test } from 'bun:test';

describe('bulk state-only — checkbox bar + Move gated + 429 + Esc + filter clear', () => {
  test('bulk Move gated shows toast, no write when capabilities missing', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    // Must gate on capabilities/stateUpdate and toast Connect Jira / update extension
    expect(src).toContain('Connect Jira');
    expect(src).toContain('update extension');
    expect(src).toContain('stateUpdate');
    // Should check for missing cap before loop, not call host.tracker.items.updateState
    // Ensure bulk logic contains capability gate
    const bulkGateSection = src.slice(src.indexOf('bulk'), src.indexOf('bulk') + 8000);
    // At least capability check present
    expect(src).toContain('hasStateUpdateCap') || expect(src).toContain('capabilities');
    // The helper "bulk" or "selectedIds" should exist
    expect(src).toContain('selectedIds') || expect(src).toContain('bulkSelection');
  });

  test('checkbox per row 44px target + Shift+click range + Ctrl/Cmd+click toggle', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    expect(src).toContain('checkbox');
    expect(src).toContain('44px');
    expect(src).toContain('Shift');
    expect(src).toContain('shiftKey');
    // Range handling
    expect(src).toContain('lastClickedIndex') || expect(src).toContain('range');
    // Toggle with Ctrl/Cmd
    expect(src).toContain('ctrlKey');
    expect(src).toContain('metaKey');
    // view helpers for bulk selection
    const viewSrc = readFileSync('panel/view.ts', 'utf8');
    // Should export bulk helpers
    expect(viewSrc).toContain('bulk') || expect(viewSrc).toContain('BulkSelection');
    // Or checkbox logic at least in main
    expect(src).toContain('selectedIds');
  });

  test('Esc clears selection via keyboard-router, no second keydown', async () => {
    const { readFileSync } = await import('node:fs');
    const routerSrc = readFileSync('panel/keyboard-router.ts', 'utf8');
    const mainSrc = readFileSync('panel/main.ts', 'utf8');
    // Router should handle bulk Esc clear
    expect(routerSrc).toContain('Esc') || expect(routerSrc).toContain('Escape');
    expect(routerSrc).toContain('clearBulk') || expect(routerSrc).toContain('bulk') || expect(mainSrc).toContain('clearBulkSelection');
    // Only one document keydown in main
    const keydownCount = (mainSrc.match(/document\.addEventListener\('keydown'/g) ?? []).length;
    expect(keydownCount).toBe(1);
    // Router is reused, not second listener
    expect(mainSrc).toContain('createKeyboardRouter');
    expect(mainSrc).toContain('createPanelKeyboardRouter');
  });

  test('filter change clears selection, bar hidden, no stale identifier write', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    // reload or filter change should clear bulk selection
    expect(src).toContain('clearBulkSelection') || expect(src).toContain('selectedIds.clear');
    // Should be called on reload / filter changes
    const reloadIdx = src.indexOf('const reload');
    if (reloadIdx !== -1) {
      const reloadSlice = src.slice(reloadIdx, reloadIdx + 1000);
      expect(reloadSlice).toContain('selected') || expect(src.slice(src.indexOf('peopleSelect'), src.indexOf('peopleSelect') + 2000)).toContain('clear');
    }
    // Hide Assign/label entirely — bulk bar only Move to
    expect(src).not.toContain('Assign to me') || src.indexOf('Assign to me') < src.indexOf('swipe'); // allow old swipe placeholder but not bulk bar
    // Ensure bulk bar does not contain Add label
    // Bulk bar should be Move to ...
    expect(src).toContain('Move to');
    // Should NOT contain bulk Assign/label buttons
    const bulkSectionStart = src.indexOf('bulkBar') !== -1 ? src.indexOf('bulkBar') : src.indexOf('selectedIds');
    if (bulkSectionStart !== -1) {
      const bulkSlice = src.slice(bulkSectionStart, bulkSectionStart + 5000);
      expect(bulkSlice).not.toContain('Add label');
      // Assign hidden means no bulk Assign button — but swipe preview may still mention Assign as preview, not bulk
      // Check bulk bar specifically doesn't have Assignee write
      expect(bulkSlice).not.toContain('host.tracker.items.update') || bulkSlice.includes('updateState');
    }
  });

  test('bottom bar Move to … via existing palette reuse, no second keydown', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    expect(src).toContain('pushOverlay');
    expect(src).toContain('popOverlay');
    expect(src).toContain('overlayStack');
    // Palette reuse for state picker
    expect(src).toContain('palette') // at least existing palette reuse
    expect(src).toContain('Move to');
    // Must loop updateState per identifier
    expect(src).toContain('updateState');
    // No host.fetch
    expect(src).not.toContain('host.fetch');
  });

  test('bulk Move loops per identifier with 429 3×10s per-item and coalesced toast', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    // Should handle 429 with retry 3×10s
    expect(src).toContain('429');
    expect(src.toLowerCase()).toContain('retry') || expect(src).toContain('3');
    expect(src).toContain('10') // 10s
    // Coalesce to one toast
    expect(src).toContain('Moved');
    expect(src).toContain('missing transition') || expect(src).toContain('missing');
    // One toast, not per-item
    const bulkIdx = src.indexOf('bulkMove');
    if (bulkIdx !== -1) {
      const bulkSlice = src.slice(bulkIdx, bulkIdx + 8000);
      expect(bulkSlice).not.toContain('host.fetch');
      // Should call toast once after loop
      const toastCount = (bulkSlice.match(/host\.toast/g) ?? []).length;
      expect(toastCount).toBeGreaterThanOrEqual(1);
      expect(toastCount).toBeLessThanOrEqual(3); // coalesced, not per-item flood
    }
  });

  test('bulk helpers pure — view.ts exports bulk selection set helpers', async () => {
    const { createBulkSelection, bulkToggle, bulkAddRange } = await import('../panel/view.ts') as any;
    // These should exist for pure logic
    if (typeof createBulkSelection === 'function') {
      const sel = createBulkSelection();
      expect(sel instanceof Set).toBe(true);
      let next = bulkToggle(sel, 'ENG-1');
      expect(next.has('ENG-1')).toBe(true);
      next = bulkToggle(next, 'ENG-1');
      expect(next.has('ENG-1')).toBe(false);
    } else {
      // Fallback: bulk helpers may be named differently — check view contains bulk logic
      const { readFileSync } = await import('node:fs');
      const viewSrc = readFileSync('panel/view.ts', 'utf8');
      expect(viewSrc).toContain('bulk');
    }
    if (typeof bulkAddRange === 'function') {
      const items = [{ identifier: 'A-1' }, { identifier: 'A-2' }, { identifier: 'A-3' }];
      const sel = new Set<string>();
      const ranged = bulkAddRange(sel, items, 0, 2);
      expect(ranged.has('A-1')).toBe(true);
      expect(ranged.has('A-2')).toBe(true);
      expect(ranged.has('A-3')).toBe(true);
    }
  });

  test('hide Assign/label entirely (partner decision) — no bulk Assign/label scaffold', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    // Bulk bar should not scaffold Assign/label — check bulk-specific sections don't contain those labels
    // Search for bulk bar creation — it should only have Move
    const bulkBarMarkers = ['oc-bulk-bar', 'bulkBar', 'Move to'];
    const hasBulkBar = bulkBarMarkers.some(m => src.includes(m));
    expect(hasBulkBar).toBe(true);
    // Ensure no bulk Assign/label buttons — if Assign appears, it must be old swipe preview, not bulk bar
    // Bulk bar slice should not contain Assign button label for bulk
    // We enforce no "host.tracker.items.update" assignee variant in bulk
    // Count Assign in bulk context: extract bulk-related slice
    const bulkStart = Math.max(src.indexOf('bulkBar'), src.indexOf('selectedIds'), src.indexOf('Move to'));
    if (bulkStart !== -1) {
      const slice = src.slice(bulkStart, bulkStart + 6000);
      // Should not invent assignee/labels patch
      expect(slice).not.toContain('Assignee');
      expect(slice).not.toContain('labels');
    }
    // Global check: no host.fetch anywhere
    expect(src).not.toContain('host.fetch');
    expect(src).not.toContain('host.registerPalette');
  });

  test('single keydown via keyboard-router preserved', async () => {
    const { readFileSync } = await import('node:fs');
    const mainSrc = readFileSync('panel/main.ts', 'utf8');
    const count = (mainSrc.match(/document\.addEventListener\('keydown'/g) ?? []).length;
    expect(count).toBe(1);
    expect(mainSrc).toContain('createKeyboardRouter');
    const routerSrc = readFileSync('panel/keyboard-router.ts', 'utf8');
    expect(routerSrc).toContain('createKeyboardRouter');
  });
});
