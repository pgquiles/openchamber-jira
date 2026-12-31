import {readFileSync} from 'node:fs';
const index = readFileSync('site/index.html','utf8');
test('screenshotsIntroIsConcise', () => {
  expect(index).toContain('Screenshots from OpenChamber');
  expect(index).not.toContain('pgquiles.atlassian.net');
  expect(index).not.toContain('1440×900@2×');
  expect(index).not.toContain('CDP');
});
test('railPanelCaptionIsConcise', () => {
  expect(index).toContain('Your plate, beside the chat');
  expect(index).not.toContain('pasted-key chips');
  expect(index).not.toContain('host.compose');
  expect(index).not.toContain('host.storage');
});
test('featuresAreEightHighLevel', () => {
  expect(index).toContain('Eight ways it removes');
  const count = (index.match(/class="feature"/g) || []).length;
  expect(count).toBe(8);
});
test('roadmapIsConcise', () => {
  expect(index).toContain('0.11.0</strong> is current');
  expect(index).not.toContain('quick filters');
});
test('liveVerificationRecordsDeferral', () => {
  const md = readFileSync('docs/live-verification.md','utf8');
  expect(md).toContain('0.7.1');
  expect(md).toContain('caption refresh');
  expect(md).toContain('live 2880×1800 recapture deferred');
});
