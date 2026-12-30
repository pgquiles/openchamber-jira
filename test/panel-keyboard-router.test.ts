import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createKeyboardRouter } from '../panel/keyboard-router.ts';
import { filterPaletteItems, nextFocusedIndex, paletteItems } from '../panel/view.ts';

let happyWindow: any = null;
async function getHappyWindow(): Promise<any> {
  if (happyWindow) return happyWindow;
  const { Window } = await import('happy-dom');
  happyWindow = new Window({ url: 'http://localhost/' });
  // expose document globals for router's Tab handling (document.activeElement etc)
  (globalThis as any).document = happyWindow.document;
  return happyWindow;
}

// Integration test for the real keyboard router factory (Finding 1).
// Imports the actual wiring from panel/keyboard-router.ts (re-exported from
// panel/main.ts) instead of exercising a parallel replica. Covers lightbox
// prioritization, palette Tab cycling, and palette filtering branching that
// the previous harness replica missed.

type StubState = {
  focusedIndex: number;
  paletteOpen: boolean;
  paletteFilter: string;
  paletteSelectedIndex: number;
  lightboxOpen: boolean;
  items: Array<{ identifier: string }>;
  detailVisible: boolean;
  connected: boolean;
  selected: { identifier: string; url?: string } | null;
  log: string[];
};

function makeRouterHarness(overrides: Partial<StubState> = {}) {
  const state: StubState = {
    focusedIndex: -1,
    paletteOpen: false,
    paletteFilter: '',
    paletteSelectedIndex: 0,
    lightboxOpen: false,
    items: [{ identifier: 'OCT-1' }, { identifier: 'OCT-2' }, { identifier: 'OCT-3' }],
    detailVisible: false,
    connected: true,
    selected: null,
    log: [],
    ...overrides,
  };

  let paintListCalled = 0;
  const deps: Parameters<typeof createKeyboardRouter>[0] = {
    getItems: () => state.items,
    getFocusedIndex: () => state.focusedIndex,
    setFocusedIndex: (n) => { state.focusedIndex = n; },
    getPaletteOpen: () => state.paletteOpen,
    getLightboxOpen: () => state.lightboxOpen,
    getPaletteFilter: () => state.paletteFilter,
    getPaletteItems: () => paletteItems(),
    getPaletteSelectedIndex: () => state.paletteSelectedIndex,
    setPaletteSelectedIndex: (n) => { state.paletteSelectedIndex = n; },
    getSelected: () => state.selected,
    getDetailVisible: () => state.detailVisible,
    getConnected: () => state.connected,
    isInputTarget: (t) => {
      if (!t || typeof (t as any).tagName !== 'string') return false;
      const tag = (t as HTMLElement).tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || (t as HTMLElement).isContentEditable;
    },
    getSearchInput: () => null,
    focusSearch: () => { state.log.push('focusSearch'); },
    getListEl: () => null,
    getDetailFocusables: () => [],
    openPalette: () => { state.paletteOpen = true; state.log.push('openPalette'); },
    closePalette: (rf) => { state.paletteOpen = false; state.log.push(`closePalette:${rf}`); },
    closeLightbox: (rf) => { state.lightboxOpen = false; state.log.push(`closeLightbox:${rf}`); },
    closeDetail: () => { state.log.push('closeDetail'); },
    renderPalette: () => { state.log.push('renderPalette'); },
    executePaletteAction: (id) => { state.log.push(`execute:${id}`); },
    paintList: () => { paintListCalled++; state.log.push('paintList'); },
    selectItem: (id) => { state.log.push(`selectItem:${id}`); },
    openIssue: () => { state.log.push('openIssue'); },
    copyBranch: () => { state.log.push('copyBranch'); },
    startWork: () => { state.log.push('startWork'); },
  };

  const router = createKeyboardRouter(deps);
  const dispatch = (key: string, opts: Partial<KeyboardEventInit> = {}) => {
    const win = happyWindow ?? globalThis as any;
    const KE = win.KeyboardEvent ?? (globalThis as any).KeyboardEvent;
    if (!KE) throw new Error('KeyboardEvent not available — call getHappyWindow first');
    const ev = new KE('keydown', { key, bubbles: true, cancelable: true, ...opts });
    router(ev as unknown as KeyboardEvent);
    return ev;
  };

  return { state, deps, router, dispatch, getPaintCount: () => paintListCalled };
}

