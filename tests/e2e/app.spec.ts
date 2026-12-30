import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type ConsoleMessage, type Locator, type Page } from '@playwright/test';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..', '..');
const SAMPLE_CSV_PATH = path.join(REPO_ROOT, 'examples', 'ielts-sample.csv');
const PKG_VERSION = JSON.parse(
  await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'),
).version as string;
const EXPECTED_APP_VERSION = `v${PKG_VERSION}`;

interface ErrorTracker {
  consoleErrors: string[];
  pageErrors: string[];
  allowNetworkErrorUrls: string[];
}

function attachErrorTracker(page: Page): ErrorTracker {
  const tracker: ErrorTracker = {
    consoleErrors: [],
    pageErrors: [],
    allowNetworkErrorUrls: [],
  };

  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const locationUrl = msg.location().url ?? '';
    const isExpectedNegativeNetwork = tracker.allowNetworkErrorUrls.some(
      (prefix) => locationUrl.startsWith(prefix) || text.includes(prefix),
    );
    if (isExpectedNegativeNetwork) return;
    tracker.consoleErrors.push(`${text}${locationUrl ? ` (${locationUrl})` : ''}`);
  });

  page.on('pageerror', (err: Error) => {
    tracker.pageErrors.push(err.message || String(err));
  });

  return tracker;
}

function assertZeroErrors(tracker: ErrorTracker): void {
  expect(tracker.pageErrors, `Unexpected pageerror(s): ${tracker.pageErrors.join(' | ')}`).toEqual([]);
  expect(
    tracker.consoleErrors,
    `Unexpected console.error(s): ${tracker.consoleErrors.join(' | ')}`,
  ).toEqual([]);
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${contextLabel}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertInsideViewport(
  page: Page,
  locator: Locator,
  label: string,
): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport, 'Viewport should be defined').not.toBeNull();
  const box = await locator.boundingBox();
  expect(box, `Missing boundingBox for ${label}`).not.toBeNull();
  expect(box!.y, `${label} top should be >= 0`).toBeGreaterThanOrEqual(-1);
  expect(
    box!.y + box!.height,
    `${label} pushed below viewport fold: bottom=${box!.y + box!.height} > ${viewport!.height}`,
  ).toBeLessThanOrEqual(viewport!.height + 1);
}

async function bootApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('bottom-nav')).toBeVisible();
  await expect(page.getByTestId('today-study-page')).toBeVisible();
  await expect(page.getByTestId('study-card')).toBeVisible();
}

async function waitForCoreHydrated(
  page: Page,
  minChapters = 200,
  minWords = 4000,
): Promise<void> {
  // Wait for background ielts-core shard hydration (>= 200 chapters / >= 4,000 words)
  // to finish so counts & chapter directories are deterministic even after adding custom words.
  await expect
    .poll(
      async () => {
        const text = await page.getByTestId('chapters-seg-directory').innerText();
        const match = text.match(/(\d+)/);
        return match ? Number(match[1]) : 0;
      },
      { timeout: 20_000, message: `Expected chapters-seg-directory >= ${minChapters}` },
    )
    .toBeGreaterThanOrEqual(minChapters);

  await expect
    .poll(
      async () => {
        const text = await page.getByTestId('chapters-seg-words').innerText();
        const match = text.match(/(\d+)/);
        return match ? Number(match[1]) : 0;
      },
      { timeout: 20_000, message: `Expected chapters-seg-words >= ${minWords}` },
    )
    .toBeGreaterThanOrEqual(minWords);
}

async function openSettingsSection(
  page: Page,
  section: 'ai' | 'cloud' | 'data' | 'dev',
): Promise<void> {
  const toggle = page.getByTestId(`settings-accordion-${section}-toggle`);
  await expect(toggle).toBeVisible();
  const expanded = await toggle.getAttribute('aria-expanded');
  if (expanded !== 'true') {
    await toggle.click();
  }
}

