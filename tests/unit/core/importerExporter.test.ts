import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenDictDB, ensureSeedData, getSettings, saveCheckPlan, saveSettings } from '../../../src/db';
import { applyReviewToWord, markWordLearnedInChapter } from '../../../src/core/srs';
import {
  commitImport,
  parseCsvRows,
  previewImport,
} from '../../../src/core/importer';
import {
  BACKUP_SCHEMA_VERSION,
  buildExportBackup,
  exportBackupJson,
  exportFile,
  exportWordsToCsv,
} from '../../../src/core/exporter';
import { createAdminDraftWord, saveAdminDraft } from '../../../src/core/publishPipeline';
import type { AiCheckPlan, WordEntry } from '../../../src/types';

let testDb: OpenDictDB;

beforeEach(() => {
  testDb = new OpenDictDB(`OpenDictTest_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  await testDb.delete();
});

describe('RFC 4180 CSV, TXT & JSON import', () => {
  it('parses quoted commas, escaped quotes, and compound POS in CSV', () => {
    const csv = [
      'word,pos,meaning,example,uk,us,isHighFreq,topics',
      'adapt,vt.&vi.,"使适应，""调整"" (to)","Coastal towns, facing storms, must adapt.",/əˈdæpt/,/əˈdæpt/,true,environment;society',
      'comply,vi.,"遵守 (with)","Factories must comply with rules.",/kəmˈplaɪ/,/kəmˈplaɪ/,1,government',
    ].join('\r\n');

    const rows = parseCsvRows(csv);
    expect(rows).toHaveLength(3);
    expect(rows[1][2]).toBe('使适应，"调整" (to)');

    const preview = previewImport(csv, { format: 'csv' });
    expect(preview.validWords).toHaveLength(2);
    expect(preview.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(preview.validWords[0].pos).toEqual(['vt.', 'vi.']);
    expect(preview.validWords[0].posMeanings[0].pattern).toBe('vt. + to');
    expect(preview.validWords[0].topics).toEqual(['environment', 'society']);
    expect(preview.validWords[0].frequency).toBe('high');
    expect(preview.validWords[0].letterStructure).toBeTruthy();
  });

  it('parses TXT lists (tab, pipe, comments) and splits unassigned words into 20-word chapters', () => {
    const lines = ['# header comment'];
    for (let i = 1; i <= 45; i += 1) {
      lines.push(`word${i}\tvt.\t释义 ${i}`);
    }
    const preview = previewImport(lines.join('\n'), { format: 'txt', startChapter: 1 });
    expect(preview.validWords).toHaveLength(45);
    expect(preview.chapterRange).toEqual([1, 3]);
    expect(preview.validWords[0]).toMatchObject({ chapter: 1, orderInChapter: 1 });
    expect(preview.validWords[19]).toMatchObject({ chapter: 1, orderInChapter: 20 });
    expect(preview.validWords[20]).toMatchObject({ chapter: 2, orderInChapter: 1 });
    expect(preview.validWords[44]).toMatchObject({ chapter: 3, orderInChapter: 5 });
  });

  it('preserves existing SRS progress and learnedInChapter when merging duplicate words', async () => {
    const existing: WordEntry = {
      id: 'alleviate',
      word: 'alleviate',
      chapter: 1,
      orderInChapter: 1,
      letterStructure: 'al · le · vi · ate (al- + levis + -ate)',
      frequency: 'high',
      isHighFreq: true,
      topics: ['environment'],
      pos: ['vt.'],
      posMeanings: [{ pos: 'vt.', meaning: '缓解' }],
      phonetics: { uk: '/əˈliːvieɪt/' },
      collocations: [{ phrase: 'alleviate poverty', meaning: '缓解贫困' }],
      examples: [{ sentence: 'Parks alleviate heat.', translation: '公园缓解炎热。' }],
      derivatives: [{ word: 'alleviation', pos: 'n.', meaning: '缓解' }],
      learnedInChapter: true,
      bookStatus: 'known',
      inWordbook: true,
      srs: {
        reps: 4,
        intervalDays: 14,
        easeFactor: 2.7,
        dueDate: '2026-06-01',
        lastReviewedAt: '2026-05-18T00:00:00.000Z',
        lapses: 1,
      },
      source: 'builtin',
      publishedBy: 'builtin',
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2026-05-18T00:00:00.000Z',
    };
    await testDb.words.put(existing);

    const csv = 'word,pos,meaning,us\nalleviate,vt.,缓解压力,/əˈliːvieɪt/\nmitigate,vt.,缓和,/ˈmɪtɪɡeɪt/';
    const preview = previewImport(csv, {
      format: 'csv',
      existingWords: await testDb.words.toArray(),
    });
    expect(preview.newCount).toBe(1);
    expect(preview.duplicateCount).toBe(1);

    const res = await commitImport(preview, { database: testDb });
    expect(res.inserted).toBe(1);
    expect(res.updated).toBe(1);

    const merged = await testDb.words.get('alleviate');
    expect(merged?.srs).toEqual(existing.srs);
    expect(merged?.bookStatus).toBe('known');
    expect(merged?.inWordbook).toBe(true);
    expect(merged?.learnedInChapter).toBe(true);
    expect(merged?.phonetics.us).toBe('/əˈliːvieɪt/');
  });

  it('reports clear line-number errors for corrupted JSON and rows missing word', () => {
    const badJson = previewImport('{ "words": [ broken ', { format: 'json' });
    expect(badJson.validWords).toHaveLength(0);
    expect(badJson.issues[0].severity).toBe('error');
    expect(badJson.issues[0].message).toContain('JSON');

    const badCsv = 'word,pos,meaning\nvalidword,vt.,有效词\n,vt.,缺少单词的行\n';
    const csvPreview = previewImport(badCsv, { format: 'csv' });
    expect(csvPreview.validWords).toHaveLength(1);
    expect(csvPreview.issues.some((i) => i.line === 3 && i.severity === 'error')).toBe(true);

    const badJsonRows = JSON.stringify([
      { word: 'ok', pos: 'n.', meaning: '好' },
      { meaning: 'no word' },
    ]);
    const jsonPreview = previewImport(badJsonRows, { format: 'json' });
    expect(jsonPreview.validWords).toHaveLength(1);
    expect(jsonPreview.issues.some((i) => i.line === 2 && i.severity === 'error')).toBe(true);
  });

  it('parses bundled examples/ielts-sample.csv and examples/ielts-sample.txt cleanly with zero errors', () => {
    const csvContent = readFileSync(resolve(process.cwd(), 'examples/ielts-sample.csv'), 'utf-8');
    const csvPreview = previewImport(csvContent, { filename: 'ielts-sample.csv' });
    expect(csvPreview.validWords).toHaveLength(8);
    expect(csvPreview.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(csvPreview.validWords.find((w) => w.id === 'adapt')?.pos).toEqual(['vt.', 'vi.']);

    const txtContent = readFileSync(resolve(process.cwd(), 'examples/ielts-sample.txt'), 'utf-8');
    const txtPreview = previewImport(txtContent, { filename: 'ielts-sample.txt' });
    expect(txtPreview.validWords).toHaveLength(8);
    expect(txtPreview.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(txtPreview.validWords.find((w) => w.id === 'mediate')?.pos).toEqual(['vt.', 'vi.']);
  });
});

describe('Exporter security & 9-attribute round-trip', () => {
  it('strips apiKey from JSON backups by default and includes it only when explicitly requested', async () => {
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-super-secret-token-12345',
          model: 'gpt-4o-mini',
        },
      },
      testDb,
    );

    const defaultJson = await exportBackupJson({ database: testDb });
    expect(defaultJson).not.toContain('sk-super-secret-token-12345');
    const parsedDefault = JSON.parse(defaultJson);
    expect(parsedDefault.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsedDefault.includesApiKey).toBe(false);
    expect(parsedDefault.settings.ai.apiKey).toBe('');

    const optedIn = await buildExportBackup({ includeApiKey: true, database: testDb });
    expect(optedIn.includesApiKey).toBe(true);
    expect(optedIn.settings.ai.apiKey).toBe('sk-super-secret-token-12345');
  });

  it('round-trips all 9 word attributes, learnedInChapter, drafts, checkPlans & non-secret settings without overwriting local apiKey', async () => {
    await ensureSeedData(testDb);

    // Mutate built-in words, save a draft & checkPlan on Device A
    const alleviate = (await testDb.words.get('alleviate'))!;
    const comply = (await testDb.words.get('comply'))!;
    const reviewedKnown = applyReviewToWord(alleviate, 'known', new Date(2025, 5, 10)).updated;
    const reviewedKnownTwice = applyReviewToWord(reviewedKnown, 'known', new Date(2025, 5, 11)).updated;
    const reviewedForgot = applyReviewToWord(comply, 'forgot', new Date(2025, 5, 11)).updated;
    await testDb.words.bulkPut([reviewedKnownTwice, reviewedForgot]);
    await markWordLearnedInChapter('mitigate', true, testDb);

    const draft = createAdminDraftWord({ word: 'ameliorate', sourceRepo: 'demo/ielts' });
    await saveAdminDraft(draft, testDb);

    const plan: AiCheckPlan = {
      id: 'plan-1',
      title: '第 1 章定向抽查',
      summary: '聚焦高频易错动词',
      createdAt: '2025-05-11T08:00:00.000Z',
      origin: 'local',
      items: [
        {
          id: 'item-1',
          wordId: 'comply',
          word: 'comply',
          type: 'audio_spelling',
          reason: '生词本忘记标记',
          priority: 'high',
        },
      ],
    };
    await saveCheckPlan(plan, testDb);

    await saveSettings(
      {
        accent: 'us',
        theme: 'dark',
        dailyNewLimit: 30,
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-device-a-secret',
          model: 'gpt-4o-mini',
        },
      },
      testDb,
    );

    const backupJson = await exportBackupJson({ database: testDb });
    expect(backupJson).not.toContain('sk-device-a-secret');

    // Simulate Device B
    const freshDb = new OpenDictDB(`OpenDictFresh_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    try {
      await ensureSeedData(freshDb);
      await saveSettings(
        {
          accent: 'uk',
          dailyNewLimit: 20,
          ai: {
            provider: 'openai_compatible',
            baseUrl: 'https://api.device-b.example/v1',
            apiKey: 'sk-device-b-local-key',
            model: 'gpt-4o-mini',
          },
        },
        freshDb,
      );

      const existingWords = await freshDb.words.toArray();
      const preview = previewImport(backupJson, {
        fileName: 'opendict-backup.json',
        existingWords,
      });

      expect(preview.isOpenDictBackup).toBe(true);
      expect(preview.validWords).toHaveLength(100);
      expect(preview.draftWords).toHaveLength(1);
      expect(preview.checkPlans).toHaveLength(1);

      const commitRes = await commitImport(preview, { database: freshDb });
      expect(commitRes.draftWordsImported).toBe(1);
      expect(commitRes.checkPlansImported).toBe(1);

      const restoredAlleviate = await freshDb.words.get('alleviate');
      const restoredComply = await freshDb.words.get('comply');
      const restoredMitigate = await freshDb.words.get('mitigate');
      expect(restoredAlleviate?.bookStatus).toBe('known');
      expect(restoredAlleviate?.srs).toEqual(reviewedKnownTwice.srs);
      expect(restoredAlleviate?.letterStructure).toContain('levis');
      expect(restoredAlleviate?.collocations.length).toBeGreaterThanOrEqual(2);
      expect(restoredAlleviate?.examples[0].translation).toBeTruthy();
      expect(restoredAlleviate?.derivatives.length).toBeGreaterThanOrEqual(1);
      expect(restoredAlleviate?.aiExplanation).toBeTruthy();

      expect(restoredComply?.bookStatus).toBe('forgot');
      expect(restoredComply?.inWordbook).toBe(true);
      expect(restoredMitigate?.learnedInChapter).toBe(true);
      expect(restoredMitigate?.bookStatus).toBe('new');

      expect(await freshDb.draftWords.get(draft.id)).toBeDefined();
      expect(await freshDb.checkPlans.get('plan-1')).toBeDefined();

      // Non-secret preferences restored, local Device B API key untouched
      const freshSettings = await getSettings(freshDb);
      expect(freshSettings.accent).toBe('us');
      expect(freshSettings.theme).toBe('dark');
      expect(freshSettings.dailyNewLimit).toBe(30);
      expect(freshSettings.ai.apiKey).toBe('sk-device-b-local-key');
    } finally {
      await freshDb.delete();
    }
  });

  it('exports full 9-attribute CSV with RFC 4180 escaping that re-imports cleanly', async () => {
    await ensureSeedData(testDb);
    const alleviate = (await testDb.words.get('alleviate'))!;
    const scarce = (await testDb.words.get('scarce'))!;

    const csv = exportWordsToCsv([alleviate, scarce]);
    expect(csv).toContain('letterStructure');
    expect(csv).toContain('derivatives');
    expect(csv).toContain('aiExplanation');

    const reimported = previewImport(csv, { format: 'csv' });
    expect(reimported.validWords).toHaveLength(2);
    const rAlleviate = reimported.validWords.find((w) => w.id === 'alleviate')!;
    const rScarce = reimported.validWords.find((w) => w.id === 'scarce')!;
    expect(rAlleviate.frequency).toBe('high');
    expect(rAlleviate.letterStructure).toContain('levis');
    expect(rAlleviate.collocations.length).toBeGreaterThanOrEqual(2);
    expect(rAlleviate.examples[0].translation).toBeTruthy();
    expect(rAlleviate.derivatives[0].word).toBe('alleviation');
    expect(rAlleviate.aiExplanation).toBeTruthy();
    expect(rScarce.frequency).toBe('low');
    expect(rScarce.isHighFreq).toBe(false);
  });

  it('falls back to clipboard when share and URL.createObjectURL are unavailable', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = navigator.clipboard;
    const originalCreateObjectUrl = URL.createObjectURL;

    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    // @ts-expect-error testing fallback when createObjectURL is absent
    URL.createObjectURL = undefined;

    try {
      const result = await exportFile({
        filename: 'backup.json',
        content: '{"ok":true}',
        mimeType: 'application/json',
      });
      expect(result).toEqual({ ok: true, method: 'clipboard' });
      expect(writeText).toHaveBeenCalledWith('{"ok":true}');
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        configurable: true,
      });
    }
  });
});

