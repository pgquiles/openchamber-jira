import {readFileSync} from 'node:fs';
const index = readFileSync('site/index.html','utf8');
test('screenshotsIntroMentionsNewHelpers', () => {
  expect(index).toContain('autocomplete');
  expect(index).toContain('branch hint');
  expect(index).toContain('Summarize to chat');
});
test('railPanelCaptionMentionsHelpers', () => {
  expect(index).toContain('Your plate, beside the chat');
  // cap 01 body must mention at least two of the new helpers
  expect(index).toContain('pasted-key chips');
  expect(index).toContain('branch hint');
  expect(index).toContain('Summarize to chat');
});
test('docsRailPanelStaysSynced', () => {
  const docs = readFileSync('site/docs.html','utf8');
  expect(docs).toContain('chips pasted keys');
  expect(docs).toContain('Quick-filter presets');
  expect(docs).toContain('Start work');
});
test('roadmapMentions071', () => {
  expect(index).toContain('quick filters');
  expect(index).toContain('Start work');
});
test('liveVerificationRecordsDeferral', () => {
  const md = readFileSync('docs/live-verification.md','utf8');
  expect(md).toContain('0.7.1');
  expect(md).toContain('caption refresh');
  expect(md).toContain('live 2880×1800 recapture deferred');
});
