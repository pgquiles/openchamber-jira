import { describe, expect, test } from 'bun:test';

import lock from '../package-lock.json';
import manifest from '../package.json';

// OpenChamber reads the tracker contribution from this file. A wrong key does
// not fail the build: it silently hides UI (the account switcher, project
// mapping, session comments), so pin what the extension relies on.

const tracker = manifest.openchamber.contributes.tracker;

describe('the tracker manifest', () => {
  test('declares the panel page the rail tab opens', () => {
    const panel = manifest.openchamber.contributes.panel;
    expect(panel.id).toBe('jira-tracker');
    expect(panel.entry).toBe('panel/index.html');
  });

  test('declares the capabilities the host gates UI on', () => {
    expect(tracker.capabilities).toMatchObject({
      multipleAccounts: true,
      stateUpdate: true,
      children: true,
      labels: true,
      priority: true,
      fields: true,
      projectMapping: true,
      sessionComments: true,
      comments: true,
      filters: { people: true, priority: true, saved: true },
    });
  });

  // 2.10.0 is the first release that keys an extension account by site. Below
  // it the host verifies a second site's credential against the connected site,
  // which can connect an account to the wrong site instead of refusing it.
  test('requires the first OpenChamber release that keeps a site per account', () => {
    expect(manifest.openchamber.engines.openchamber).toBe('>=2.10.0');
  });

  test('keeps the package and lock versions together', () => {
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages[''].version).toBe(manifest.version);
  });
});
