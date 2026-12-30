import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// Task 1 Step 1: manifest phone opt-in + viewport + isPhoneLayout + offlineQueueKey
describe('phone layout gate (#96)', () => {
  test('manifest phone opt-in + viewport + isPhoneLayout + offlineQueueKey', async () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.openchamber.contributes.panel.mobile ?? pkg.openchamber.contributes.panel.phone).toBeTruthy();
    const html = readFileSync('panel/index.html', 'utf8');
    expect(html).toContain('meta name="viewport"');
    const { isPhoneLayout, offlineQueueKey } = await import('../panel/view.ts');
    expect(typeof isPhoneLayout()).toBe('boolean');
    expect(offlineQueueKey('bob')).toBe('jira:offline-queue:bob');
  });
});