describe('3,400-word scale batch import & MultiEntry filter benchmark', () => {
  it('imports 3,400 IELTS words in 500-word batches and filters via IndexedDB MultiEntry indexes quickly', async () => {
    const rows = ['word,pos,meaning,isHighFreq,topics'];
    const posCycle = ['vt.', 'vi.', 'vt.&vi.', 'n.', 'adj.', 'adv.', 'prep.'];
    const topicCycle = ['environment', 'technology', 'education', 'government', 'health'];

    for (let i = 1; i <= 3400; i += 1) {
      const pos = posCycle[(i - 1) % posCycle.length];
      const topic = topicCycle[(i - 1) % topicCycle.length];
      const highFreq = i % 2 === 0 ? 'true' : 'false';
      rows.push(`ieltsword${i},${pos},"核心释义 ${i} (+ sth.)",${highFreq},${topic}`);
    }

    const start = performance.now();
    const preview = previewImport(rows.join('\n'), { format: 'csv', startChapter: 1 });
    expect(preview.validWords).toHaveLength(3400);
    expect(preview.chapterRange).toEqual([1, 170]); // 3400 / 20 = 170 chapters

    const commitRes = await commitImport(preview, { database: testDb, batchSize: 500 });
    expect(commitRes.inserted).toBe(3400);
    expect(await testDb.words.count()).toBe(3400);

    const vtWords = await testDb.words.where('pos').equals('vt.').toArray();
    const viWords = await testDb.words.where('pos').equals('vi.').toArray();
    const ch170 = await testDb.words.where('chapter').equals(170).toArray();
    const envWords = await testDb.words.where('topics').equals('environment').toArray();
    const elapsedMs = performance.now() - start;

    expect(vtWords.length).toBeGreaterThan(900);
    expect(viWords.length).toBeGreaterThan(900);
    expect(ch170).toHaveLength(20);
    expect(envWords.length).toBe(680);
    expect(elapsedMs).toBeLessThan(10000);
  });
});
