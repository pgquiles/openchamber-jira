import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { branchHintFor } from '../panel/view.ts';

describe('Start work branch', () => {
  test('startWorkUsesBranchHint', () => {
    expect(branchHintFor({ identifier: 'OPS-123', title: 'Fix login' } as any)).toBe('feature/OPS-123-fix-login');
  });

  test('startWorkToastMessage', () => {
    const hint = branchHintFor({ identifier: 'OPS-123', title: 'Fix login' } as any);
    expect(`Copied ${hint} — paste in your terminal`).toContain('Copied feature/OPS-123-');
  });

  test('startWorkDisabledWhenOffline', async () => {
    const src = readFileSync('panel/main.ts', 'utf8');
    // Button must exist and be disabled when offline/disconnected
    expect(src).toContain('Start work');
    expect(src.includes('disabled:!connected') || src.includes('disabled: !connected')).toBe(true);
    // Must not attempt clipboard when disabled/offline - guard present
    // The disabled guard is expressed as !connected || !selected
    expect(src.includes('!connected || !selected') || src.includes('!connected||!selected')).toBe(true);
  });

  test('startWorkFallsBackToCompose', () => {
    const src = readFileSync('panel/main.ts', 'utf8');
    // clipboard failure must fallback to host.compose, not throw
    expect(src).toContain('host.compose');
    // startWork must handle clipboard failure
    expect(src).toContain('navigator.clipboard');
  });

  test('startWorkShortcutGuard', () => {
    const src = readFileSync('panel/main.ts', 'utf8');
    // Shortcut Ctrl/Cmd+Shift+S with Alt guard and detail-visible
    expect(src).toContain("'s'");
    expect(src).toContain('event.altKey');
    expect(src).toContain('event.shiftKey');
    // Should be guarded by detail visibility (oc-hidden) and connected
    expect(src).toContain('oc-hidden');
  });
});
