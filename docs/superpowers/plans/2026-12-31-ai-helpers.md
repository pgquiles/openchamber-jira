# AI helpers — Explain + Commit/PR message Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship #93 Explain/Q&A + #95 Commit/PR message as local-only AI helpers — host.compose only, peek/detail buttons, site/docs honest.

**Architecture:** Panel-native: reuse `summarizeForChat(item)` (truncated 800k + 65k×3, 950k cap) + `branchHintFor(item)` slug, `host.compose({text, mode:'append'})` + `host.toast`, single `createKeyboardRouter` + `overlayStack` (no second keydown), 2MB host budget respected, token never leaves proxy.

**Tech Stack:** TypeScript 7, Bun, @openchamber/sdk 2.12.x (`host.tracker/host.compose/host.toast`), happy-dom harness, `panel/view.ts` pure helpers.

**Spec:** GH #93 `Explain issue / Q&A in chat` + GH #95 `Commit/PR message from issue key` (proposals §3.3/§3.5 #2 parent, references #67 summarize, #71 branch hint, #55 open fallback)

## Global Constraints

* `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.12.0` (no bump this wave), `sdk 2.10.2`, no `package.json` version bump.
* `host.tracker`/`host.compose`/`host.toast`/`host.openUrl` only — no `host.registerPalette`/`host.fetch`, no raw JQL passthrough, no `attachments.upload`.
* Service `service/main.ts:54` pinned proxy + `instanceHandleCache`; no token leak via `host.tracker`; writes only via `host.compose` + clipboard.
* Single `document.addEventListener('keydown')` via `panel/keyboard-router.ts` — reuse `pushOverlay`/`overlayStack`, preserve `Ctrl/Cmd+Shift+O/C/S` + `altKey` guard.
* `npm run verify` (typecheck + `bun test` + `check-guest`) green; `host.storage` missing/quota → in-memory without throw; `document.hidden` + 429 degrade without throw.

## Review Focus

* Paste `ENG-123` when clipboard write denied — expect fallback chip + toast, no throw, issue still attachable.
* Explain with 2MB+ issue (long description + 100 comments) — expect truncated `summarizeForChat` 950k cap, host.compose text ≤2MB, no token in payload.
* Commit/PR copy when Jira `summary` empty or `url` missing — expect `ENG-123: (no summary)` fallback, no `undefined` in message.
* Host `host.compose` missing on old OpenChamber (<2.10) — expect chip fallback + toast, no error thrown.
* Q&A question with XSS `"<script>"` — expect `summarizeForChat` escaped, `host.compose` text preserves but does not execute.

---

### Task 1: #93 Explain issue / Q&A in chat

**Files:**
- Modify: `panel/view.ts`
- Modify: `panel/main.ts`
- Modify: `panel/keyboard-router.ts`
- Modify: `site/index.html`
- Modify: `site/docs.html`
- Modify: `README.md`
- Test: `test/panel-explain.test.ts`

**Interfaces:**
- Consumes: `summarizeForChat(item): string` (description + 3 newest comments, truncated 950k), `host.compose`, `host.toast`, `host.tracker.get`.
- Produces: `formatExplainPrompt(item, question: string): string` → `About ENG-123: <summarize>\n\nQ: <question>` (pure), `askAboutIssue(item, question?)` for T2 reuse.

- [ ] **Step 1: Write failing test for Explain/Q&A**

```ts
test('explain formats prompt and calls host.compose', async () => {
  const { formatExplainPrompt } = await import('../panel/view.ts');
  expect(formatExplainPrompt({key:'ENG-123', summary:'Fix crash'}, 'what blocks this?')).toContain('About ENG-123:');
  expect(formatExplainPrompt({key:'ENG-123', summary:'Fix crash'}, 'what blocks this?')).toContain('Q: what blocks this?');
});
test('askAboutIssue truncates to 950k and respects 2MB host budget', async () => { /* mount peek, click Ask → host.compose text length ≤2_000_000 */ })
```

- [ ] **Step 2: Run test — expect fail**

Run: `bun test test/panel-explain.test.ts -v`
Expected: FAIL `formatExplainPrompt not exported`

- [ ] **Step 3: Implement `formatExplainPrompt` in `panel/view.ts`**

Export `formatExplainPrompt(item:{key:string, summary:string, url:string}, question:string): string` — calls `summarizeForChat(item)` (reuse existing, truncated 800k + 65k×3, 950k cap), returns ``About ${key}: ${summarize}\n\nQ: ${question.trim() || 'Explain this issue'}\n\nIssue: ${key} ${url}``. Pure, no host call, escapes no HTML (plain text). Caps total at 2MB (slice if >2_000_000).

