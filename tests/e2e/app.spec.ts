import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '..', '..');
const SAMPLE_CSV_PATH = path.join(REPO_ROOT, 'examples', 'ielts-sample.csv');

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

async function bootApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('bottom-nav')).toBeVisible();
  await expect(page.getByTestId('today-study-page')).toBeVisible();
  await expect(page.getByTestId('study-card')).toBeVisible();
}

test.describe('OpenDict Dual-Viewport E2E Suite', () => {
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

  test('cold start loads 5 chapters / 100 built-in words, switches all 5 tabs with >=44px tap targets and zero horizontal overflow', async ({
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

    // Switch through all 5 tabs and verify layout + overflow on each
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId('nav-tab-chapters')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('chapters-page')).toBeVisible();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 100 词');
    for (let ch = 1; ch <= 5; ch += 1) {
      await expect(page.getByTestId(`chapter-card-${ch}`)).toBeVisible();
    }
    await assertNoHorizontalOverflow(page, 'chapters');

    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId('nav-tab-wordbook')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('wordbook-page')).toBeVisible();
    await expect(page.getByTestId('wordbook-empty-state')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'wordbook');

    await page.getByTestId('nav-tab-studio').click();
    await expect(page.getByTestId('nav-tab-studio')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('tab-story')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio');

    await page.getByTestId('nav-tab-settings').click();
    await expect(page.getByTestId('nav-tab-settings')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('btn-export-json')).toBeVisible();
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

  test('today study: reveal card, rate forgot/fuzzy/known, reload and verify IndexedDB persistence', async ({
    page,
  }) => {
    await bootApp(page);

    // Primary rating buttons must meet >= 44px tap target requirement
    for (const rateId of ['rate-forgot', 'rate-fuzzy', 'rate-known'] as const) {
      const box = await page.getByTestId(rateId).boundingBox();
      expect(box, `Missing boundingBox for ${rateId}`).not.toBeNull();
      expect(box!.height, `${rateId} height should be >= 44px`).toBeGreaterThanOrEqual(44);
    }

    // Word 1 -> Reveal & Rate "忘记" (forgot)
    const word1 = (await page.getByTestId('study-headword').innerText()).trim();
    expect(word1.length).toBeGreaterThan(0);
    await expect(page.getByTestId('study-reveal-area')).toBeVisible();
    await page.getByTestId('study-reveal-area').click();
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();

    // Regression: on 390x844 mobile viewport, rating dock must stay within viewport after reveal without scrolling
    const viewport = page.viewportSize();
    if (viewport && viewport.width <= 480) {
      const ratingBarBox = await page.getByTestId('study-rating-bar').boundingBox();
      expect(ratingBarBox, 'Missing boundingBox for study-rating-bar after reveal').not.toBeNull();
      expect(ratingBarBox!.y).toBeGreaterThanOrEqual(0);
      expect(
        ratingBarBox!.y + ratingBarBox!.height,
        `study-rating-bar pushed below mobile fold: bottom=${ratingBarBox!.y + ratingBarBox!.height} > ${viewport.height}`,
      ).toBeLessThanOrEqual(viewport.height + 1);
    }

    await page.getByTestId('rate-forgot').click();
    await expect(page.getByTestId('study-toast')).toContainText('已加入单词本');
    await expect(page.getByTestId('study-headword')).not.toHaveText(word1);

    // Word 2 -> Reveal & Rate "模糊" (fuzzy)
    const word2 = (await page.getByTestId('study-headword').innerText()).trim();
    expect(word2).not.toBe(word1);
    await page.getByTestId('study-reveal-area').click();
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();
    await page.getByTestId('rate-fuzzy').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(word2);

    // Word 3 -> Reveal & Rate "认识" (known)
    const word3 = (await page.getByTestId('study-headword').innerText()).trim();
    expect(word3).not.toBe(word2);
    await page.getByTestId('study-reveal-area').click();
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();
    await page.getByTestId('rate-known').click();
    await expect(page.getByTestId('study-headword')).not.toHaveText(word3);

    // Reload browser and confirm IndexedDB persisted ratings & wordbook state
    await page.reload();
    await bootApp(page);

    // Progress strip should reflect 3 learned words in Chapter 1 and 1 due word (forgot due today)
    await expect(page.getByTestId('today-progress-strip')).toContainText('先清旧词 (1)');
    await expect(page.getByTestId('today-progress-strip')).toContainText('3/20');

    // Wordbook should persist both forgot (word1) and fuzzy (word2)
    await page.getByTestId('nav-tab-wordbook').click();
    await expect(page.getByTestId('wordbook-list')).toBeVisible();
    await expect(page.getByTestId(`wordbook-item-${word1.toLowerCase()}`)).toBeVisible();
    await expect(page.getByTestId(`wordbook-item-${word2.toLowerCase()}`)).toBeVisible();
    await expect(page.getByTestId('wordbook-filter-forgot')).toContainText('1');
    await expect(page.getByTestId('wordbook-filter-fuzzy')).toContainText('1');

    // Chapters progress card should also persist Ch.1 3/20
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId('chapter-card-1')).toContainText('3/20');
    await expect(page.getByTestId('chapter-card-1')).toContainText('学习中');
  });

  test('chapters: filter by vt. / vi. / High-Freq / Topic and open word detail sheet', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 100 词');

    const getResultCount = async (): Promise<number> => {
      const text = await page.getByTestId('chapters-result-count').innerText();
      const match = text.match(/(\d+)/);
      return match ? Number(match[1]) : -1;
    };

    // Filter by vt.
    await page.getByTestId('pos-filter-vt').click();
    const vtCount = await getResultCount();
    expect(vtCount).toBeGreaterThan(0);
    expect(vtCount).toBeLessThan(100);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('vt.');

    // Filter by vi.
    await page.getByTestId('pos-filter-vi').click();
    const viCount = await getResultCount();
    expect(viCount).toBeGreaterThan(0);
    expect(viCount).toBeLessThan(100);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('vi.');

    // Reset POS, toggle High-Freq + Topic (environment)
    await page.getByTestId('pos-filter-all').click();
    expect(await getResultCount()).toBe(100);

    await page.getByTestId('filter-high-freq').click();
    const highFreqCount = await getResultCount();
    expect(highFreqCount).toBeGreaterThan(0);
    expect(highFreqCount).toBeLessThan(100);
    await expect(page.locator('[data-testid^="word-row-"]').first()).toContainText('高频');

    await page.getByTestId('filter-topic').selectOption('environment');
    const envHighFreqCount = await getResultCount();
    expect(envHighFreqCount).toBeGreaterThan(0);
    expect(envHighFreqCount).toBeLessThanOrEqual(highFreqCount);

    // Open word detail sheet from filtered list
    const firstRow = page.locator('[data-testid^="word-row-"]').first();
    await firstRow.click();
    const detailSheet = page.getByTestId('word-detail-sheet');
    await expect(detailSheet).toBeVisible();
    await expect(detailSheet.getByTestId('tab-word-analysis')).toBeVisible();
    await expect(detailSheet.getByTestId('tab-word-paraphrase')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'chapters-detail-sheet');

    await page.getByTestId('detail-close-btn').click();
    await expect(detailSheet).toBeHidden();
  });

  test('studio: curated Ch.1 AI story popover, cloze fill/check, dictation wrong-spelling diff, and reverse recall', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-studio').click();

    // 1. Curated Ch.1 AI story renders
    await expect(page.getByText('The River That Learned to Breathe Again')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-story');

    // 2. Tap highlighted target word in paragraph 1 -> verify POS / meaning popover appears INSIDE viewport
    const para1Word = page.getByTestId('story-word-deforestation').first();
    await expect(para1Word).toBeVisible();
    await para1Word.click();
    const popover = page.getByTestId('story-word-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText('deforestation');
    await expect(popover).toContainText('n.');

    // Regression: on 390x844 mobile viewport, lookup sheet must be inside viewport (not off-screen at article bottom)
    const viewport = page.viewportSize();
    if (viewport && viewport.width <= 480) {
      const popoverBox = await popover.boundingBox();
      expect(popoverBox, 'Missing boundingBox for story-word-popover').not.toBeNull();
      expect(popoverBox!.y).toBeGreaterThanOrEqual(0);
      expect(
        popoverBox!.y + popoverBox!.height,
        `story-word-popover rendered off-screen: bottom=${popoverBox!.y + popoverBox!.height} > ${viewport.height}`,
      ).toBeLessThanOrEqual(viewport.height + 1);
    }

    // 3. Toggle Cloze -> fill one right + one wrong -> check score
    await page.getByTestId('toggle-cloze').click();
    const clozeInputs = page.locator('[data-testid^="cloze-input-"]');
    const blankCount = await clozeInputs.count();
    expect(blankCount).toBeGreaterThanOrEqual(5);

    // Fill the 'alleviate' blank correctly and the first different blank wrongly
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

    // 4. Switch to Dictation -> intentionally submit wrong spelling -> verify character diff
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

    // 5. Switch to Reverse Recall -> hint + submit answer -> verify result
    await page.getByTestId('tab-recall').click();
    await expect(page.getByTestId('recall-input')).toBeVisible();
    await page.getByTestId('btn-recall-hint').click();
    await page.getByTestId('recall-input').fill('alleviate');
    await page.getByTestId('btn-recall-check').click();
    await expect(page.getByTestId('recall-result')).toBeVisible();
    await expect(page.getByTestId('btn-recall-next')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'studio-recall');
  });

  test('settings: CSV dry-run import increases word count and JSON export strips apiKey by default', async ({
    page,
  }) => {
    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();

    // Save a secret API key first to prove default JSON export truly strips it
    const secretKey = 'sk-opendict-e2e-secret-9999';
    await page.getByTestId('input-ai-apikey').fill(secretKey);
    await page.getByTestId('btn-save-ai').click();
    await expect(page.getByText('AI 配置已保存至本地 IndexedDB')).toBeVisible();

    // Upload examples/ielts-sample.csv via hidden file input
    await page.getByTestId('import-file-input').setInputFiles(SAMPLE_CSV_PATH);

    // Dry-run preview renders (8 rows: 7 new + 1 duplicate 'allocate')
    const previewPanel = page.getByTestId('import-preview-panel');
    await expect(previewPanel).toBeVisible();
    await expect(previewPanel).toContainText('导入预检结果（CSV）');
    await expect(previewPanel).toContainText('+7');
    await expect(previewPanel).toContainText('1 合并');

    // Confirm import and verify word count increases from 100 -> 107
    await page.getByTestId('btn-confirm-import').click();
    await expect(page.getByTestId('import-success-banner')).toBeVisible();
    await expect(page.getByTestId('import-success-banner')).toContainText('新增 7 词');

    // Verify Chapters tab reflects 107 total words
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId('chapters-result-count')).toHaveText('共 107 词');

    // Return to Settings and verify JSON export strips apiKey by default
    await page.getByTestId('nav-tab-settings').click();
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
    expect(backup.words.length).toBe(107);
  });

  test('negative path: invalid AI endpoint shows honest Chinese error banner without crashing or losing curated cache', async ({
    page,
  }) => {
    // Allow only Chromium's native network console log for our intentionally unreachable port 1
    tracker.allowNetworkErrorUrls.push('http://127.0.0.1:1');

    await bootApp(page);
    await page.getByTestId('nav-tab-settings').click();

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

  test('desktop keyboard shortcuts: Space reveals card and 3 rates known', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Keyboard shortcuts are verified on desktop');

    await bootApp(page);

    const firstWord = (await page.getByTestId('study-headword').innerText()).trim();
    await expect(page.getByTestId('study-reveal-area')).toBeVisible();
    await expect(page.getByTestId('study-revealed-content')).toBeHidden();

    // Press Space to reveal meanings
    await page.keyboard.press('Space');
    await expect(page.getByTestId('study-revealed-content')).toBeVisible();

    // Press 3 to rate "known"
    await page.keyboard.press('3');
    await expect(page.getByTestId('study-headword')).not.toHaveText(firstWord);
    await expect(page.getByTestId('today-progress-strip')).toContainText('1/20');

    // Confirm persistence in Chapters view (known badge on firstWord)
    await page.getByTestId('nav-tab-chapters').click();
    await expect(page.getByTestId(`word-row-${firstWord.toLowerCase()}`)).toContainText('认识');
  });
});