describe('panel keyboard-router — real wiring (Finding 1)', () => {
  test('happy-dom available', async () => {
    const w = await getHappyWindow();
    expect(w).toBeDefined();
    expect(typeof w.KeyboardEvent).toBe('function');
  });

  test('ArrowDown/Up moves selection via factory and clamps', async () => {
    await getHappyWindow();
    const h = makeRouterHarness();
    h.dispatch('ArrowDown');
    expect(h.state.focusedIndex).toBe(0);
    h.dispatch('ArrowDown');
    expect(h.state.focusedIndex).toBe(1);
    h.dispatch('ArrowUp');
    expect(h.state.focusedIndex).toBe(0);
    // clamp at end
    h.dispatch('ArrowDown');
    h.dispatch('ArrowDown');
    h.dispatch('ArrowDown');
    expect(h.state.focusedIndex).toBe(2);
    // clamp at start
    h.dispatch('ArrowUp');
    h.dispatch('ArrowUp');
    h.dispatch('ArrowUp');
    h.dispatch('ArrowUp');
    expect(h.state.focusedIndex).toBe(0);
  });

  test('Arrow does not throw when items=[]', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ items: [] });
    expect(() => h.dispatch('ArrowDown')).not.toThrow();
    expect(h.state.focusedIndex).toBe(-1);
    expect(() => h.dispatch('ArrowUp')).not.toThrow();
  });

  test('Enter peeks focused item', async () => {
    await getHappyWindow();
    const h = makeRouterHarness();
    h.dispatch('ArrowDown'); // OCT-1
    h.dispatch('ArrowDown'); // OCT-2
    expect(h.state.focusedIndex).toBe(1);
    h.dispatch('Enter');
    expect(h.state.log).toContain('selectItem:OCT-2');
  });

  test('Home/End jumps to first/last', async () => {
    await getHappyWindow();
    const h = makeRouterHarness();
    h.dispatch('End');
    expect(h.state.focusedIndex).toBe(2);
    h.dispatch('Home');
    expect(h.state.focusedIndex).toBe(0);
    expect(h.state.log.filter(l => l === 'paintList').length).toBeGreaterThanOrEqual(2);
  });

  test('lightbox prioritization — Esc closes lightbox before palette/detail', async () => {
    await getHappyWindow();
    // When lightbox is open, Esc must close lightbox, not palette or detail.
    const h = makeRouterHarness({ lightboxOpen: true, paletteOpen: true, detailVisible: true });
    h.dispatch('Escape');
    expect(h.state.log).toContain('closeLightbox:true');
    expect(h.state.log).not.toContain('closePalette:true');
    expect(h.state.log).not.toContain('closeDetail');
    expect(h.state.lightboxOpen).toBe(false);
  });

  test('lightbox blocks other keys', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ lightboxOpen: true });
    h.dispatch('ArrowDown');
    expect(h.state.focusedIndex).toBe(-1); // not moved
    expect(h.state.log).not.toContain('paintList');
    h.dispatch('/');
    expect(h.state.paletteOpen).toBe(false);
  });

  test('palette Tab cycles rows, Shift+Tab reverses', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ paletteOpen: true });
    const all = paletteItems();
    expect(all.length).toBeGreaterThan(2);
    const firstIdx = h.state.paletteSelectedIndex;
    h.dispatch('Tab');
    expect(h.state.paletteSelectedIndex).toBe(1);
    expect(h.state.log).toContain('renderPalette');
    h.dispatch('Tab', { shiftKey: true });
    expect(h.state.paletteSelectedIndex).toBe(firstIdx);
  });

  test('palette Tab with empty filtered closes palette', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ paletteOpen: true, paletteFilter: 'zzz-no-match-999' });
    // filtered is empty, Tab should close palette
    h.dispatch('Tab');
    expect(h.state.log).toContain('closePalette:true');
    expect(h.state.paletteOpen).toBe(false);
  });

  test('palette ArrowDown/Up cycles within filtered', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ paletteOpen: true });
    const before = h.state.paletteSelectedIndex;
    h.dispatch('ArrowDown');
    expect(h.state.paletteSelectedIndex).toBe(before + 1);
    h.dispatch('ArrowUp');
    expect(h.state.paletteSelectedIndex).toBe(before);
  });

  test('palette Escape closes palette and focuses search', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ paletteOpen: true });
    h.dispatch('Escape');
    expect(h.state.paletteOpen).toBe(false);
    expect(h.state.log).toContain('closePalette:true');
  });

  test('Ctrl/Cmd+Shift shortcuts preserved with altKey guard', async () => {
    await getHappyWindow();
    const h = makeRouterHarness({ detailVisible: true, selected: { identifier: 'OCT-1', url: 'https://example.atlassian.net/browse/OCT-1' } });
    h.dispatch('o', { ctrlKey: true, shiftKey: true });
    expect(h.state.log).toContain('openIssue');
    h.dispatch('c', { metaKey: true, shiftKey: true });
    expect(h.state.log).toContain('copyBranch');
    // altKey must block navigation
    const h2 = makeRouterHarness();
    const before = h2.state.focusedIndex;
    h2.dispatch('ArrowDown', { altKey: true });
    expect(h2.state.focusedIndex).toBe(before);
  });

  test('factory is exported from panel/main.ts (re-export)', () => {
    // Avoid importing panel/main.ts (needs host/window); check via file content
    const src = readFileSync('panel/main.ts', 'utf8');
    expect(src).toContain('export { createKeyboardRouter }');
    expect(src).toContain('createPanelKeyboardRouter');
    const routerSrc = readFileSync('panel/keyboard-router.ts', 'utf8');
    expect(routerSrc).toContain('export const createKeyboardRouter');
  });

  test('nextFocusedIndex and filterPaletteItems pure helpers still hold', () => {
    expect(nextFocusedIndex(-1, 1, 3)).toBe(0);
    expect(nextFocusedIndex(2, 1, 3)).toBe(2);
    const all = paletteItems();
    expect(filterPaletteItems('link', all).some(i => i.id === 'linkToChat')).toBe(true);
    expect(filterPaletteItems('ink', all).some(i => i.id === 'linkToChat')).toBe(false);
  });
});