- [ ] **Step 4: Implement Ask wiring in `panel/main.ts`**

Reuse single `createKeyboardRouter`: add `Ask about issue` button to peek/detail (next to Summarize #67), opens prompt `host.compose` with `formatExplainPrompt` + cite key, fallback to chip + toast `Copied for chat` when `host.compose` missing (check `typeof host.compose === 'function'`). Preserve `Ctrl/Cmd+Shift+O/C/S`. No second keydown.

- [ ] **Step 5: Update docs for Explain**

`site/index.html`: Feature 18 Explain card + Limits Q&A row; `site/docs.html`: Explain Q&A section + Limits row; `README.md`: Explain bullet with #93 link.

- [ ] **Step 6: Run tests — expect pass**

Run: `bun test test/panel-explain.test.ts -v`
Expected: PASS (prompt format, truncate, compose called, fallback toast, no token leak).

- [ ] **Step 7: Verify**

Run: `npm run verify`
Expected: PASS (360+ pass)

- [ ] **Step 8: Commit**

```bash
git add panel/view.ts panel/main.ts panel/keyboard-router.ts site/index.html site/docs.html README.md test/panel-explain.test.ts
git commit -m "feat(panel,site): explain Q&A in chat (#93) — ask about issue via host.compose"
```

### Task 2: #95 Commit/PR message from issue key

**Files:**
- Modify: `panel/view.ts`
- Modify: `panel/main.ts`
- Modify: `site/index.html`
- Modify: `site/docs.html`
- Modify: `README.md`
- Test: `test/panel-commit.test.ts`

**Interfaces:**
- Consumes: `formatExplainPrompt`/`summarizeForChat`/`branchHintFor`/`branchSlugOf` from T1, `host.compose`, `navigator.clipboard`, `host.toast`.
- Produces: `formatCommitMessage(item): string`, `formatPrDescription(item): string` (pure).

- [ ] **Step 1: Write failing test for commit/PR helpers**

```ts
test('commit message copies key: summary + issue url', async () => {
  const { formatCommitMessage } = await import('../panel/view.ts');
  expect(formatCommitMessage({key:'ENG-123', summary:'Fix crash', url:'https://acme.atlassian.net/browse/ENG-123'})).toBe('ENG-123: Fix crash\n\nIssue: ENG-123 https://acme.atlassian.net/browse/ENG-123');
});
test('pr description inserts via host.compose with truncated summarize', async () => { /* click Insert PR → host.compose text contains summary + 3 comments ≤950k */ })
```

- [ ] **Step 2: Run test — expect fail**

Run: `bun test test/panel-commit.test.ts -v`
Expected: FAIL `formatCommitMessage not exported`

- [ ] **Step 3: Implement `formatCommitMessage` + `formatPrDescription` in `panel/view.ts`**

Export `formatCommitMessage(item): string` → ``${key}: ${summary || '(no summary)'}\n\nIssue: ${key} ${url}`` with slug truncated as `branchSlugOf` (lowercase, 40 chars). Export `formatPrDescription(item): string` → `summary + "\n\n" + summarizeForChat(item)` truncated 950k cap, pure.

- [ ] **Step 4: Implement commit/PR wiring in `panel/main.ts`**

Reuse same `createKeyboardRouter`/`overlayStack`: add `Copy commit message` (clipboard.writeText + `navigator.clipboard` fallback to `host.toast`, 44px target) + `Insert PR description` (host.compose with `formatPrDescription`, fallback chip+toast). Works desktop+web (host tab vs browser fallback as #55 Open issue). No `host.fetch`.

- [ ] **Step 5: Update docs for commit/PR**

`site/index.html`: Feature 19 Commit/PR card; `site/docs.html`: Commit/PR section; `README.md`: Commit/PR bullets with #95 link.

- [ ] **Step 6: Run tests — expect pass**

Run: `bun test test/panel-commit.test.ts -v`
Expected: PASS (commit format, PR truncate, clipboard fallback, host.compose, no new scopes).

- [ ] **Step 7: Verify**

Run: `npm run verify`
Expected: PASS (361+ pass)

- [ ] **Step 8: Commit**

```bash
git add panel/view.ts panel/main.ts site/index.html site/docs.html README.md test/panel-commit.test.ts
git commit -m "feat(panel,site): commit/PR message from issue (#95) — copy + insert via host.compose"
```
