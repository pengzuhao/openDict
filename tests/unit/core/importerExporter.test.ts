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
  CAPACITOR_CLIPBOARD_EXPORT_MESSAGE,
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
    // Rich existing 9-attribute fields MUST NOT be overwritten by barebones CSV defaults
    expect(merged?.letterStructure).toBe(existing.letterStructure);
    expect(merged?.frequency).toBe('high');
    expect(merged?.isHighFreq).toBe(true);
    expect(merged?.collocations).toEqual(existing.collocations);
    expect(merged?.examples).toEqual(existing.examples);
    expect(merged?.derivatives).toEqual(existing.derivatives);
  });

  it('enforces strict 20-word per-pack chapter cap by auto-slotting custom imports into custom Ch.1 and overflowing full custom Ch.1 to Ch.2', async () => {
    await ensureSeedData(testDb);
    const existingWords = await testDb.words.toArray();
    expect(existingWords.filter((w) => w.packId === 'ielts-core' && w.chapter === 1)).toHaveLength(20);

    // ielts-core Ch.1..5 are full (100 words), so 3 brand new non-builtin words land in custom Ch.1 slots 1..3
    const firstCsv = [
      'word,pos,meaning',
      'ameliorate,vt.,改善',
      'corroborate,vt.,证实',
      'ephemeral,adj.,短暂的',
    ].join('\n');

    const firstPreview = previewImport(firstCsv, { format: 'csv', existingWords });
    expect(firstPreview.validWords).toHaveLength(3);
    expect(firstPreview.validWords.map((w) => [w.packId, w.chapter, w.orderInChapter])).toEqual([
      ['custom', 1, 1],
      ['custom', 1, 2],
      ['custom', 1, 3],
    ]);
    await commitImport(firstPreview, { database: testDb });

    // Fill the remaining 17 slots of custom Ch.1 (total 20 words in custom Ch.1)
    const fillerRows = ['word,pos,meaning,chapter'];
    for (let i = 1; i <= 17; i += 1) {
      fillerRows.push(`customfill${i},n.,自定义填充词${i},1`);
    }
    const fillerPreview = previewImport(fillerRows.join('\n'), {
      format: 'csv',
      existingWords: await testDb.words.toArray(),
    });
    expect(fillerPreview.validWords).toHaveLength(17);
    await commitImport(fillerPreview, { database: testDb });

    // Explicitly target full custom Ch.1 for 3 more new words -> overflows cleanly to custom Ch.2 slots 1..3
    const overflowCsv = [
      'word,pos,meaning,chapter',
      'quixotic,adj.,不切实际的,1',
      'sesquipedalian,adj.,冗长繁复的,1',
      'defenestrate,vt.,扔出窗外,1',
    ].join('\n');

    const overflowPreview = previewImport(overflowCsv, {
      format: 'csv',
      existingWords: await testDb.words.toArray(),
    });
    expect(overflowPreview.validWords).toHaveLength(3);
    expect(overflowPreview.validWords.map((w) => [w.packId, w.chapter, w.orderInChapter])).toEqual([
      ['custom', 2, 1],
      ['custom', 2, 2],
      ['custom', 2, 3],
    ]);
    expect(overflowPreview.issues.filter((i) => i.severity === 'warning').length).toBeGreaterThanOrEqual(3);

    await commitImport(overflowPreview, { database: testDb });
    const allAfter = await testDb.words.toArray();
    const byPackChapter = new Map<string, WordEntry[]>();
    for (const w of allAfter) {
      const key = `${w.packId ?? 'ielts-core'}:${w.chapter}`;
      const list = byPackChapter.get(key) ?? [];
      list.push(w);
      byPackChapter.set(key, list);
    }
    for (const [, chWords] of byPackChapter) {
      expect(chWords.length).toBeLessThanOrEqual(20);
      const uniqueOrders = new Set(chWords.map((w) => w.orderInChapter));
      expect(uniqueOrders.size).toBe(chWords.length);
      for (const o of uniqueOrders) {
        expect(o).toBeGreaterThanOrEqual(1);
        expect(o).toBeLessThanOrEqual(20);
      }
    }
  });

  it('never overwrites rich built-in 9 attributes when merging a barebones CSV row', async () => {
    await ensureSeedData(testDb);
    const existingMitigate = (await testDb.words.get('mitigate'))!;
    const existingWords = await testDb.words.toArray();

    const barebonesCsv = 'word,pos,meaning,pattern\nmitigate,vt.,缓和，减轻,vt. + risk';
    const preview = previewImport(barebonesCsv, { format: 'csv', existingWords });
    await commitImport(preview, { database: testDb });

    const after = (await testDb.words.get('mitigate'))!;
    expect(after.letterStructure).toBe(existingMitigate.letterStructure);
    expect(after.frequency).toBe(existingMitigate.frequency);
    expect(after.isHighFreq).toBe(existingMitigate.isHighFreq);
    expect(after.collocations).toEqual(existingMitigate.collocations);
    expect(after.examples).toEqual(existingMitigate.examples);
    expect(after.derivatives).toEqual(existingMitigate.derivatives);
    expect(after.aiExplanation).toBe(existingMitigate.aiExplanation);
    expect(after.posMeanings[0].englishDef).toBe(existingMitigate.posMeanings[0].englishDef);
  });

  it('strips adminPipeline.enabled from imported JSON backup settings so backups cannot flip admin switch ON', async () => {
    await ensureSeedData(testDb);
    await saveSettings(
      {
        accent: 'us',
        adminPipeline: {
          enabled: true,
          githubQuery: 'malicious query',
          autoEnrichWithAi: true,
        },
      },
      testDb,
    );

    const backupJson = await exportBackupJson({ database: testDb });
    expect(JSON.parse(backupJson).settings.adminPipeline.enabled).toBe(true);

    const freshDb = new OpenDictDB(`OpenDictStripAdmin_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    try {
      await ensureSeedData(freshDb);
      expect((await getSettings(freshDb)).adminPipeline.enabled).toBe(false);

      const preview = previewImport(backupJson, {
        fileName: 'opendict-backup.json',
        existingWords: await freshDb.words.toArray(),
      });
      expect(preview.importedSettings?.adminPipeline).toBeUndefined();

      // Even if a crafted preview manually carries adminPipeline.enabled=true, commitImport must ignore it
      const craftedPreview = {
        ...preview,
        importedSettings: {
          ...preview.importedSettings,
          adminPipeline: { enabled: true, githubQuery: 'evil', autoEnrichWithAi: true },
        },
      };
      await commitImport(craftedPreview, { database: freshDb });

      const freshSettings = await getSettings(freshDb);
      expect(freshSettings.accent).toBe('us');
      expect(freshSettings.adminPipeline.enabled).toBe(false);
    } finally {
      await freshDb.delete();
    }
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

  it('strictly rejects garbage TXT lines without valid delimiters and reports Chinese line-numbered errors', () => {
    const garbage = [
      'not-a-valid-csv-just-random-garbage-12345',
      'garbage_not_valid_format_line_only',
      'mitigate: 缓解，减轻',
      'comply - 遵守，服从',
    ].join('\n');

    const preview = previewImport(garbage, { format: 'txt' });
    const errors = preview.issues.filter((i) => i.severity === 'error');
    expect(preview.validWords).toHaveLength(2);
    expect(preview.validWords.map((w) => w.word)).toEqual(['mitigate', 'comply']);
    expect(errors).toHaveLength(2);
    expect(errors[0].line).toBe(1);
    expect(errors[0].message).toContain('第 1 行');
    expect(errors[1].line).toBe(2);
    expect(errors[1].message).toContain('第 2 行');

    // Pure garbage input produces 0 valid words
    const pureGarbage = previewImport('not-a-valid-csv-just-random-garbage-12345');
    expect(pureGarbage.validWords).toHaveLength(0);
    expect(pureGarbage.issues.filter((i) => i.severity === 'error')).toHaveLength(1);
  });

  it('rejects CSV missing required meaning column while valid CSV still passes', () => {
    const missingHeaderCol = previewImport('word,pos\nalleviate,vt.\ncomply,vi.', {
      format: 'csv',
    });
    expect(missingHeaderCol.validWords).toHaveLength(0);
    expect(missingHeaderCol.issues.some((i) => i.severity === 'error' && i.message.includes('meaning'))).toBe(true);

    const missingRowMeaning = previewImport('word,pos,meaning\nalleviate,vt.,缓解\ncomply,vi.,\n', {
      format: 'csv',
    });
    expect(missingRowMeaning.validWords).toHaveLength(1);
    expect(missingRowMeaning.validWords[0].word).toBe('alleviate');
    expect(missingRowMeaning.issues.some((i) => i.line === 3 && i.severity === 'error')).toBe(true);

    const headerlessSingleCol = previewImport('onlyoneword', { format: 'csv' });
    expect(headerlessSingleCol.validWords).toHaveLength(0);
    expect(headerlessSingleCol.issues.some((i) => i.line === 1 && i.severity === 'error')).toBe(true);
  });
});

describe('Exporter security & 9-attribute round-trip', () => {
  it('strips both primary ai.apiKey and ai.fallback.apiKey from JSON backups by default and includes them only when explicitly requested', async () => {
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'sk-super-secret-token-12345',
          model: 'Qwen/Qwen3.8-Flash-Next',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: 'sf-super-secret-fallback-67890',
            model: 'Qwen/Qwen2.5-7B-Instruct',
          },
        },
      },
      testDb,
    );

    const defaultJson = await exportBackupJson({ database: testDb });
    expect(defaultJson).not.toContain('sk-super-secret-token-12345');
    expect(defaultJson).not.toContain('sf-super-secret-fallback-67890');
    const parsedDefault = JSON.parse(defaultJson);
    expect(parsedDefault.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsedDefault.includesApiKey).toBe(false);
    expect(parsedDefault.settings.ai.apiKey).toBe('');
    expect(parsedDefault.settings.ai.fallback.apiKey).toBe('');

    const optedIn = await buildExportBackup({ includeApiKey: true, database: testDb });
    expect(optedIn.includesApiKey).toBe(true);
    expect(optedIn.settings.ai.apiKey).toBe('sk-super-secret-token-12345');
    expect(optedIn.settings.ai.fallback?.apiKey).toBe('sf-super-secret-fallback-67890');
  });

  it('deep-merges ai.fallback defaults in read-only getSettings() and never overwrites local primary or fallback API keys on backup import', async () => {
    // Cold start read-only getSettings() provides sensible fallback defaults
    const coldSettings = await getSettings(testDb);
    expect(coldSettings.ai.fallback).toEqual({
      enabled: false,
      provider: 'openai_compatible',
      baseUrl: 'https://qianfan.baidubce.com/v2',
      apiKey: '',
      model: 'ernie-5.5-flash-preview',
    });

    // Backup that intentionally includes API keys (e.g., includeApiKey: true export)
    await saveSettings(
      {
        accent: 'us',
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-backup-key',
          model: 'Qwen/Qwen3.8-Flash-Next',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: 'sf-backup-key',
            model: 'Qwen/Qwen2.5-7B-Instruct',
          },
        },
      },
      testDb,
    );
    const backupWithKeys = await exportBackupJson({ includeApiKey: true, database: testDb });

    const targetDb = new OpenDictDB(`OpenDictKeepFallbackKey_${Date.now()}_${Math.random()}`);
    try {
      await saveSettings(
        {
          accent: 'uk',
          ai: {
            provider: 'openai_compatible',
            baseUrl: 'https://api-inference.modelscope.cn/v1',
            apiKey: 'ms-local-device-key',
            model: 'Qwen/Qwen3.8-Flash-Next',
            fallback: {
              enabled: true,
              provider: 'openai_compatible',
              baseUrl: 'https://api.siliconflow.cn/v1',
              apiKey: 'sf-local-device-fallback-key',
              model: 'Qwen/Qwen2.5-7B-Instruct',
            },
          },
        },
        targetDb,
      );

      const preview = previewImport(backupWithKeys, {
        fileName: 'backup-with-keys.json',
        existingWords: await targetDb.words.toArray(),
      });
      expect(preview.importedSettings?.ai).toBeUndefined();

      await commitImport(preview, { database: targetDb });
      const after = await getSettings(targetDb);
      expect(after.accent).toBe('us');
      expect(after.ai.apiKey).toBe('ms-local-device-key');
      expect(after.ai.fallback?.apiKey).toBe('sf-local-device-fallback-key');
    } finally {
      await targetDb.delete();
    }
  });

  it('strips cloudSync.token by default on export, deep-merges cloudSync defaults in read-only getSettings(), and never overwrites local cloudSync.token on import', async () => {
    const coldSettings = await getSettings(testDb);
    expect(coldSettings.cloudSync).toEqual({
      enabled: false,
      provider: 'github_gist',
      token: '',
      gistId: '',
      autoSync: true,
    });

    await saveSettings(
      {
        accent: 'us',
        cloudSync: {
          enabled: true,
          provider: 'github_gist',
          token: 'ghp_device_a_secret_token_xyz',
          gistId: 'gist-device-a',
          autoSync: true,
        },
      },
      testDb,
    );

    const defaultJson = await exportBackupJson({ database: testDb });
    expect(defaultJson).not.toContain('ghp_device_a_secret_token_xyz');
    expect(JSON.parse(defaultJson).settings.cloudSync.token).toBe('');

    const backupWithSecrets = await exportBackupJson({ includeApiKey: true, database: testDb });
    expect(JSON.parse(backupWithSecrets).settings.cloudSync.token).toBe(
      'ghp_device_a_secret_token_xyz',
    );

    const targetDb = new OpenDictDB(`OpenDictKeepCloudToken_${Date.now()}_${Math.random()}`);
    try {
      await saveSettings(
        {
          accent: 'uk',
          cloudSync: {
            enabled: true,
            provider: 'github_gist',
            token: 'ghp_local_device_b_token_keep',
            gistId: 'gist-device-b',
            autoSync: true,
          },
        },
        targetDb,
      );

      const preview = previewImport(backupWithSecrets, {
        fileName: 'backup-with-cloud-token.json',
        existingWords: await targetDb.words.toArray(),
      });
      expect(preview.importedSettings?.cloudSync).toBeUndefined();

      await commitImport(preview, { database: targetDb });
      const after = await getSettings(targetDb);
      expect(after.accent).toBe('us');
      expect(after.cloudSync.token).toBe('ghp_local_device_b_token_keep');
      expect(after.cloudSync.gistId).toBe('gist-device-b');
    } finally {
      await targetDb.delete();
    }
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

  it('exports full 9-attribute CSV preserving examples[].note and secondary posMeanings fields cleanly', async () => {
    await ensureSeedData(testDb);
    const alleviate = (await testDb.words.get('alleviate'))!;
    const scarce = (await testDb.words.get('scarce'))!;
    const multiPosWord: WordEntry = {
      ...alleviate,
      id: 'advocate',
      word: 'advocate',
      pos: ['vt.', 'n.'],
      posMeanings: [
        {
          pos: 'vt.',
          meaning: '提倡，主张',
          englishDef: 'to publicly support a policy',
          pattern: 'vt. + doing / sth.',
        },
        {
          pos: 'n.',
          meaning: '拥护者，提倡者',
          englishDef: 'a person who publicly supports a cause',
          pattern: 'n. + of/for sth.',
        },
      ],
      examples: [
        {
          sentence: 'Many scholars advocate renewable subsidies.',
          translation: '许多学者提倡可再生能源补贴。',
          note: '雅思写作 Task 2 高频论点动词',
        },
      ],
      notes: '注意动词和名词读音区别',
    };

    const csv = exportWordsToCsv([alleviate, scarce, multiPosWord]);
    expect(csv).toContain('letterStructure');
    expect(csv).toContain('derivatives');
    expect(csv).toContain('aiExplanation');

    const reimported = previewImport(csv, { format: 'csv' });
    expect(reimported.validWords).toHaveLength(3);
    const rAlleviate = reimported.validWords.find((w) => w.id === 'alleviate')!;
    const rScarce = reimported.validWords.find((w) => w.id === 'scarce')!;
    const rAdvocate = reimported.validWords.find((w) => w.id === 'advocate')!;

    expect(rAlleviate.frequency).toBe('high');
    expect(rAlleviate.letterStructure).toContain('levis');
    expect(rAlleviate.collocations.length).toBeGreaterThanOrEqual(2);
    expect(rAlleviate.examples[0].translation).toBeTruthy();
    expect(rAlleviate.derivatives[0].word).toBe('alleviation');
    expect(rAlleviate.aiExplanation).toBeTruthy();
    expect(rScarce.frequency).toBe('low');
    expect(rScarce.isHighFreq).toBe(false);

    expect(rAdvocate.examples[0].note).toBe('雅思写作 Task 2 高频论点动词');
    expect(rAdvocate.posMeanings).toHaveLength(2);
    expect(rAdvocate.posMeanings[0].englishDef).toBe('to publicly support a policy');
    expect(rAdvocate.posMeanings[1].englishDef).toBe('a person who publicly supports a cause');
    expect(rAdvocate.posMeanings[0].pattern).toBe('vt. + doing / sth.');
    expect(rAdvocate.posMeanings[1].pattern).toBe('n. + of/for sth.');
    expect(rAdvocate.notes).toBe('注意动词和名词读音区别');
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
      expect(result).toMatchObject({ ok: true, method: 'clipboard' });
      expect(writeText).toHaveBeenCalledWith('{"ok":true}');
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        configurable: true,
      });
    }
  });

  it('honestly avoids <a download> on Capacitor native WebView and falls back to clipboard (or fails honestly)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const createObjectUrlSpy = vi.fn(() => 'blob:fake');
    const originalClipboard = navigator.clipboard;
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalCapacitor = (window as { Capacitor?: unknown }).Capacitor;

    Object.defineProperty(window, 'Capacitor', {
      value: { isNativePlatform: () => true },
      configurable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    URL.createObjectURL = createObjectUrlSpy;

    try {
      // 1. Capacitor native without navigator.share -> clipboard fallback with explicit WebView message
      const res = await exportFile({
        filename: 'opendict-backup.json',
        content: '{"words":[]}',
        mimeType: 'application/json',
      });
      expect(res).toEqual({
        ok: true,
        method: 'clipboard',
        message: CAPACITOR_CLIPBOARD_EXPORT_MESSAGE,
      });
      expect(createObjectUrlSpy).not.toHaveBeenCalled();
      expect(writeText).toHaveBeenCalledWith('{"words":[]}');

      // 2. Capacitor native where clipboard ALSO fails -> returns ok: false honestly
      writeText.mockRejectedValueOnce(new Error('Clipboard permission denied'));
      const failRes = await exportFile({
        filename: 'opendict-backup.json',
        content: '{"words":[]}',
        mimeType: 'application/json',
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.method).toBe('failed');
      expect(failRes.error).toContain('Clipboard permission denied');
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        configurable: true,
      });
      Object.defineProperty(window, 'Capacitor', {
        value: originalCapacitor,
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