test.describe('OpenDict V1 Dual-Viewport E2E Suite', () => {
  let tracker: ErrorTracker;

  test.beforeEach(async ({ page }) => {
    tracker = attachErrorTracker(page);
    // Stub external Youdao audio requests so offline/headless runs stay fast, deterministic,
    // and never emit spurious third-party network errors in console.
    await page.route('https://dict.youdao.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(0) }),
    );
  });

  test.afterEach(() => {
    assertZeroErrors(tracker);
  });

  test('1. cold start: Scheme A chapters directory (no horizontal strip), 200 chapters / 4,000 words hydrated, 5 bottom tabs >=44px tap targets, zero horizontal overflow', async ({
    page,
  }, testInfo) => {
    await bootApp(page);
    await assertNoHorizontalOverflow(page, 'today');

    const navTabs = [
      'nav-tab-today',
      'nav-tab-chapters',
      'nav-tab-wordbook',
      'nav-tab-studio',
      'nav-tab-settings',
    ] as const;

    // Verify every primary bottom nav tap target has height >= 44px
    for (const tabId of navTabs) {
      const tab = page.getByTestId(tabId);
      await expect(tab).toBeVisible();
      const box = await tab.boundingBox();
      expect(box, `Missing boundingBox for ${tabId}`).not.toBeNull();
      expect(box!.height, `${tabId} height should be >= 44px`).toBeGreaterThanOrEqual(44);
    }

    // Switch through all 5 tabs and verify layout + zero overflow on each
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId('nav-tab-chapters')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('chapters-page')).toBeVisible();
    // Scheme A permanently removed the horizontal-scrolling chapter card strip
    await expect(page.getByTestId('chapter-cards-strip')).toHaveCount(0);
    await expect(page.getByTestId('chapters-seg-directory')).toHaveAttribute('aria-pressed', 'true');
    await waitForCoreHydrated(page);
    for (let ch = 1; ch <= 5; ch += 1) {
      await expect(page.getByTestId(`chapter-row-${ch}`)).toBeVisible();
    }
    await assertNoHorizontalOverflow(page, 'chapters-directory');

    await page.getByTestId('chapters-seg-words').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 4000 词');
    await assertNoHorizontalOverflow(page, 'chapters-words');

    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId('nav-tab-wordbook')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('wordbook-page')).toBeVisible();
    await expect(page.getByTestId('wordbook-empty-state')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'wordbook');

    await page.getByTestId('nav-tab-studio').click();
    await expect(page.getByTestId('nav-tab-studio')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('tab-story')).toBeVisible();
    await expect(page.getByTestId('tab-plan')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio');

    await page.getByTestId('nav-tab-settings').click();
    await expect(page.getByTestId('nav-tab-settings')).toHaveAttribute('aria-current', 'page');
    await openSettingsSection(page, 'data');
    await expect(page.getByTestId('btn-export-json')).toBeVisible();
    await openSettingsSection(page, 'dev');
    await expect(page.getByTestId('btn-open-admin')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'settings');

    // Desktop-specific wide/mobile frame switcher smoke check
    if (testInfo.project.name === 'desktop') {
      await expect(page.getByTestId('header-layout-toggle')).toBeVisible();
      await page.getByTestId('layout-btn-wide').click();
      await assertNoHorizontalOverflow(page, 'settings-desktop-wide');
      await page.getByTestId('layout-btn-mobile').click();
      await assertNoHorizontalOverflow(page, 'settings-desktop-mobile');
    }

    await page.getByTestId('nav-tab-today').click();
    await expect(page.getByTestId('nav-tab-today')).toHaveAttribute('aria-current', 'page');
    await assertNoHorizontalOverflow(page, 'today-return');
  });

  test('2. two-stage learning & 9 attributes: Stage A study (wordbook + learned) persists, Stage B wordbook secondary tagging inline & focused review persists', async ({
    page,
  }) => {
    await bootApp(page);

    // Stage A must NOT render initial forgot/fuzzy/known buttons
    await expect(page.getByTestId('rate-forgot')).toHaveCount(0);
    await expect(page.getByTestId('rate-fuzzy')).toHaveCount(0);
    await expect(page.getByTestId('rate-known')).toHaveCount(0);

    // Stage A bottom action buttons meet >= 44px tap target and stay inside viewport
    for (const actionId of ['study-toggle-wordbook', 'study-mark-learned'] as const) {
      const btn = page.getByTestId(actionId);
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `Missing boundingBox for ${actionId}`).not.toBeNull();
      expect(box!.height, `${actionId} height should be >= 44px`).toBeGreaterThanOrEqual(44);
    }
    await assertInsideViewport(page, page.getByTestId('study-action-bar'), 'study-action-bar (initial)');

    // Word 1: reveal and assert all 9 word attributes render cleanly
    const word1 = (await page.getByTestId('study-headword').innerText()).trim();
    expect(word1.length).toBeGreaterThan(0);

    // UK/US pronunciation controls are present on card header
    await expect(page.getByTestId('audio-btn-uk')).toBeVisible();
    await expect(page.getByTestId('audio-btn-us')).toBeVisible();

    await expect(page.getByTestId('study-reveal-area')).toBeVisible();
    await page.getByTestId('study-reveal-area').click();
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();

    const attrsCard = page.getByTestId('word-attributes-card');
    await expect(attrsCard).toBeVisible();
    await expect(attrsCard.getByTestId('attr-letter-structure')).toBeVisible();
    await expect(attrsCard.getByTestId('frequency-badge')).toBeVisible();
    await expect(attrsCard.getByTestId('attr-meanings')).toBeVisible();
    await expect(attrsCard.getByTestId('attr-collocations')).toBeVisible();
    await expect(attrsCard.getByTestId('attr-examples')).toBeVisible();
    await expect(attrsCard.getByTestId('attr-derivatives')).toBeVisible();
    await expect(attrsCard.getByTestId('attr-ai-explanation')).toBeVisible();
    await expect(attrsCard.getByTestId('btn-toggle-ai-panel')).toBeVisible();

    // Still NO initial forgot/fuzzy/known buttons after reveal, and sticky Stage A dock remains in viewport
    await expect(page.getByTestId('rate-forgot')).toHaveCount(0);
    await expect(page.getByTestId('rate-fuzzy')).toHaveCount(0);
    await expect(page.getByTestId('rate-known')).toHaveCount(0);
    await assertInsideViewport(page, page.getByTestId('study-action-bar'), 'study-action-bar (after reveal)');
    await assertNoHorizontalOverflow(page, 'today-revealed');

    // Add Word 1 to wordbook + mark learned
    await page.getByTestId('study-toggle-wordbook').click();
    await expect(page.getByTestId('study-toggle-wordbook')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('study-toast')).toContainText('已加入生词本');
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(word1);

    // Word 2: add to wordbook + mark learned
    const word2 = (await page.getByTestId('study-headword').innerText()).trim();
    expect(word2).not.toBe(word1);
    await page.getByTestId('study-toggle-wordbook').click();
    await expect(page.getByTestId('study-toggle-wordbook')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(word2);

    // Word 3: add to wordbook + mark learned
    const word3 = (await page.getByTestId('study-headword').innerText()).trim();
    expect(word3).not.toBe(word2);
    await page.getByTestId('study-toggle-wordbook').click();
    await expect(page.getByTestId('study-toggle-wordbook')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(word3);

    // Reload and verify Stage A learned + wordbook persistence in IndexedDB
    await page.reload();
    await bootApp(page);
    await expect(page.getByTestId('today-progress-strip')).toContainText('已学 3 / 20');
    await expect(page.getByTestId('today-progress-strip')).toContainText('生词本 3');

    // Chapters progress row also persists Ch.1 3/20
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId('chapter-row-1')).toContainText('已学 3/20');
    await expect(page.getByTestId('chapter-row-1')).toContainText('学习中');

    // Stage B: Switch to Wordbook -> verify all 3 words listed as untagged initially
    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId('wordbook-list')).toBeVisible();
    await expect(page.getByTestId(`wordbook-item-${word1.toLowerCase()}`)).toBeVisible();
    await expect(page.getByTestId(`wordbook-item-${word2.toLowerCase()}`)).toBeVisible();
    await expect(page.getByTestId(`wordbook-item-${word3.toLowerCase()}`)).toBeVisible();
    await expect(page.getByTestId('wordbook-filter-untagged')).toContainText('3');

    // Inline secondary tagging: tag word1 as "模糊" (fuzzy)
    const inlineFuzzyBtn = page.getByTestId(`wordbook-retag-${word1.toLowerCase()}-fuzzy`);
    await inlineFuzzyBtn.click();
    await expect(inlineFuzzyBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('wordbook-filter-fuzzy')).toContainText('1');
    await expect(page.getByTestId('wordbook-filter-untagged')).toContainText('2');

    // Focused review mode on the remaining 2 untagged words -> tag one "忘记" (forgot) and one "认识" (known)
    await page.getByTestId('wordbook-filter-untagged').click();
    await page.getByTestId('btn-start-wordbook-review').click();
    await expect(page.getByTestId('wordbook-review-session')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'wordbook-review');

    // Verify focused review secondary rating dock tap targets >= 44px and visible in viewport after reveal
    for (const rateId of ['rate-forgot', 'rate-fuzzy', 'rate-known'] as const) {
      const box = await page.getByTestId(rateId).boundingBox();
      expect(box, `Missing boundingBox for ${rateId}`).not.toBeNull();
      expect(box!.height, `${rateId} height should be >= 44px`).toBeGreaterThanOrEqual(44);
    }

    const reviewWordA = (await page.getByTestId('wordbook-review-headword').innerText()).trim();
    await page.getByTestId('wordbook-review-reveal').click();
    await expect(page.getByTestId('word-attributes-card')).toBeVisible();
    await assertInsideViewport(
      page,
      page.getByTestId('wordbook-rating-bar'),
      'wordbook-rating-bar (after reveal)',
    );

    await page.getByTestId('rate-forgot').click();
    await expect(page.getByTestId('wordbook-review-toast')).toContainText('本轮队尾再考一次');
    await expect(page.getByTestId('wordbook-review-headword')).not.toHaveText(reviewWordA);

    await page.getByTestId('wordbook-review-reveal').click();
    await page.getByTestId('rate-known').click();

    await page.getByTestId('btn-exit-wordbook-review').click();
    await expect(page.getByTestId('wordbook-page')).toBeVisible();
    await page.getByTestId('wordbook-filter-all').click();
    await expect(page.getByTestId('wordbook-filter-forgot')).toContainText('1');
    await expect(page.getByTestId('wordbook-filter-fuzzy')).toContainText('1');
    await expect(page.getByTestId('wordbook-filter-known')).toContainText('1');

    // Reload browser and confirm all Stage B secondary tags persisted across reload
    await page.reload();
    await bootApp(page);
    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId('wordbook-filter-all')).toContainText('3');
    await expect(page.getByTestId('wordbook-filter-forgot')).toContainText('1');
    await expect(page.getByTestId('wordbook-filter-fuzzy')).toContainText('1');
    await expect(page.getByTestId('wordbook-filter-known')).toContainText('1');
    await expect(page.getByTestId(`wordbook-retag-${word1.toLowerCase()}-fuzzy`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('3. chapters: 20-word chapters, Low/Medium/High frequency + POS (vt./vi.) + Topic filters, detail sheet gates secondary tagging on inWordbook', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-chapters').click();
    await waitForCoreHydrated(page);
    await expect(page.getByTestId('chapter-cards-strip')).toHaveCount(0);

    // Verify 20-word chapters in Scheme A vertical directory
    for (let ch = 1; ch <= 5; ch += 1) {
      await expect(page.getByTestId(`chapter-row-${ch}`)).toContainText('/20');
    }

    // Switch to All Words segment for frequency, POS, and topic filters
    await page.getByTestId('chapters-seg-words').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 4000 词');

    const getResultCount = async (): Promise<number> => {
      const text = await page.getByTestId('chapters-result-count').innerText();
      const match = text.match(/(\d+)/);
      return match ? Number(match[1]) : -1;
    };

    const totalCount = await getResultCount();
    expect(totalCount).toBe(4000);

    // Frequency filters: High / Medium / Low
    await page.getByTestId('filter-freq-high').click();
    const highCount = await getResultCount();
    expect(highCount).toBeGreaterThan(0);
    expect(highCount).toBeLessThan(totalCount);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('高频');

    await page.getByTestId('filter-freq-medium').click();
    const mediumCount = await getResultCount();
    expect(mediumCount).toBeGreaterThan(0);
    expect(mediumCount).toBeLessThan(totalCount);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('中频');

    await page.getByTestId('filter-freq-low').click();
    const lowCount = await getResultCount();
    expect(lowCount).toBeGreaterThan(0);
    expect(lowCount).toBeLessThan(totalCount);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('低频');
    expect(highCount + mediumCount + lowCount).toBe(totalCount);

    // Reset frequency back to all
    await page.getByTestId('filter-freq-all').click();
    expect(await getResultCount()).toBe(totalCount);

    // POS & Topic filters sit inside the collapsible drawer toggled by btn-toggle-filters
    await expect(page.getByTestId('chapters-filter-drawer')).toHaveCount(0);
    await page.getByTestId('btn-toggle-filters').click();
    await expect(page.getByTestId('chapters-filter-drawer')).toBeVisible();

    // POS filter: vt. and vi.
    await page.getByTestId('pos-filter-vt').click();
    const vtCount = await getResultCount();
    expect(vtCount).toBeGreaterThan(0);
    expect(vtCount).toBeLessThan(totalCount);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('vt.');

    await page.getByTestId('pos-filter-vi').click();
    const viCount = await getResultCount();
    expect(viCount).toBeGreaterThan(0);
    expect(viCount).toBeLessThan(totalCount);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('vi.');

    // Combine High-Freq + Topic (environment)
    await page.getByTestId('pos-filter-all').click();
    await page.getByTestId('filter-freq-high').click();
    await page.getByTestId('filter-topic').selectOption('environment');
    const envHighCount = await getResultCount();
    expect(envHighCount).toBeGreaterThan(0);
    expect(envHighCount).toBeLessThanOrEqual(highCount);

    // Open detail sheet for a word NOT in wordbook -> secondary tagging must be gated behind inWordbook
    await page.locator('[data-testid^="word-row-"]').first().click();
    const detailSheet = page.getByTestId('word-detail-sheet');
    await expect(detailSheet).toBeVisible();
    await expect(detailSheet.getByTestId('word-attributes-card')).toBeVisible();
    await expect(detailSheet.getByTestId('detail-add-wordbook-cta')).toBeVisible();
    await expect(detailSheet.getByTestId('detail-wordbook-rating-section')).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'chapters-detail-sheet');

    // Add to wordbook inside detail sheet -> secondary tagging unlocks immediately
    await detailSheet.getByTestId('detail-add-wordbook-cta').click();
    await expect(detailSheet.getByTestId('detail-wordbook-rating-section')).toBeVisible();
    await detailSheet.getByTestId('detail-rate-fuzzy').click();
    await expect(detailSheet.getByTestId('detail-rate-fuzzy')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('detail-close-btn').click();
    await expect(detailSheet).toBeHidden();
  });

  test('4. studio: Story modes (chapter_story popover + cloze, chapter_news, global_story) & Check Plan persistence, Guided Runner, and 3 test modes', async ({
    page,
  }, testInfo) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-studio').click();

    // --- Story Tab ---
    await expect(page.getByTestId('tab-story')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('The River That Learned to Breathe Again')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-chapter-story');

    // Tap highlighted word -> popover opens INSIDE viewport (and stays <= 482px inside Desktop 480px frame)
    const para1Word = page.getByTestId('story-word-deforestation').first();
    await expect(para1Word).toBeVisible();
    await para1Word.click();
    const popover = page.getByTestId('story-word-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText('deforestation');
    await expect(popover).toContainText('n.');
    await assertInsideViewport(page, popover, 'story-word-popover');
    if (testInfo.project.name === 'desktop') {
      const popoverBox = await popover.boundingBox();
      const navBox = await page.getByTestId('bottom-nav').boundingBox();
      expect(popoverBox, 'Missing boundingBox for story-word-popover').not.toBeNull();
      expect(navBox, 'Missing boundingBox for bottom-nav').not.toBeNull();
      expect(
        popoverBox!.width,
        `Desktop story popover width (${popoverBox!.width}px) overflowed active frame (${navBox!.width}px)`,
      ).toBeLessThanOrEqual(navBox!.width + 2);
      expect(
        popoverBox!.x,
        `Desktop story popover left (${popoverBox!.x}px) overflowed frame left (${navBox!.x}px)`,
      ).toBeGreaterThanOrEqual(navBox!.x - 2);
      expect(
        popoverBox!.x + popoverBox!.width,
        `Desktop story popover right overflowed frame right`,
      ).toBeLessThanOrEqual(navBox!.x + navBox!.width + 2);
    }

    // Toggle Cloze -> fill one right + one wrong -> check score
    await page.getByTestId('toggle-cloze').click();
    const clozeInputs = page.locator('[data-testid^="cloze-input-"]');
    const blankCount = await clozeInputs.count();
    expect(blankCount).toBeGreaterThanOrEqual(5);

    await page.getByTestId('cloze-input-alleviate').first().fill('alleviate');
    const firstInput = clozeInputs.first();
    const firstTestId = await firstInput.getAttribute('data-testid');
    if (firstTestId !== 'cloze-input-alleviate') {
      await firstInput.fill('wrongword');
    } else {
      await clozeInputs.nth(1).fill('wrongword');
    }

    await page.getByTestId('btn-check-cloze').click();
    const clozeSummary = page.getByTestId('cloze-score-summary');
    await expect(clozeSummary).toBeVisible();
    await expect(clozeSummary).toContainText('挖空得分：1 /');
    await expect(page.getByTestId('btn-add-cloze-wrong')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-cloze');

    // Toggle back to reading mode and switch to Current Affairs (chapter_news)
    await page.getByTestId('toggle-cloze').click();
    await page.getByTestId('story-mode-chapter_news').click();
    await expect(page.getByTestId('story-news-topic-input')).toBeVisible();
    await expect(
      page.getByText('Global Cities Turn to Sponge Parks as Urban Heat Intensifies'),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-chapter-news');

    // Switch to Global Story (global_story) -> trigger curated Ch.1-2 demo
    await page.getByTestId('story-mode-global_story').click();
    await expect(page.getByTestId('global-story-unlearned-prompt')).toBeVisible();
    await page.getByTestId('btn-global-story-demo').click();
    await expect(
      page.getByText('The Autonomous Estuary: When Ecology Meets Edge AI'),
    ).toBeVisible();
    await expect(page.getByTestId('global-story-chapters')).toContainText('Ch.1');
    await expect(page.getByTestId('global-story-chapters')).toContainText('Ch.2');
    await assertNoHorizontalOverflow(page, 'studio-global-story');

    // --- Check Plan Tab ---
    await page.getByTestId('tab-plan').click();
    await expect(page.getByTestId('btn-generate-check-plan')).toBeVisible();
    await page.getByTestId('btn-generate-check-plan').click();
    await expect(page.getByTestId('check-plan-overview')).toBeVisible();
    await expect(page.getByTestId('plan-item-0')).toBeVisible();
    await expect(page.getByTestId('btn-start-plan-run')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-check-plan');

    // Reload and verify generated Check Plan persists in IndexedDB
    await page.reload();
    await bootApp(page);
    await page.getByTestId('nav-tab-studio').click();
    await page.getByTestId('tab-plan').click();
    await expect(page.getByTestId('check-plan-overview')).toBeVisible();
    await expect(page.getByTestId('plan-item-0')).toBeVisible();

    // Start Guided Plan Runner -> generator header auto-collapses into compact 1-row runner bar
    await expect(page.getByTestId('check-plan-generator-header')).toBeVisible();
    await page.getByTestId('btn-start-plan-run').click();
    await expect(page.getByTestId('check-plan-runner-bar')).toBeVisible();
    await expect(page.getByTestId('check-plan-generator-header')).toHaveCount(0);
    await expect(page.getByTestId('check-plan-runner')).toBeVisible();

    const runnerTypeText = (await page.getByTestId('runner-question-type').innerText()).trim();
    if (testInfo.project.name === 'mobile') {
      await assertInsideViewport(
        page,
        page.getByTestId('check-plan-runner-bar'),
        'check-plan-runner-bar (mobile)',
      );
      const navBox = await page.getByTestId('bottom-nav').boundingBox();
      const activeControl = runnerTypeText.includes('看英释义')
        ? page.getByTestId('runner-meaning-opt-0')
        : page.getByTestId('runner-spelling-input');
      await assertInsideViewport(page, activeControl, 'runner active control (mobile)');
      const controlBox = await activeControl.boundingBox();
      expect(navBox, 'Missing boundingBox for bottom-nav').not.toBeNull();
      expect(controlBox, 'Missing boundingBox for runner active control').not.toBeNull();
      expect(
        controlBox!.y + controlBox!.height,
        'Mobile runner control should stay cleanly above bottom nav',
      ).toBeLessThanOrEqual(navBox!.y + 1);
    }

    if (runnerTypeText.includes('看英释义')) {
      await page.getByTestId('runner-meaning-opt-0').click();
    } else {
      await page.getByTestId('runner-spelling-input').fill('testanswer');
      await page.getByTestId('btn-runner-check').click();
    }
    await expect(page.getByTestId('runner-feedback')).toBeVisible();
    await expect(page.getByTestId('btn-runner-next')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-plan-runner');

    // Exercise standalone audio_spelling (Dictation)
    await page.getByTestId('tab-dictation').click();
    await expect(page.getByTestId('dictation-input')).toBeVisible();
    await page.getByTestId('dictation-input').fill('zxqwrong');
    await page.getByTestId('btn-dictation-check').click();

    const diffResult = page.getByTestId('dictation-diff-result');
    await expect(diffResult).toBeVisible();
    await expect(diffResult).toContainText('拼写有误');
    const errorDiffChars = diffResult.locator(
      '[data-diff-status="wrong"], [data-diff-status="missing"], [data-diff-status="extra"]',
    );
    expect(await errorDiffChars.count()).toBeGreaterThan(0);
    await expect(page.getByTestId('btn-dictation-next')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-dictation');

    // Exercise standalone en_to_meaning (Meaning Review)
    await page.getByTestId('tab-meaning').click();
    await expect(page.getByTestId('meaning-prompt-word')).toBeVisible();
    await page.getByTestId('meaning-option-0').click();
    await expect(page.getByTestId('meaning-feedback')).toBeVisible();
    await expect(page.getByTestId('btn-meaning-next')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-meaning');

    // Exercise standalone meaning_to_spelling (Reverse Recall)
    await page.getByTestId('tab-recall').click();
    await expect(page.getByTestId('recall-input')).toBeVisible();
    await page.getByTestId('btn-recall-hint').click();
    await page.getByTestId('recall-input').fill('alleviate');
    await page.getByTestId('btn-recall-check').click();
    await expect(page.getByTestId('recall-result')).toBeVisible();
    await expect(page.getByTestId('btn-recall-next')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-recall');
  });

  test('5. admin publish console: persistent GitHub/multi-source switch defaults OFF, persists ON across reload, manual 9-attribute word publishes to lexicon', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'dev');
    await expect(page.getByTestId('settings-admin-switch-badge')).toContainText('检索已关闭');
    await page.getByTestId('btn-open-admin').click();
    await assertNoHorizontalOverflow(page, 'admin-console');

    // Verify persistent switch is OFF by default and search/verify buttons are disabled
    const pipelineSwitch = page.getByTestId('toggle-admin-pipeline');
    await expect(pipelineSwitch).toBeVisible();
    await expect(pipelineSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('admin-pipeline-status-badge')).toContainText('自动检索已关闭');
    await expect(page.getByTestId('btn-admin-github-search')).toBeDisabled();

    await page.getByTestId('admin-manual-word-input').fill('perspicacious');
    await expect(page.getByTestId('btn-admin-verify-manual')).toBeDisabled();

    // Toggle switch ON -> buttons unlock
    await pipelineSwitch.click();
    await expect(pipelineSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('admin-pipeline-status-badge')).toContainText('自动检索已开启');
    await expect(page.getByTestId('btn-admin-github-search')).toBeEnabled();
    await expect(page.getByTestId('btn-admin-verify-manual')).toBeEnabled();

    // Reload browser -> navigate back to Admin -> switch MUST remain ON
    await page.reload();
    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'dev');
    await expect(page.getByTestId('settings-admin-switch-badge')).toContainText('检索已开启');
    await page.getByTestId('btn-open-admin').click();
    await expect(page.getByTestId('toggle-admin-pipeline')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('btn-admin-github-search')).toBeEnabled();

    // Create & publish a manual 9-attribute word (pure local, zero external requests)
    await page.getByTestId('admin-manual-word-input').fill('perspicacious');
    await page.getByTestId('btn-admin-create-manual').click();

    const editor = page.getByTestId('admin-attribute-editor');
    await expect(editor).toBeVisible();
    await expect(editor.getByTestId('attr-input-word')).toHaveValue('perspicacious');
    await editor.getByTestId('attr-input-letter-structure').fill('per · spi · ca · cious');
    await editor.getByTestId('attr-input-uk').fill('/ˌpɜːspɪˈkeɪʃəs/');
    await editor.getByTestId('attr-input-us').fill('/ˌpɜːrspɪˈkeɪʃəs/');
    await editor.getByTestId('attr-pos-adj.').click();
    await editor.getByTestId('attr-freq-high').click();
    await editor.getByTestId('attr-input-meaning-0').fill('有洞察力的；敏锐的');

    // Fill collocation, example, derivative, and AI explanation to cover all 9 attributes
    await editor.getByRole('button', { name: '添加词组' }).click();
    await editor
      .getByPlaceholder('英文搭配（如：ameliorate living conditions）')
      .fill('a perspicacious observer');
    await editor.getByPlaceholder('中文含义').fill('敏锐的观察者');

    await editor.getByRole('button', { name: '添加例句' }).click();
    await editor
      .getByPlaceholder('雅思 B2-C1 英文例句')
      .fill('A perspicacious policy analyst foresaw the demographic shift.');
    await editor.getByPlaceholder('例句中文翻译').fill('一位富有洞察力的政策分析师预见了人口变化。');

    await editor.getByRole('button', { name: '添加派生词' }).click();
    await editor.getByPlaceholder('派生词').fill('perspicacity');
    await editor.getByPlaceholder('词性 (n./adj.)').fill('n.');
    await editor.getByPlaceholder('中文释义', { exact: true }).fill('洞察力；敏锐');

    await editor
      .getByTestId('attr-input-ai-explanation')
      .fill('雅思阅读与写作 8+ 高分形容词，形容洞察深刻。');

    await editor.getByTestId('btn-admin-publish').click();
    const publishToast = page.getByTestId('admin-publish-toast');
    await expect(publishToast).toBeVisible();
    await expect(publishToast).toContainText('已发布「perspicacious」');
    const toastText = await publishToast.innerText();
    const publishedChapterMatch = toastText.match(/第\s*(\d+)\s*章/);
    expect(publishedChapterMatch, `Expected chapter number in toast: ${toastText}`).not.toBeNull();
    const publishedChapter = publishedChapterMatch![1];
    await assertNoHorizontalOverflow(page, 'admin-after-publish');

    // Existing-word overwrite confirmation: attempting to publish an existing word surfaces confirmation banner
    await page.getByTestId('admin-manual-word-input').fill('alleviate');
    await page.getByTestId('btn-admin-create-manual').click();
    await expect(editor).toBeVisible();
    await expect(editor.getByTestId('attr-input-word')).toHaveValue('alleviate');
    await editor.getByTestId('attr-pos-vt.').click();
    await editor.getByTestId('attr-input-meaning-0').fill('缓和；减轻（覆盖确认测试）');
    await editor.getByTestId('btn-admin-publish').click();

    const overwriteBanner = page.getByTestId('admin-overwrite-confirm-banner');
    await expect(overwriteBanner).toBeVisible();
    await expect(overwriteBanner).toContainText('alleviate');
    await expect(overwriteBanner).toContainText('第 1 章');
    await expect(page.getByTestId('btn-confirm-overwrite-publish')).toBeVisible();
    await page.getByTestId('btn-cancel-overwrite-publish').click();
    await expect(overwriteBanner).toBeHidden();

    // Verify published word appears cleanly in custom pack & detail sheet with 9 attributes, while ielts-core stays exact 4000 words
    await page.getByTestId('nav-tab-chapters').click();
    await waitForCoreHydrated(page);
    await page.getByTestId('chapters-seg-words').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 4000 词');

    // Switch to custom pack via pack-switcher dropdown
    await page.getByTestId('pack-switcher-btn').click();
    await page.getByTestId('pack-option-custom').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 1 词');
    await page.getByTestId('chapters-search-input').fill('perspicacious');
    await expect(page.getByTestId('word-row-perspicacious')).toBeVisible();
    await page.getByTestId('word-row-perspicacious').click();

    const detailSheet = page.getByTestId('word-detail-sheet');
    await expect(detailSheet).toBeVisible();
    await expect(detailSheet.getByTestId('attr-letter-structure')).toContainText('per · spi · ca · cious');
    await expect(detailSheet.getByTestId('attr-collocations')).toContainText('a perspicacious observer');
    await expect(detailSheet.getByTestId('attr-examples')).toContainText('perspicacious policy analyst');
    await expect(detailSheet.getByTestId('attr-derivatives')).toContainText('perspicacity');
    await expect(detailSheet.getByTestId('attr-ai-explanation')).toContainText('洞察深刻');
  });

  test('6a. settings: unsaved AI key preservation across theme toggle, CSV dry-run import, and JSON export stripping apiKey by default', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'ai');

    // Unsaved AI draft key must NOT be wiped when toggling Theme in header or Settings
    const unsavedDraftKey = 'sk-unsaved-draft-key-preserve';
    const apiKeyInput = page.getByTestId('input-ai-apikey');
    await apiKeyInput.fill(unsavedDraftKey);
    await page.getByTestId('header-theme-toggle').click();
    await expect(apiKeyInput).toHaveValue(unsavedDraftKey);
    await page.getByRole('button', { name: '深色护眼', exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await expect(apiKeyInput).toHaveValue(unsavedDraftKey);
    await assertNoHorizontalOverflow(page, 'settings-dark-theme');
    await page.getByRole('button', { name: '浅色纸感', exact: true }).click();
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await expect(apiKeyInput).toHaveValue(unsavedDraftKey);

    // Save a secret API key first to prove default JSON export truly strips it
    const secretKey = 'sk-opendict-e2e-secret-9999';
    await apiKeyInput.fill(secretKey);
    await page.getByTestId('btn-save-ai').click();
    await expect(page.getByText('AI 配置已保存至本地 IndexedDB')).toBeVisible();

    // Upload examples/ielts-sample.csv via hidden file input
    await page.getByTestId('nav-tab-chapters').click();
    await waitForCoreHydrated(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'data');
    await page.getByTestId('import-file-input').setInputFiles(SAMPLE_CSV_PATH);

    // Dry-run preview renders: all 8 sample CSV rows already exist in the hydrated 4,000-word ielts-core pack (+0 / 8 合并)
    const previewPanel = page.getByTestId('import-preview-panel');
    await expect(previewPanel).toBeVisible();
    await expect(previewPanel).toContainText('导入预检结果（CSV）');
    await expect(previewPanel).toContainText('+0');
    await expect(previewPanel).toContainText('8 合并');

    // Confirm import and verify deduped merge preserves exact word count (no duplicates created)
    await page.getByTestId('btn-confirm-import').click();
    const successBanner = page.getByTestId('import-success-banner');
    await expect(successBanner).toBeVisible();
    const successText = await successBanner.innerText();
    const addedMatch = successText.match(/新增\s*(\d+)\s*词/);
    expect(addedMatch, `Expected added word count in banner: ${successText}`).not.toBeNull();
    expect(Number(addedMatch![1])).toBe(0);
    const expectedTotalWords = 4000 + Number(addedMatch![1]);

    // Verify Chapters tab reflects exact hydrated + imported total words
    await page.getByTestId('nav-tab-chapters').click();
    await page.getByTestId('chapters-seg-words').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText(`共 ${expectedTotalWords} 词`);

    // Return to Settings and verify JSON export strips apiKey by default
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'data');
    const includeKeyCheckbox = page.getByTestId('checkbox-include-apikey');
    await expect(includeKeyCheckbox).not.toBeChecked();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-json').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^opendict-backup-.*\.json$/);

    const downloadPath = await download.path();
    expect(downloadPath, 'Download path should be available').toBeTruthy();
    const rawJson = await fs.readFile(downloadPath!, 'utf-8');
    expect(rawJson).not.toContain(secretKey);

    const backup = JSON.parse(rawJson) as {
      app: string;
      includesApiKey: boolean;
      words: unknown[];
      settings: { ai: { apiKey: string } };
    };
    expect(backup.app).toBe('OpenDict');
    expect(backup.includesApiKey).toBe(false);
    expect(backup.settings.ai.apiKey).toBe('');
    expect(backup.words.length).toBe(expectedTotalWords);
  });

  test('6b. negative path: invalid AI endpoint shows honest inline ai-error-banner preserving existing curated cache', async ({
    page,
  }) => {
    // Allow only Chromium's native network console log for our intentionally unreachable port 1
    tracker.allowNetworkErrorUrls.push('http://127.0.0.1:1');

    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'ai');

    // Configure an intentionally unreachable AI endpoint & fake key
    await page.getByTestId('provider-preset-openai_compatible').click();
    await page.getByTestId('input-ai-baseurl').fill('http://127.0.0.1:1/v1');
    await page.getByTestId('input-ai-model').fill('gpt-4o-mini');
    await page.getByTestId('input-ai-apikey').fill('sk-fake-invalid-key');
    await page.getByTestId('btn-save-ai').click();
    await expect(page.getByText('AI 配置已保存至本地 IndexedDB')).toBeVisible();

    // 1. Studio Story: attempt AI regeneration -> honest Chinese error banner, curated story intact
    await page.getByTestId('nav-tab-studio').click();
    await expect(page.getByText('The River That Learned to Breathe Again')).toBeVisible();
    await page.getByTestId('btn-ai-generate').click();

    const storyErrorBanner = page.getByTestId('ai-error-banner');
    await expect(storyErrorBanner).toBeVisible();
    const storyErrorText = await storyErrorBanner.innerText();
    expect(storyErrorText).toMatch(/[\u4e00-\u9fa5]/);
    // Existing curated cache must remain intact after failed regeneration
    await expect(page.getByText('The River That Learned to Breathe Again')).toBeVisible();
    await expect(page.getByTestId('story-word-alleviate').first()).toBeVisible();

    // 2. Word AI panel on Today Study: attempt AI regeneration -> honest Chinese error, curated analysis intact
    await page.getByTestId('nav-tab-today').click();
    await page.getByTestId('study-reveal-area').click();
    await page.getByTestId('btn-toggle-ai-panel').click();
    await expect(page.getByText('精选示范缓存')).toBeVisible();
    await page.getByTestId('btn-ai-generate').click();

    const wordErrorBanner = page.getByTestId('ai-error-banner');
    await expect(wordErrorBanner).toBeVisible();
    const wordErrorText = await wordErrorBanner.innerText();
    expect(wordErrorText).toMatch(/[\u4e00-\u9fa5]/);
    await expect(page.getByText('词根词缀拆解')).toBeVisible();
  });

  test('7. desktop keyboard shortcuts: Space reveals card, B toggles wordbook, Enter marks learned and advances', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Keyboard shortcuts are verified on desktop');

    await bootApp(page);

    const firstWord = (await page.getByTestId('study-headword').innerText()).trim();
    await expect(page.getByTestId('study-reveal-area')).toBeVisible();
    await expect(page.getByTestId('study-revealed-content')).toBeHidden();

    // Press Space to reveal 9-attribute details
    await page.keyboard.press('Space');
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();
    await expect(page.getByTestId('word-attributes-card')).toBeVisible();

    // Press B to add current word to Wordbook
    await page.keyboard.press('b');
    await expect(page.getByTestId('study-toggle-wordbook')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('study-toast')).toContainText('已加入生词本');

    // Press Enter to mark learned and advance to next word
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('study-headword')).not.toHaveText(firstWord);
    await expect(page.getByTestId('today-progress-strip')).toContainText('已学 1 / 20');
    await expect(page.getByTestId('today-progress-strip')).toContainText('生词本 1');

    // Confirm persistence in Chapters & Wordbook views
    await page.getByTestId('nav-tab-chapters').click();
    await page.getByTestId('chapters-seg-words').click();
    await expect(page.getByTestId(`word-row-${firstWord.toLowerCase()}`)).toContainText('生词本');

    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId(`wordbook-item-${firstWord.toLowerCase()}`)).toBeVisible();
  });

  test('8. primary+fallback failover routing UI, dual-key backup stripping, and AES-256-GCM #cfg= encrypted invite link round-trip', async ({
    page,
    browser,
  }, testInfo) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'ai');

    const dummyPrimaryKey = 'ms-e2e-primary-secret-8f2a';
    const dummyFallbackKey = 'qf-e2e-fallback-secret-9c4d';

    // 1. Verify per-provider API key isolation (ModelScope vs Baidu Qianfan) & fallback auto-fill
    await page.getByTestId('preset-primary-modelscope').click();
    await expect(page.getByTestId('input-ai-baseurl')).toHaveValue(
      'https://api-inference.modelscope.cn/v1',
    );
    await expect(page.getByTestId('input-ai-model')).toHaveValue('Qwen/Qwen3.8-Flash-Next');
    await page.getByTestId('input-ai-apikey').fill(dummyPrimaryKey);

    // Switch primary to Baidu Qianfan -> Key clears cleanly, fill Qianfan Key
    await page.getByTestId('preset-primary-qianfan').click();
    await expect(page.getByTestId('input-ai-model')).toHaveValue('ernie-5.5-flash-preview');
    await expect(page.getByTestId('input-ai-apikey')).toHaveValue('');
    await page.getByTestId('input-ai-apikey').fill(dummyFallbackKey);

    // Switch back to ModelScope -> ModelScope Key is automatically restored without overwrite!
    await page.getByTestId('preset-primary-modelscope').click();
    await expect(page.getByTestId('input-ai-apikey')).toHaveValue(dummyPrimaryKey);

    const fallbackSwitch = page.getByTestId('toggle-ai-fallback');
    await expect(fallbackSwitch).toHaveAttribute('aria-checked', 'false');
    await fallbackSwitch.click();
    await expect(fallbackSwitch).toHaveAttribute('aria-checked', 'true');

    // Selecting Baidu Qianfan in fallback automatically recalls its saved independent Key!
    await page.getByTestId('preset-fallback-qianfan').click();
    await expect(page.getByTestId('input-fallback-baseurl')).toHaveValue(
      'https://qianfan.baidubce.com/v2',
    );
    await expect(page.getByTestId('input-fallback-model')).toHaveValue('ernie-5.5-flash-preview');
    await expect(page.getByTestId('input-fallback-apikey')).toHaveValue(dummyFallbackKey);
    await expect(page.getByTestId('btn-test-fallback-ai')).toBeVisible();

    await page.getByTestId('btn-save-ai').click();
    await expect(page.getByText('AI 配置已保存至本地 IndexedDB')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'settings-fallback-enabled');

    // 2. Verify JSON backup export strips BOTH primary & fallback API keys by default
    await openSettingsSection(page, 'data');
    await expect(page.getByTestId('checkbox-include-apikey')).not.toBeChecked();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-json').click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    expect(downloadPath, 'Download path should be available').toBeTruthy();

    const rawBackup = await fs.readFile(downloadPath!, 'utf-8');
    expect(rawBackup).not.toContain(dummyPrimaryKey);
    expect(rawBackup).not.toContain(dummyFallbackKey);
    const parsedBackup = JSON.parse(rawBackup) as {
      includesApiKey: boolean;
      settings: {
        ai: {
          baseUrl: string;
          model: string;
          apiKey: string;
          fallback?: { enabled: boolean; baseUrl: string; model: string; apiKey: string };
        };
      };
    };
    expect(parsedBackup.includesApiKey).toBe(false);
    expect(parsedBackup.settings.ai.apiKey).toBe('');
    expect(parsedBackup.settings.ai.fallback?.enabled).toBe(true);
    expect(parsedBackup.settings.ai.fallback?.apiKey).toBe('');

    // 3. Generate v3 encrypted #cfg= invite link
    await openSettingsSection(page, 'ai');
    await page.getByTestId('btn-open-share-link').click();
    const generateModal = page.getByTestId('invite-generate-modal');
    await expect(generateModal).toBeVisible();
    await expect(generateModal.getByTestId('invite-security-badge')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'invite-generate-modal');

    // Default strong 12-char passphrase is auto-filled; regenerate produces another strong passphrase
    const passInput = generateModal.getByTestId('input-generate-passphrase');
    const initialPass = await passInput.inputValue();
    expect(initialPass).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
    await generateModal.getByTestId('btn-regen-passphrase').click();
    const regenPass = await passInput.inputValue();
    expect(regenPass).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
    expect(regenPass).not.toBe(initialPass);

    // Passphrases shorter than 8 characters must be rejected
    await passInput.fill('short77');
    await generateModal.getByTestId('btn-generate-invite-url').click();
    await expect(generateModal.getByTestId('invite-generate-error')).toBeVisible();
    await expect(generateModal.getByTestId('invite-generate-error')).toContainText('8 位');

    // Fill optional label + valid >= 8 char passphrase and generate
    await generateModal.getByTestId('input-invite-label').fill('我的 iPhone 16');
    await passInput.fill('ielts2026');
    await generateModal.getByTestId('btn-generate-invite-url').click();

    const urlLocator = generateModal.getByTestId('generated-invite-url');
    await expect(urlLocator).toBeVisible();
    const inviteUrl = (await urlLocator.innerText()).trim();
    expect(inviteUrl).toContain('#cfg=');
    expect(inviteUrl).not.toContain(dummyPrimaryKey);
    expect(inviteUrl).not.toContain(dummyFallbackKey);
    await assertNoHorizontalOverflow(page, 'invite-generate-modal-with-url');

    // Close modal and verify issued invite is recorded in Invite Manager Card
    await generateModal.getByTestId('btn-close-generate-modal').click();
    await expect(generateModal).toBeHidden();
    await openSettingsSection(page, 'dev');
    const managerCard = page.getByTestId('invite-manager-card');
    await expect(managerCard).toBeVisible();
    await expect(managerCard).toContainText('我的 iPhone 16');
    await expect(managerCard).toContainText('生效中');
    await assertNoHorizontalOverflow(page, 'settings-invite-manager-card');

    // 4. Open generated #cfg= invite link in a completely fresh browser context
    const viewport = page.viewportSize() ?? (testInfo.project.name === 'desktop'
      ? { width: 1280, height: 800 }
      : { width: 390, height: 844 });
    const freshContext = await browser.newContext({ viewport });
    const freshPage = await freshContext.newPage();
    const freshTracker = attachErrorTracker(freshPage);
    await freshPage.route('https://dict.youdao.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(0) }),
    );

    try {
      await freshPage.goto(inviteUrl);
      await expect(freshPage.getByTestId('bottom-nav')).toBeVisible();

      // Hash MUST be immediately scrubbed from the address bar
      const scrubbedHash = await freshPage.evaluate(() => window.location.hash);
      expect(scrubbedHash).toBe('');

      // Unlock modal appears automatically
      const unlockModal = freshPage.getByTestId('invite-unlock-modal');
      await expect(unlockModal).toBeVisible();
      await assertNoHorizontalOverflow(freshPage, 'invite-unlock-modal');

      // Wrong passphrase shows honest inline Chinese error
      await unlockModal.getByTestId('input-invite-passphrase').fill('wrong');
      await unlockModal.getByTestId('btn-unlock-invite').click();
      const unlockError = unlockModal.getByTestId('invite-unlock-error');
      await expect(unlockError).toBeVisible();
      await expect(unlockError).toContainText('口令');

      // Correct passphrase unlocks & saves into IndexedDB, showing masked summary
      await unlockModal.getByTestId('input-invite-passphrase').fill('ielts2026');
      await unlockModal.getByTestId('btn-unlock-invite').click();

      const unlockSuccess = unlockModal.getByTestId('invite-unlock-success');
      await expect(unlockSuccess).toBeVisible();
      await expect(unlockSuccess).toContainText('api-inference.modelscope.cn');
      await expect(unlockSuccess).toContainText('Qwen/Qwen3.8-Flash-Next');
      await expect(unlockSuccess).toContainText('ms-****8f2a');
      await expect(unlockSuccess).toContainText('qianfan.baidubce.com');
      await expect(unlockSuccess).toContainText('ernie-5.5-flash-preview');
      await expect(unlockSuccess).toContainText('qf-****9c4d');
      await assertNoHorizontalOverflow(freshPage, 'invite-unlock-success');

      await unlockModal.getByTestId('btn-invite-start-using').click();
      await expect(unlockModal).toBeHidden();

      // Verify both Primary (ModelScope) & Fallback (Baidu Qianfan) configs are active in Settings
      await freshPage.getByTestId('nav-tab-settings').click();
      await openSettingsSection(freshPage, 'ai');
      await expect(freshPage.getByTestId('input-ai-baseurl')).toHaveValue(
        'https://api-inference.modelscope.cn/v1',
      );
      await expect(freshPage.getByTestId('input-ai-model')).toHaveValue('Qwen/Qwen3.8-Flash-Next');
      await expect(freshPage.getByTestId('input-ai-apikey')).toHaveValue(dummyPrimaryKey);
      await expect(freshPage.getByTestId('toggle-ai-fallback')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(freshPage.getByTestId('input-fallback-baseurl')).toHaveValue(
        'https://qianfan.baidubce.com/v2',
      );
      await expect(freshPage.getByTestId('input-fallback-model')).toHaveValue(
        'ernie-5.5-flash-preview',
      );
      await expect(freshPage.getByTestId('input-fallback-apikey')).toHaveValue(dummyFallbackKey);

      // Reload fresh page and verify persistence in IndexedDB across reload
      await freshPage.reload();
      await bootApp(freshPage);
      await freshPage.getByTestId('nav-tab-settings').click();
      await openSettingsSection(freshPage, 'ai');
      await expect(freshPage.getByTestId('input-ai-baseurl')).toHaveValue(
        'https://api-inference.modelscope.cn/v1',
      );
      await expect(freshPage.getByTestId('input-ai-model')).toHaveValue('Qwen/Qwen3.8-Flash-Next');
      await expect(freshPage.getByTestId('input-ai-apikey')).toHaveValue(dummyPrimaryKey);
      await expect(freshPage.getByTestId('toggle-ai-fallback')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(freshPage.getByTestId('input-fallback-baseurl')).toHaveValue(
        'https://qianfan.baidubce.com/v2',
      );
      await expect(freshPage.getByTestId('input-fallback-model')).toHaveValue(
        'ernie-5.5-flash-preview',
      );
      await expect(freshPage.getByTestId('input-fallback-apikey')).toHaveValue(dummyFallbackKey);

      assertZeroErrors(freshTracker);
    } finally {
      await freshContext.close();
    }
  });

  test('9. GitHub Private Secret Gist cloud sync, zero-secret upload verification, and v2 #cfg= fresh-browser full progress recovery', async ({
    page,
    browser,
  }, testInfo) => {
    const dummyAiKey = 'sk-cloud-sync-secret-ai-9876';
    const dummyGistToken = 'ghp_mock_test_token_1234';
    const mockGistId = 'gist-abc-123';

    let storedGistContent: string | null = null;
    let postCallCount = 0;

    const attachGistMock = async (targetPage: Page) => {
      await targetPage.route('https://api.github.com/gists**', async (route) => {
        const req = route.request();
        const method = req.method();
        const url = req.url();
        const authHeader = req.headers()['authorization'] ?? '';
        expect(authHeader).toBe(`Bearer ${dummyGistToken}`);

        if (method === 'GET' && !url.includes(`/${mockGistId}`)) {
          const listPayload = storedGistContent
            ? [
                {
                  id: mockGistId,
                  public: false,
                  files: {
                    'opendict-sync.json': {
                      filename: 'opendict-sync.json',
                    },
                  },
                },
              ]
            : [];
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(listPayload),
          });
          return;
        }

        if (method === 'POST') {
          postCallCount += 1;
          const body = req.postDataJSON() as {
            public?: boolean;
            files?: Record<string, { content?: string }>;
          };
          expect(body.public, 'Created Gist MUST be strictly private (public === false)').toBe(
            false,
          );
          const syncContent = body.files?.['opendict-sync.json']?.content ?? '';
          expect(syncContent.length).toBeGreaterThan(20);
          expect(syncContent, 'Uploaded sync JSON must contain ZERO AI API keys').not.toContain(
            dummyAiKey,
          );
          expect(syncContent, 'Uploaded sync JSON must contain ZERO GitHub tokens').not.toContain(
            dummyGistToken,
          );
          const parsedBackup = JSON.parse(syncContent) as {
            schemaVersion: number;
            includesApiKey: boolean;
            words?: unknown[];
            progressItems: unknown[];
            customWords: unknown[];
            wordbookFallbackWords: unknown[];
            installedPacks: unknown[];
            settings: {
              ai: { apiKey: string; fallback?: { apiKey: string } };
              cloudSync: { token: string };
            };
          };
          expect(parsedBackup.schemaVersion).toBe(3);
          expect(parsedBackup.includesApiKey).toBe(false);
          expect(parsedBackup.settings.ai.apiKey).toBe('');
          expect(parsedBackup.settings.cloudSync.token).toBe('');
          expect(parsedBackup.words, 'Gist v3 slim sync must NOT upload static words array').toBeUndefined();
          expect(Array.isArray(parsedBackup.progressItems)).toBe(true);
          expect(parsedBackup.progressItems.length).toBeGreaterThanOrEqual(1);
          expect(Array.isArray(parsedBackup.customWords)).toBe(true);
          expect(Array.isArray(parsedBackup.wordbookFallbackWords)).toBe(true);
          expect(Array.isArray(parsedBackup.installedPacks)).toBe(true);

          storedGistContent = syncContent;
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mockGistId,
              public: false,
              files: {
                'opendict-sync.json': {
                  filename: 'opendict-sync.json',
                  content: storedGistContent,
                  truncated: false,
                },
              },
            }),
          });
          return;
        }

        if (method === 'PATCH' && url.includes(`/${mockGistId}`)) {
          const body = req.postDataJSON() as {
            files?: Record<string, { content?: string }>;
          };
          const syncContent = body.files?.['opendict-sync.json']?.content ?? '';
          expect(syncContent).not.toContain(dummyAiKey);
          expect(syncContent).not.toContain(dummyGistToken);
          storedGistContent = syncContent;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mockGistId,
              public: false,
              files: {
                'opendict-sync.json': {
                  filename: 'opendict-sync.json',
                  content: storedGistContent,
                  truncated: false,
                },
              },
            }),
          });
          return;
        }

        if (method === 'GET' && url.includes(`/${mockGistId}`)) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mockGistId,
              public: false,
              files: {
                'opendict-sync.json': {
                  filename: 'opendict-sync.json',
                  content: storedGistContent ?? '{}',
                  truncated: false,
                },
              },
            }),
          });
          return;
        }

        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not Found' }) });
      });
    };

    await attachGistMock(page);
    await bootApp(page);

    // 1. Create real user learning progress: add first word to Wordbook & mark learned
    const syncedWord = (await page.getByTestId('study-headword').innerText()).trim();
    expect(syncedWord.length).toBeGreaterThan(0);
    await page.getByTestId('study-toggle-wordbook').click();
    await expect(page.getByTestId('study-toggle-wordbook')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(syncedWord);
    await expect(page.getByTestId('today-progress-strip')).toContainText('已学 1 / 20');

    // 2. Configure AI key + GitHub Private Gist Cloud Sync in Settings
    await page.getByTestId('nav-tab-settings').click();
    await expect(page.getByTestId('storage-persisted-badge')).toBeVisible();

    await openSettingsSection(page, 'ai');
    await page.getByTestId('preset-primary-modelscope').click();
    await page.getByTestId('input-ai-apikey').fill(dummyAiKey);
    await page.getByTestId('btn-save-ai').click();
    await expect(page.getByText('AI 配置已保存至本地 IndexedDB')).toBeVisible();

    await openSettingsSection(page, 'cloud');
    await expect(page.getByTestId('cloud-sync-card')).toBeVisible();
    const cloudToggle = page.getByTestId('toggle-cloud-sync');
    await expect(cloudToggle).toHaveAttribute('aria-checked', 'false');
    await cloudToggle.click();
    await expect(cloudToggle).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('input-gist-token').fill(dummyGistToken);
    await page.getByTestId('btn-save-cloud-sync').click();
    await expect(page.getByText('云同步配置已保存至本机 IndexedDB')).toBeVisible();

    // Trigger manual two-way sync -> POST /gists (public === false, zero secrets) -> returns gist-abc-123
    await page.getByTestId('btn-gist-sync').click();
    await expect(page.getByTestId('cloud-sync-status')).toBeVisible();
    await expect(page.getByTestId('cloud-sync-status')).toContainText('已');
    await expect(page.getByTestId('input-gist-id')).toHaveValue(mockGistId);
    expect(postCallCount).toBeGreaterThanOrEqual(1);
    expect(storedGistContent).toBeTruthy();
    await assertNoHorizontalOverflow(page, 'settings-cloud-sync-enabled');

    // Verify compact header cloud button appears, unlabeled admin icon is removed from header, and titles NEVER truncate
    await expect(page.getByTestId('header-cloud-sync-btn')).toBeVisible();
    await expect(page.getByTestId('header-admin-btn')).toHaveCount(0);
    for (const [tabId, expectedTitle] of [
      ['nav-tab-today', '今日学习'],
      ['nav-tab-studio', '故事抽查'],
    ] as const) {
      await page.getByTestId(tabId).click();
      const heading = page.locator('header h1');
      await expect(heading).toHaveText(expectedTitle);
      const isTruncated = await heading.evaluate(
        (el) => el.scrollWidth > el.clientWidth + 1,
      );
      expect(isTruncated, `Header title "${expectedTitle}" must not truncate`).toBe(false);
      await assertNoHorizontalOverflow(page, `header-cloud-sync-${tabId}`);
    }
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'dev');
    await page.getByTestId('btn-open-admin').click();
    const adminHeading = page.locator('header h1');
    await expect(adminHeading).toHaveText('后台发布');
    expect(
      await adminHeading.evaluate((el) => el.scrollWidth > el.clientWidth + 1),
      'Header title "后台发布" must not truncate',
    ).toBe(false);
    await assertNoHorizontalOverflow(page, 'header-cloud-sync-admin');

    // 3. Generate v3 encrypted #cfg= invite link: checkbox-include-cloud-sync MUST safely default UNCHECKED
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'ai');
    await page.getByTestId('btn-open-share-link').click();
    const generateModal = page.getByTestId('invite-generate-modal');
    await expect(generateModal).toBeVisible();

    const includeCloudCheckbox = generateModal.getByTestId('checkbox-include-cloud-sync');
    await expect(includeCloudCheckbox).toBeVisible();
    await expect(includeCloudCheckbox).not.toBeChecked();
    await includeCloudCheckbox.check();
    await expect(includeCloudCheckbox).toBeChecked();

    // Uncheck auto-init revocation in this test since Test 9 strictly asserts private Secret Gist sync
    const autoInitRevCheckbox = generateModal.getByTestId('checkbox-auto-init-revocation');
    if (await autoInitRevCheckbox.isVisible()) {
      await autoInitRevCheckbox.uncheck();
    }

    await generateModal.getByTestId('input-generate-passphrase').fill('cloud2026');
    await generateModal.getByTestId('btn-generate-invite-url').click();

    const urlLocator = generateModal.getByTestId('generated-invite-url');
    await expect(urlLocator).toBeVisible();
    const inviteUrl = (await urlLocator.innerText()).trim();
    expect(inviteUrl).toContain('#cfg=');
    expect(inviteUrl).not.toContain(dummyAiKey);
    expect(inviteUrl).not.toContain(dummyGistToken);

    // 4. Open #cfg= URL in a brand-new empty browser context with mock Gist server
    const viewport =
      page.viewportSize() ??
      (testInfo.project.name === 'desktop'
        ? { width: 1280, height: 800 }
        : { width: 390, height: 844 });
    const freshContext = await browser.newContext({ viewport });
    const freshPage = await freshContext.newPage();
    const freshTracker = attachErrorTracker(freshPage);
    await freshPage.route('https://dict.youdao.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(0) }),
    );
    await attachGistMock(freshPage);

    try {
      await freshPage.goto(inviteUrl);
      await expect(freshPage.getByTestId('bottom-nav')).toBeVisible();

      // Hash MUST be immediately cleared from address bar
      const scrubbedHash = await freshPage.evaluate(() => window.location.hash);
      expect(scrubbedHash).toBe('');

      const unlockModal = freshPage.getByTestId('invite-unlock-modal');
      await expect(unlockModal).toBeVisible();
      await unlockModal.getByTestId('input-invite-passphrase').fill('cloud2026');
      await unlockModal.getByTestId('btn-unlock-invite').click();

      const unlockSuccess = unlockModal.getByTestId('invite-unlock-success');
      await expect(unlockSuccess).toBeVisible();
      await expect(unlockSuccess).toContainText('GitHub 私有 Gist 云同步（已包含）');
      await expect(unlockSuccess).toContainText(mockGistId);
      await assertNoHorizontalOverflow(freshPage, 'v2-invite-unlock-success');

      // Pull all synced progress directly from unlock screen
      const pullBtn = unlockModal.getByTestId('btn-unlock-pull-cloud');
      await expect(pullBtn).toBeVisible();
      await pullBtn.click();

      const pullStatus = unlockModal.getByTestId('unlock-pull-status');
      await expect(pullStatus).toBeVisible();
      await expect(pullStatus).toContainText('已从云端');

      await unlockModal.getByTestId('btn-invite-start-using').click();
      await expect(unlockModal).toBeHidden();

      // Verify learned progress & synced wordbook item restored into the fresh browser
      await expect(freshPage.getByTestId('today-progress-strip')).toContainText('已学 1 / 20');
      await expect(freshPage.getByTestId('today-progress-strip')).toContainText('生词本 1');

      await freshPage.getByTestId('nav-tab-wordbook').click();
      await expect(
        freshPage.getByTestId(`wordbook-item-${syncedWord.toLowerCase()}`),
      ).toBeVisible();
      await assertNoHorizontalOverflow(freshPage, 'fresh-browser-restored-wordbook');

      // Verify Cloud Sync settings also restored in Settings
      await freshPage.getByTestId('nav-tab-settings').click();
      await openSettingsSection(freshPage, 'cloud');
      await expect(freshPage.getByTestId('toggle-cloud-sync')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(freshPage.getByTestId('input-gist-id')).toHaveValue(mockGistId);
      await expect(freshPage.getByTestId('input-gist-token')).toHaveValue(dummyGistToken);

      assertZeroErrors(freshTracker);
    } finally {
      await freshContext.close();
    }
  });

  test('10. revocable permanent invite: secret-free revocation Gist, instant unlock block, and boot-time active grant purge', async ({
    page,
    browser,
  }, testInfo) => {
    const dummyAiKey = 'ms-e2e-revoke-secret-55aa';
    const dummyGistToken = 'ghp_mock_revoke_token_7788';
    const mockRevGistId = 'rev-gist-999';
    const mockOwner = 'mockuser';
    const mockRawUrl = `https://gist.githubusercontent.com/${mockOwner}/${mockRevGistId}/raw/opendict-revocations.json`;

    let storedRevocationJson = JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      revokedIds: [],
    });
    let patchCount = 0;

    const attachRevocationMocks = async (targetPage: Page) => {
      await targetPage.route('https://api.github.com/gists**', async (route) => {
        const req = route.request();
        const method = req.method();
        const url = req.url();
        const authHeader = req.headers()['authorization'] ?? '';
        expect(authHeader).toBe(`Bearer ${dummyGistToken}`);

        if (method === 'POST') {
          const body = req.postDataJSON() as {
            public?: boolean;
            files?: Record<string, { content?: string }>;
          };
          const revContent = body.files?.['opendict-revocations.json']?.content ?? '';
          expect(revContent.length).toBeGreaterThan(10);
          expect(revContent, 'Revocation Gist must contain ZERO AI keys').not.toContain(dummyAiKey);
          expect(revContent, 'Revocation Gist must contain ZERO GitHub tokens').not.toContain(
            dummyGistToken,
          );
          storedRevocationJson = revContent;

          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mockRevGistId,
              public: true,
              owner: { login: mockOwner },
              files: {
                'opendict-revocations.json': {
                  filename: 'opendict-revocations.json',
                  raw_url: mockRawUrl,
                  content: storedRevocationJson,
                },
              },
            }),
          });
          return;
        }

        if (method === 'PATCH' && url.includes(`/${mockRevGistId}`)) {
          patchCount += 1;
          const body = req.postDataJSON() as {
            files?: Record<string, { content?: string }>;
          };
          const revContent = body.files?.['opendict-revocations.json']?.content ?? '';
          expect(revContent, 'Patched revocation Gist must contain ZERO AI keys').not.toContain(
            dummyAiKey,
          );
          expect(
            revContent,
            'Patched revocation Gist must contain ZERO GitHub tokens',
          ).not.toContain(dummyGistToken);
          storedRevocationJson = revContent;

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: mockRevGistId,
              public: true,
              owner: { login: mockOwner },
              files: {
                'opendict-revocations.json': {
                  filename: 'opendict-revocations.json',
                  raw_url: mockRawUrl,
                  content: storedRevocationJson,
                },
              },
            }),
          });
          return;
        }

        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not Found' }) });
      });

      await targetPage.route('https://gist.githubusercontent.com/**', async (route) => {
        const headers = route.request().headers();
        expect(
          headers['authorization'],
          'Revocation list fetch must NEVER send Authorization header',
        ).toBeUndefined();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: storedRevocationJson,
        });
      });
    };

    await attachRevocationMocks(page);
    await bootApp(page);

    // 1. Configure AI key and GitHub Token (without enabling auto cloud sync)
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'ai');
    await page.getByTestId('preset-primary-modelscope').click();
    await page.getByTestId('input-ai-apikey').fill(dummyAiKey);
    await page.getByTestId('btn-save-ai').click();
    await expect(page.getByText('AI 配置已保存至本地 IndexedDB')).toBeVisible();

    await openSettingsSection(page, 'cloud');
    await page.getByTestId('input-gist-token').fill(dummyGistToken);
    await page.getByTestId('btn-save-cloud-sync').click();
    await expect(page.getByText('云同步配置已保存至本机 IndexedDB')).toBeVisible();

    // 2. Generate a labeled revocable invite using auto-filled 12-char strong passphrase
    await openSettingsSection(page, 'ai');
    await page.getByTestId('btn-open-share-link').click();
    const generateModal = page.getByTestId('invite-generate-modal');
    await expect(generateModal).toBeVisible();

    const autoInitRevCheckbox = generateModal.getByTestId('checkbox-auto-init-revocation');
    await expect(autoInitRevCheckbox).toBeVisible();
    await expect(autoInitRevCheckbox).toBeChecked();

    await generateModal.getByTestId('input-invite-label').fill('朋友小王');
    const strongPassphrase = await generateModal
      .getByTestId('input-generate-passphrase')
      .inputValue();
    expect(strongPassphrase).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);

    await generateModal.getByTestId('btn-generate-invite-url').click();
    await expect(generateModal.getByTestId('generated-invite-url')).toBeVisible();

    const inviteUrl = (await generateModal.getByTestId('generated-invite-url').innerText()).trim();
    const inviteId = (await generateModal.getByTestId('generated-invite-id').innerText()).trim();
    expect(inviteId).toMatch(/^inv_[a-z0-9]{8}$/);
    expect(inviteUrl).toContain('#cfg=');

    await generateModal.getByTestId('btn-close-generate-modal').click();
    await expect(generateModal).toBeHidden();

    // Verify Invite Manager Card shows the active invite & remote revocation list enabled
    await openSettingsSection(page, 'dev');
    const managerCard = page.getByTestId('invite-manager-card');
    await expect(managerCard).toContainText('已启用在线吊销清单');
    await expect(managerCard.getByTestId(`invite-row-${inviteId}`)).toContainText('朋友小王');
    await expect(managerCard.getByTestId(`invite-status-${inviteId}`)).toHaveText('生效中');
    await assertNoHorizontalOverflow(page, 'invite-manager-active');

    const viewport =
      page.viewportSize() ??
      (testInfo.project.name === 'desktop'
        ? { width: 1280, height: 800 }
        : { width: 390, height: 844 });

    // 3. Activate invite on Friend's device BEFORE revocation
    const activeFriendCtx = await browser.newContext({ viewport });
    const activeFriendPage = await activeFriendCtx.newPage();
    const activeFriendTracker = attachErrorTracker(activeFriendPage);
    await activeFriendPage.route('https://dict.youdao.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(0) }),
    );
    await attachRevocationMocks(activeFriendPage);

    try {
      await activeFriendPage.goto(inviteUrl);
      await expect(activeFriendPage.getByTestId('invite-unlock-modal')).toBeVisible();
      await activeFriendPage.getByTestId('input-invite-passphrase').fill(strongPassphrase);
      await activeFriendPage.getByTestId('btn-unlock-invite').click();
      await expect(activeFriendPage.getByTestId('invite-unlock-success')).toBeVisible();
      await activeFriendPage.getByTestId('btn-invite-start-using').click();

      await activeFriendPage.getByTestId('nav-tab-settings').click();
      await openSettingsSection(activeFriendPage, 'ai');
      await expect(activeFriendPage.getByTestId('input-ai-apikey')).toHaveValue(dummyAiKey);

      // 4. Issuer clicks "吊销失效" -> updates mocked opendict-revocations.json with ONLY inviteId
      await managerCard.getByTestId(`btn-revoke-invite-${inviteId}`).click();
      await expect(managerCard.getByTestId(`invite-status-${inviteId}`)).toHaveText('已吊销');
      await expect(managerCard.getByTestId('invite-manager-status')).toContainText('已吊销');
      expect(patchCount).toBeGreaterThanOrEqual(1);

      const parsedRevPayload = JSON.parse(storedRevocationJson) as {
        schemaVersion: number;
        revokedIds: string[];
      };
      expect(parsedRevPayload.schemaVersion).toBe(1);
      expect(parsedRevPayload.revokedIds).toEqual([inviteId]);
      expect(storedRevocationJson).not.toContain(dummyAiKey);
      expect(storedRevocationJson).not.toContain(dummyGistToken);
      await assertNoHorizontalOverflow(page, 'invite-manager-revoked');

      // 5. Fresh browser opening the revoked #cfg= URL MUST be blocked before saving
      const blockedCtx = await browser.newContext({ viewport });
      const blockedPage = await blockedCtx.newPage();
      const blockedTracker = attachErrorTracker(blockedPage);
      await blockedPage.route('https://dict.youdao.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(0) }),
      );
      await attachRevocationMocks(blockedPage);

      try {
        await blockedPage.goto(inviteUrl);
        const unlockModal = blockedPage.getByTestId('invite-unlock-modal');
        await expect(unlockModal).toBeVisible();
        await unlockModal.getByTestId('input-invite-passphrase').fill(strongPassphrase);
        await unlockModal.getByTestId('btn-unlock-invite').click();

        const unlockError = unlockModal.getByTestId('invite-unlock-error');
        await expect(unlockError).toBeVisible();
        await expect(unlockError).toContainText('已被签发者吊销失效');
        await assertNoHorizontalOverflow(blockedPage, 'revoked-invite-unlock-blocked');

        await unlockModal.getByTestId('btn-dismiss-invite').click();
        await blockedPage.getByTestId('nav-tab-settings').click();
        await openSettingsSection(blockedPage, 'ai');
        await expect(blockedPage.getByTestId('input-ai-apikey')).toHaveValue('');

        assertZeroErrors(blockedTracker);
      } finally {
        await blockedCtx.close();
      }

      // 6. Previously activated friend device reloads -> boot check auto-purges shared AI key & shows banner
      await activeFriendPage.reload();
      await expect(activeFriendPage.getByTestId('bottom-nav')).toBeVisible();
      const revokedBanner = activeFriendPage.getByTestId('invite-revoked-banner');
      await expect(revokedBanner).toBeVisible();
      await expect(revokedBanner).toContainText('已被签发者吊销');
      await assertNoHorizontalOverflow(activeFriendPage, 'active-friend-revoked-banner');

      await activeFriendPage.getByTestId('btn-revoked-goto-settings').click();
      await expect(revokedBanner).toBeHidden();
      await openSettingsSection(activeFriendPage, 'ai');
      await expect(activeFriendPage.getByTestId('input-ai-apikey')).toHaveValue('');

      assertZeroErrors(activeFriendTracker);
    } finally {
      await activeFriendCtx.close();
    }
  });

  test('13. manual update check (positive + rate-limit negative) and in-app paste invite import', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();
    await openSettingsSection(page, 'dev');

    // Verify update card renders current version
    await expect(page.getByTestId('app-update-card')).toBeVisible();
    await expect(page.getByTestId('app-current-version')).toContainText(EXPECTED_APP_VERSION);

    // Positive path: GitHub Releases reports newer v9.9.0 with Android APK asset
    await page.route('https://api.github.com/repos/pengzuhao/openDict/releases/latest', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tag_name: 'v9.9.0',
          name: 'openDict v9.9.0',
          html_url: 'https://github.com/pengzuhao/openDict/releases/tag/v9.9.0',
          published_at: '2026-12-28T06:00:00Z',
          body: '- Native Android AI HTTP transport\n- Manual APK update checker',
          assets: [
            {
              name: 'openDict-v9.9.0-android.apk',
              browser_download_url:
                'https://github.com/pengzuhao/openDict/releases/download/v9.9.0/openDict-v9.9.0-android.apk',
              size: 3_670_016,
            },
          ],
        }),
      }),
    );

    await page.getByTestId('btn-check-update').click();
    await expect(page.getByTestId('app-update-available')).toBeVisible();
    await expect(page.getByTestId('app-update-available')).toContainText(
      `${EXPECTED_APP_VERSION} → v9.9.0`,
    );
    const downloadLink = page.getByTestId('link-download-update');
    await expect(downloadLink).toBeVisible();
    await expect(downloadLink).toHaveAttribute(
      'href',
      'https://github.com/pengzuhao/openDict/releases/download/v9.9.0/openDict-v9.9.0-android.apk',
    );
    await assertNoHorizontalOverflow(page, 'settings-update-available');

    // Negative path: GitHub API returns 403 rate limit AND static Pages fallback fails -> explicit error + fallback Releases link
    tracker.allowNetworkErrorUrls.push('https://api.github.com/repos/pengzuhao/openDict/releases/latest');
    tracker.allowNetworkErrorUrls.push('https://pengzuhao.github.io/openDict/latest-release.json');
    await page.unroute('https://api.github.com/repos/pengzuhao/openDict/releases/latest');
    await page.route('https://api.github.com/repos/pengzuhao/openDict/releases/latest', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"rate limit"}' }),
    );
    await page.route('https://pengzuhao.github.io/openDict/latest-release.json', (route) =>
      route.fulfill({ status: 503, contentType: 'text/plain', body: 'unavailable' }),
    );
    await page.getByTestId('btn-check-update').click();
    await expect(page.getByTestId('app-update-error')).toBeVisible();
    await expect(page.getByTestId('app-update-error')).toContainText('频率限制');
    await expect(page.getByTestId('link-fallback-releases')).toHaveAttribute(
      'href',
      'https://github.com/pengzuhao/openDict/releases/latest',
    );

    // In-app paste invite link import (for Android APK without URL bar)
    await openSettingsSection(page, 'ai');
    await page.getByTestId('btn-open-import-invite').click();
    await expect(page.getByTestId('import-invite-panel')).toBeVisible();

    // Negative: invalid text shows validation message
    await page.getByTestId('input-import-invite').fill('invalid-text');
    await page.getByTestId('btn-submit-import-invite').click();
    await expect(page.getByTestId('import-invite-error')).toBeVisible();

    // Positive: pasting #cfg=... opens UnlockInviteModal
    const fakePayload = 'AwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    await page
      .getByTestId('input-import-invite')
      .fill(`https://pengzuhao.github.io/openDict/#cfg=${fakePayload}`);
    await page.getByTestId('btn-submit-import-invite').click();
    await expect(page.getByTestId('invite-unlock-modal')).toBeVisible();
    await page.getByTestId('btn-dismiss-invite').click();
    await assertNoHorizontalOverflow(page, 'settings-import-invite');
  });

  test('14. Scheme A 200-chapter scale: exam-skill pills filter cleanly & jump to Ch.80 with zero overflow', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-chapters').click();
    await waitForCoreHydrated(page);

    // Horizontal card strip must stay completely gone
    await expect(page.getByTestId('chapter-cards-strip')).toHaveCount(0);
    await expect(page.getByTestId('chapters-directory-panel')).toBeVisible();
    await expect(page.getByTestId('chapters-directory-count')).toContainText('200');
    await assertNoHorizontalOverflow(page, 'scheme-a-200-chapters');

    // First 20-chapter bucket is expanded by default with >= 6 visible chapters on screen
    await expect(page.getByTestId('chapter-bucket-1-20')).toBeVisible();
    for (let ch = 1; ch <= 6; ch += 1) {
      await expect(page.getByTestId(`chapter-row-${ch}`)).toBeVisible();
    }

    // Verify all 5 single-row exam-skill filter pills fit >=40px height without clipping/overflow
    const skillIds = [
      'skill-filter-all',
      'skill-filter-listening',
      'skill-filter-reading',
      'skill-filter-writing',
      'skill-filter-speaking',
    ] as const;
    for (const id of skillIds) {
      const pill = page.getByTestId(id);
      await expect(pill).toBeVisible();
      const box = await pill.boundingBox();
      expect(box, `Missing boundingBox for ${id}`).not.toBeNull();
      expect(box!.height, `${id} height should be >= 40px`).toBeGreaterThanOrEqual(40);
    }

    const parseDirCount = async (): Promise<number> => {
      const text = await page.getByTestId('chapters-directory-count').innerText();
      const match = text.match(/(\d+)/);
      return match ? Number(match[1]) : -1;
    };

    for (const skill of ['listening', 'reading', 'writing', 'speaking'] as const) {
      await page.getByTestId(`skill-filter-${skill}`).click();
      await expect(page.getByTestId(`skill-filter-${skill}`)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      const count = await parseDirCount();
      expect(count, `Skill filter "${skill}" should return >0 chapters`).toBeGreaterThan(0);
      expect(count, `Skill filter "${skill}" should filter <200 chapters`).toBeLessThan(200);
      await assertNoHorizontalOverflow(page, `scheme-a-skill-${skill}`);
    }

    // Reset to all & jump directly to Ch.80
    await page.getByTestId('skill-filter-all').click();
    expect(await parseDirCount()).toBe(200);

    await page.getByTestId('chapter-jump-input').fill('80');
    await page.getByTestId('btn-chapter-jump').click();
    await expect(page.getByTestId('chapter-bucket-61-80')).toBeVisible();
    await expect(page.getByTestId('chapter-row-80')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'scheme-a-jump-ch80');

    // Sequential jump 80 -> 195 + invalid jump 999 feedback
    await page.getByTestId('chapter-jump-input').fill('195');
    await page.getByTestId('btn-chapter-jump').click();
    await expect(page.getByTestId('chapter-row-195')).toBeVisible();
    await page.getByTestId('chapter-jump-input').fill('999');
    await page.getByTestId('btn-chapter-jump').click();
    await expect(page.getByTestId('chapter-jump-error')).toContainText('1–200');

    // Switch to All Words segment: 4,000 words with batched rendering
    await page.getByTestId('chapters-seg-words').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 4000 词');
    await expect(page.getByTestId('btn-load-more-words')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'scheme-a-words-4000');
  });

  test('15. Pack Manager Drawer: failed download shows Chinese error & retry; install -> study & wordbook -> uninstall keeps wordbook -> reinstall restores progress', async ({
    page,
  }) => {
    const optionalPackId = 'ielts-listening-scenarios';
    const optionalPackPattern = `**/data/packs/${optionalPackId}/**`;

    await bootApp(page);
    await page.getByTestId('nav-tab-chapters').click();
    await waitForCoreHydrated(page);

    // Open Pack Manager Drawer
    await page.getByTestId('btn-open-pack-manager').click();
    const drawer = page.getByTestId('pack-manager-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('pack-card-ielts-core')).toContainText('内置核心 · 不可卸载');
    await expect(drawer.getByTestId('btn-uninstall-pack-ielts-core')).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'pack-manager-open');

    // Negative path: fail optional pack shard requests -> explicit Chinese error & 一键重试 button
    tracker.allowNetworkErrorUrls.push(
      new URL(`/data/packs/${optionalPackId}/`, page.url()).href,
    );
    await page.route(optionalPackPattern, (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'mock failure' }),
    );

    const optCard = drawer.getByTestId(`pack-card-${optionalPackId}`);
    await expect(optCard).toBeVisible();
    const downloadBtn = drawer.getByTestId(`btn-download-pack-${optionalPackId}`);
    await downloadBtn.click();

    const errorAlert = optCard.getByRole('alert');
    await expect(errorAlert).toBeVisible({ timeout: 10_000 });
    expect(await errorAlert.innerText()).toMatch(/[\u4e00-\u9fa5]/);
    await expect(downloadBtn).toContainText('一键重试');

    // Positive path: restore network route -> click 一键重试 -> pack installs cleanly
    await page.unroute(optionalPackPattern);
    await downloadBtn.click();

    await expect(optCard).toContainText('已安装', { timeout: 20_000 });
    await expect(drawer.getByTestId(`btn-use-pack-${optionalPackId}`)).toBeVisible();
    await expect(drawer.getByTestId(`btn-uninstall-pack-${optionalPackId}`)).toBeVisible();

    // Switch active pack to ielts-listening-scenarios
    await drawer.getByTestId(`btn-use-pack-${optionalPackId}`).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByTestId('pack-switcher-btn')).toContainText('听力专项');

    // Learn word 1 (added to Wordbook -> kept inline on uninstall) and word 2 (NOT in Wordbook -> archived & restored on reinstall)
    await page.getByTestId('btn-start-chapter-1').click();
    await expect(page.getByTestId('today-study-page')).toBeVisible();
    const listeningWord = (await page.getByTestId('study-headword').innerText()).trim();
    expect(listeningWord.length).toBeGreaterThan(0);

    await page.getByTestId('study-toggle-wordbook').click();
    await expect(page.getByTestId('study-toggle-wordbook')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(listeningWord);
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('today-progress-strip')).toContainText('已学 2 / 20');

    // Uninstall optional pack with inline confirmation
    await page.getByTestId('nav-tab-chapters').click();
    await page.getByTestId('btn-open-pack-manager').click();
    await expect(drawer).toBeVisible();
    await drawer.getByTestId(`btn-uninstall-pack-${optionalPackId}`).click();
    await expect(optCard).toContainText('生词本与已编辑词条永久保留，其余已学进度自动归档，重装后无损恢复');
    await drawer.getByTestId(`btn-confirm-uninstall-${optionalPackId}`).click();
    await expect(optCard).toContainText('已卸载', { timeout: 10_000 });
    await drawer.getByTestId('btn-close-pack-manager').click();

    // Wordbook item from uninstalled pack MUST remain visible offline
    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId(`wordbook-item-${listeningWord.toLowerCase()}`)).toBeVisible();

    // Reinstall optional pack -> verify BOTH kept wordbook progress & archived non-wordbook progress restored
    await page.getByTestId('nav-tab-chapters').click();
    await page.getByTestId('btn-open-pack-manager').click();
    await expect(drawer).toBeVisible();
    await drawer.getByTestId(`btn-download-pack-${optionalPackId}`).click();
    await expect(optCard).toContainText('已安装', { timeout: 20_000 });
    await drawer.getByTestId(`btn-use-pack-${optionalPackId}`).click();
    await expect(drawer).toBeHidden();

    await expect(page.getByTestId('pack-switcher-btn')).toContainText('听力专项');
    await expect(page.getByTestId('chapter-row-1')).toContainText('已学 2/20');
  });

  test('13. Variant A: example audio rate toggle, persistent mnemonic edit, stacked derivative collect, chop+undo, and commuter radio blind mode', async ({
    page,
  }) => {
    await bootApp(page);
    const rootWord = (await page.getByTestId('study-headword').innerText()).trim();
    expect(rootWord.length).toBeGreaterThan(0);

    // 1. Expand card -> ExampleAudioRow playback button & 0.75x / 1.0x rate toggle, zero horizontal overflow
    await page.getByTestId('study-reveal-area').click();
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();
    await expect(page.getByTestId('attr-examples')).toBeVisible();

    const firstPlayBtn = page.getByTestId('example-audio-play-btn').first();
    const firstRateBtn = page.getByTestId('example-audio-rate-btn').first();
    await expect(firstPlayBtn).toBeVisible();
    await expect(firstRateBtn).toBeVisible();
    await expect(firstRateBtn).toContainText('1.0x');
    await firstRateBtn.click();
    await expect(firstRateBtn).toContainText('0.75x');
    await firstRateBtn.click();
    await expect(firstRateBtn).toContainText('1.0x');
    await assertNoHorizontalOverflow(page, 'variant-a-revealed-card');

    // 2. Mnemonic inline edit & persistence across reload
    const customMnemonic = 'E2E 助记：al- 加强 + levis 轻 = 减轻负担';
    await page.getByTestId('mnemonic-edit-btn').click();
    await expect(page.getByTestId('mnemonic-input')).toBeVisible();
    await page.getByTestId('mnemonic-input').fill(customMnemonic);
    await page.getByTestId('mnemonic-save-btn').click();
    await expect(page.getByTestId('mnemonic-input')).toBeHidden({ timeout: 15_000 });
    await expect(page.getByTestId('mnemonic-card')).toContainText(customMnemonic);

    await page.reload();
    await expect(page.getByTestId('today-study-page')).toBeVisible();
    await expect(page.getByTestId('study-headword')).toHaveText(rootWord);
    await page.getByTestId('study-reveal-area').click();
    await expect(page.getByTestId('mnemonic-card')).toContainText(customMnemonic);

    // 3. Stacked derivative navigation + uncollected derivative collection
    const derivativesSection = page.getByTestId('attr-derivatives');
    await expect(derivativesSection).toBeVisible();
    const uncollectedDeriv = derivativesSection.getByTestId('derivative-item-alleviative');
    const targetDeriv =
      (await uncollectedDeriv.count()) > 0
        ? uncollectedDeriv
        : derivativesSection.locator('[data-testid^="derivative-item-"]').first();
    await targetDeriv.click();

    const sheet = page.getByTestId('word-detail-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('detail-breadcrumb-back')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'variant-a-derivative-sheet');

    const collectBtn = sheet.getByTestId('derivative-collect-btn');
    if (await collectBtn.isVisible().catch(() => false)) {
      await expect(collectBtn).toContainText('收录到自定义词库 + 加入生词本');
      await collectBtn.click();
      // Switches in place from uncollected preview to full word entry card
      await expect(sheet.getByTestId('derivative-preview-card')).toHaveCount(0);
      await expect(sheet.getByTestId('detail-wordbook-rating-section')).toBeVisible();
    }

    // Back via breadcrumb returns to root word frame inside stack
    await sheet.getByTestId('detail-breadcrumb-back').click();
    await expect(sheet).toContainText(rootWord);
    await sheet.getByTestId('detail-close-btn').click();
    await expect(sheet).toBeHidden();

    // 4. Chop word + lossless undo toast
    const chopBtn = page.getByTestId('btn-chop-word');
    await expect(chopBtn).toBeVisible();
    await chopBtn.click();

    const undoToast = page.getByTestId('toast-undo-chop');
    await expect(undoToast).toBeVisible();
    await expect(page.getByTestId('study-headword')).not.toHaveText(rootWord);
    await undoToast.getByRole('button', { name: /撤销/ }).click();
    await expect(page.getByTestId('study-headword')).toHaveText(rootWord);
    await expect(page.getByTestId('btn-chop-word')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('btn-chop-word')).toHaveText('斩');

    // 5. CommuterRadioBar open, blind mode toggle, and close
    await page.getByTestId('btn-toggle-radio').click();
    const radioBar = page.getByTestId('commuter-radio-bar');
    await expect(radioBar).toBeVisible();
    await expect(radioBar.getByTestId('commuter-radio-word')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'variant-a-radio-open');

    await radioBar.getByTestId('commuter-radio-blind').click();
    await expect(radioBar.getByTestId('commuter-radio-word')).toHaveCount(0);
    await expect(radioBar.getByTestId('commuter-radio-blind-hint')).toBeVisible();

    await radioBar.getByTestId('commuter-radio-close').click();
    await expect(radioBar).toBeHidden();
  });

  test('today study top strip stays non-overlapping and single-line across mobile & desktop frames', async ({
    page,
  }, testInfo) => {
    const tracker = attachErrorTracker(page);
    await bootApp(page);

    // Trigger all status badges simultaneously (chapter, learned count, wordbook count)
    await page.getByTestId('study-toggle-wordbook').click();
    await page.getByTestId('study-mark-learned').click();
    await expect(page.getByTestId('today-progress-strip')).toContainText('已学 1 / 20');
    await expect(page.getByTestId('today-progress-strip')).toContainText('生词本 1');

    const assertTopStripLayout = async (label: string) => {
      const progressStrip = page.getByTestId('today-progress-strip');
      const radioBtn = page.getByTestId('btn-toggle-radio');
      const chapterSelect = page.getByTestId('today-chapter-select');
      const expandBtn = page.getByTestId('toggle-default-expanded');

      await expect(progressStrip).toBeVisible();
      await expect(radioBtn).toBeVisible();
      await expect(chapterSelect).toBeVisible();
      await expect(expandBtn).toBeVisible();

      const [progressBox, radioBox, selectBox, expandBox] = await Promise.all([
        progressStrip.boundingBox(),
        radioBtn.boundingBox(),
        chapterSelect.boundingBox(),
        expandBtn.boundingBox(),
      ]);

      expect(progressBox, `${label}: missing progressBox`).not.toBeNull();
      expect(radioBox, `${label}: missing radioBox`).not.toBeNull();
      expect(selectBox, `${label}: missing selectBox`).not.toBeNull();
      expect(expandBox, `${label}: missing expandBox`).not.toBeNull();

      // Row 1: progress strip and radio button must not overlap horizontally
      expect(
        progressBox!.x + progressBox!.width,
        `${label}: progressStrip overlaps radioBtn`,
      ).toBeLessThanOrEqual(radioBox!.x + 1);

      // Row 2: select must sit cleanly below Row 1 (progressStrip and radioBtn)
      const row1Bottom = Math.max(
        progressBox!.y + progressBox!.height,
        radioBox!.y + radioBox!.height,
      );
      expect(
        row1Bottom,
        `${label}: Row 1 overlaps chapter select (row1Bottom=${row1Bottom}, selectY=${selectBox!.y})`,
      ).toBeLessThanOrEqual(selectBox!.y + 1);

      // Row 2: chapter select and default-expanded button must not overlap horizontally
      expect(
        selectBox!.x + selectBox!.width,
        `${label}: chapterSelect overlaps expandBtn`,
      ).toBeLessThanOrEqual(expandBox!.x + 1);

      // Every direct span inside today-progress-strip must stay single-line (no vertical CJK wrap)
      const spans = progressStrip.locator(':scope > span');
      const spanCount = await spans.count();
      expect(spanCount, `${label}: expected >= 3 status spans`).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < spanCount; i += 1) {
        const span = spans.nth(i);
        const box = await span.boundingBox();
        const text = (await span.innerText()).trim();
        expect(box, `${label}: missing box for span "${text}"`).not.toBeNull();
        expect(
          box!.height,
          `${label}: status span "${text}" wrapped vertically (height=${box!.height})`,
        ).toBeLessThanOrEqual(32);
      }

      await assertNoHorizontalOverflow(page, label);
    };

    if (testInfo.project.name === 'desktop') {
      await page.getByTestId('layout-btn-mobile').click();
      await assertTopStripLayout('today-strip-desktop-mobile-frame');

      await page.getByTestId('layout-btn-wide').click();
      await assertTopStripLayout('today-strip-desktop-wide-frame');
    } else {
      await assertTopStripLayout('today-strip-mobile');
    }

    assertZeroErrors(tracker);
  });
});
