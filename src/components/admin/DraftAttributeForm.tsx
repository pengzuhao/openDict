import {
  AlertCircle,
  CheckCircle2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  ALL_IELTS_TOPICS,
  ALL_POS_TAGS,
  TOPIC_LABELS,
  WORD_FREQUENCY_LABELS,
  type AdminDraftWordAttributes,
  type IeltsTopic,
  type PosMeaning,
  type PosTag,
  type WordCollocationItem,
  type WordDerivative,
  type WordExampleItem,
  type WordFrequency,
} from '../../types';
import { buildLetterStructureHeuristic } from '../../core/publishPipeline';
import { playWordAudio } from '../../core/audio';
import { PosBadge } from '../word/PosBadge';

export interface DraftAttributeFormProps {
  attributes: AdminDraftWordAttributes;
  onChange: (next: AdminDraftWordAttributes) => void;
  onEnrichWithAi?: () => Promise<void> | void;
  isEnrichingAi?: boolean;
  aiNotice?: string | null;
  aiError?: { message: string; hint?: string } | null;
  onSaveDraft?: () => Promise<void> | void;
  onPublish?: () => Promise<void> | void;
  isSaving?: boolean;
  isPublishing?: boolean;
  mode?: 'draft' | 'published_edit';
  validationError?: string | null;
}

const FREQ_OPTIONS: WordFrequency[] = ['low', 'medium', 'high'];

export function DraftAttributeForm({
  attributes,
  onChange,
  onEnrichWithAi,
  isEnrichingAi = false,
  aiNotice,
  aiError,
  onSaveDraft,
  onPublish,
  isSaving = false,
  isPublishing = false,
  mode = 'draft',
  validationError,
}: DraftAttributeFormProps) {
  const updateField = <K extends keyof AdminDraftWordAttributes>(
    key: K,
    value: AdminDraftWordAttributes[K],
  ) => {
    onChange({
      ...attributes,
      [key]: value,
    });
  };

  const togglePos = (tag: PosTag) => {
    const exists = attributes.pos.includes(tag);
    const nextPos = exists
      ? attributes.pos.filter((p) => p !== tag)
      : [...attributes.pos, tag];

    let nextMeanings = [...attributes.posMeanings];
    if (!exists && !nextMeanings.some((m) => m.pos === tag)) {
      nextMeanings.push({ pos: tag, meaning: '' });
    }
    onChange({
      ...attributes,
      pos: nextPos,
      posMeanings: nextMeanings,
    });
  };

  const toggleTopic = (topic: IeltsTopic) => {
    const exists = attributes.topics.includes(topic);
    const nextTopics = exists
      ? attributes.topics.filter((t) => t !== topic)
      : [...attributes.topics, topic];
    updateField('topics', nextTopics.length > 0 ? nextTopics : ['general']);
  };

  const updateFrequency = (freq: WordFrequency) => {
    onChange({
      ...attributes,
      frequency: freq,
      isHighFreq: freq === 'high',
    });
  };

  const updatePosMeaning = (index: number, patch: Partial<PosMeaning>) => {
    const next = attributes.posMeanings.map((item, i) =>
      i === index ? { ...item, ...patch } : item,
    );
    const posSet = new Set<PosTag>(attributes.pos);
    if (patch.pos) posSet.add(patch.pos);
    onChange({
      ...attributes,
      pos: Array.from(posSet),
      posMeanings: next,
    });
  };

  const addPosMeaning = () => {
    const defaultPos = attributes.pos[0] ?? 'n.';
    updateField('posMeanings', [...attributes.posMeanings, { pos: defaultPos, meaning: '' }]);
  };

  const removePosMeaning = (index: number) => {
    updateField(
      'posMeanings',
      attributes.posMeanings.filter((_, i) => i !== index),
    );
  };

  const updateCollocation = (index: number, patch: Partial<WordCollocationItem>) => {
    updateField(
      'collocations',
      attributes.collocations.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  };

  const addCollocation = () => {
    updateField('collocations', [...attributes.collocations, { phrase: '', meaning: '' }]);
  };

  const removeCollocation = (index: number) => {
    updateField(
      'collocations',
      attributes.collocations.filter((_, i) => i !== index),
    );
  };

  const updateExample = (index: number, patch: Partial<WordExampleItem>) => {
    updateField(
      'examples',
      attributes.examples.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  };

  const addExample = () => {
    updateField('examples', [
      ...attributes.examples,
      { sentence: '', translation: '', note: '' },
    ]);
  };

  const removeExample = (index: number) => {
    updateField(
      'examples',
      attributes.examples.filter((_, i) => i !== index),
    );
  };

  const updateDerivative = (index: number, patch: Partial<WordDerivative>) => {
    updateField(
      'derivatives',
      attributes.derivatives.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  };

  const addDerivative = () => {
    updateField('derivatives', [
      ...attributes.derivatives,
      { word: '', pos: 'n.', meaning: '' },
    ]);
  };

  const removeDerivative = (index: number) => {
    updateField(
      'derivatives',
      attributes.derivatives.filter((_, i) => i !== index),
    );
  };

  return (
    <div className="min-w-0 space-y-4">
      {/* Header + AI Enrich action */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 pb-3 dark:border-slate-700/80">
        <div>
          <h3 className="text-sm font-bold text-stone-900 dark:text-slate-100">
            {mode === 'published_edit'
              ? `编辑已发布词条：${attributes.word}`
              : '第 3 步 · 完善 9 项标准单词属性'}
          </h3>
          <p className="mt-0.5 text-[11px] text-stone-500 dark:text-slate-400">
            字母组成 · 美英音标 · 词性 · 词频 · 释义 · 高频词组 · 例句用法 · 词性派生 · AI 释义
          </p>
        </div>

        {onEnrichWithAi && (
          <button
            type="button"
            data-testid="btn-admin-ai-enrich"
            onClick={() => void onEnrichWithAi()}
            disabled={isEnrichingAi || !attributes.word.trim()}
            className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-[#1E3A5F] transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200"
          >
            <Sparkles className={`h-4 w-4 shrink-0 ${isEnrichingAi ? 'animate-spin' : ''}`} />
            <span>{isEnrichingAi ? 'AI 补全中...' : 'AI 一键补全缺失属性'}</span>
          </button>
        )}
      </div>

      {aiNotice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{aiNotice}</span>
        </div>
      )}

      {aiError && (
        <div
          role="alert"
          data-testid="ai-error-banner"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold break-words">{aiError.message}</p>
            {aiError.hint && <p className="opacity-90 break-words">{aiError.hint}</p>}
          </div>
        </div>
      )}

      {/* 1. Word & Letter Structure */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="attr-word"
            className="mb-1 block text-xs font-semibold text-stone-700 dark:text-slate-300"
          >
            1. 英文单词 <span className="text-rose-600">*</span>
          </label>
          <input
            id="attr-word"
            data-testid="attr-input-word"
            type="text"
            value={attributes.word}
            readOnly={mode === 'published_edit'}
            onChange={(e) => {
              const nextWord = e.target.value;
              onChange({
                ...attributes,
                word: nextWord,
                letterStructure:
                  !attributes.letterStructure ||
                  attributes.letterStructure === buildLetterStructureHeuristic(attributes.word)
                    ? buildLetterStructureHeuristic(nextWord)
                    : attributes.letterStructure,
              });
            }}
            placeholder="例如：ameliorate"
            className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 font-mono text-base font-semibold text-stone-900 focus:border-[#1E3A5F] focus:outline-none read-only:bg-stone-100 sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:read-only:bg-slate-800"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="attr-letter-structure"
              className="text-xs font-semibold text-stone-700 dark:text-slate-300"
            >
              1b. 单词字母组成 / 音节构词
            </label>
            <button
              type="button"
              onClick={() =>
                updateField('letterStructure', buildLetterStructureHeuristic(attributes.word))
              }
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E3A5F] hover:underline dark:text-blue-400"
            >
              <Wand2 className="h-3 w-3" />
              <span>自动拆解</span>
            </button>
          </div>
          <input
            id="attr-letter-structure"
            data-testid="attr-input-letter-structure"
            type="text"
            value={attributes.letterStructure}
            onChange={(e) => updateField('letterStructure', e.target.value)}
            placeholder="例如：a · me · lio · rate (ad- + melior 更好 + -ate)"
            className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* 2. UK & US Phonetics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="attr-phonetic-uk"
              className="text-xs font-semibold text-stone-700 dark:text-slate-300"
            >
              2. 英式音标 (UK)
            </label>
            {attributes.word.trim() && (
              <button
                type="button"
                onClick={() => void playWordAudio(attributes.word, 'uk')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E3A5F] hover:underline dark:text-blue-400"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>试听英音</span>
              </button>
            )}
          </div>
          <input
            id="attr-phonetic-uk"
            data-testid="attr-input-uk"
            type="text"
            value={attributes.phonetics.uk ?? ''}
            onChange={(e) =>
              updateField('phonetics', { ...attributes.phonetics, uk: e.target.value })
            }
            placeholder="/əˈmiːliəreɪt/"
            className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 font-mono text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="attr-phonetic-us"
              className="text-xs font-semibold text-stone-700 dark:text-slate-300"
            >
              2b. 美式音标 (US)
            </label>
            {attributes.word.trim() && (
              <button
                type="button"
                onClick={() => void playWordAudio(attributes.word, 'us')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E3A5F] hover:underline dark:text-blue-400"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>试听美音</span>
              </button>
            )}
          </div>
          <input
            id="attr-phonetic-us"
            data-testid="attr-input-us"
            type="text"
            value={attributes.phonetics.us ?? ''}
            onChange={(e) =>
              updateField('phonetics', { ...attributes.phonetics, us: e.target.value })
            }
            placeholder="/əˈmiːljəreɪt/"
            className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 font-mono text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* 3. POS Tags */}
      <div>
        <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
          3. 词性标签 <span className="text-rose-600">*</span>
        </p>
        <div className="flex flex-wrap gap-1.5">
          {ALL_POS_TAGS.map((tag) => {
            const selected = attributes.pos.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                data-testid={`attr-pos-${tag}`}
                onClick={() => togglePos(tag)}
                className={`min-h-[38px] touch-manipulation rounded-lg border px-2.5 text-xs font-semibold transition-all ${
                  selected
                    ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white dark:border-blue-500 dark:bg-blue-700'
                    : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {tag}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Frequency (Low / Medium / High) + Topics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
            4. 词频等级（低 / 中 / 高）
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {FREQ_OPTIONS.map((freq) => {
              const active = attributes.frequency === freq;
              return (
                <button
                  key={freq}
                  type="button"
                  data-testid={`attr-freq-${freq}`}
                  onClick={() => updateFrequency(freq)}
                  className={`min-h-[44px] touch-manipulation rounded-xl border text-xs font-semibold transition-colors ${
                    active
                      ? freq === 'high'
                        ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-200'
                        : freq === 'medium'
                          ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'border-stone-400 bg-stone-200/80 text-stone-900 dark:border-slate-500 dark:bg-slate-700 dark:text-slate-100'
                      : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {WORD_FREQUENCY_LABELS[freq]}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
            所属雅思主题
          </p>
          <div className="flex flex-wrap gap-1.5">
            {ALL_IELTS_TOPICS.map((topic) => {
              const selected = attributes.topics.includes(topic);
              return (
                <button
                  key={topic}
                  type="button"
                  onClick={() => toggleTopic(topic)}
                  className={`min-h-[34px] touch-manipulation rounded-lg border px-2 text-[11px] font-medium transition-colors ${
                    selected
                      ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                      : 'border-stone-200 bg-stone-50 text-stone-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {TOPIC_LABELS[topic]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. POS Meanings */}
      <div className="space-y-2 rounded-xl border border-stone-200/90 bg-stone-50/60 p-3 dark:border-slate-700/80 dark:bg-slate-800/40">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
            5. 分词性释义与用法结构 <span className="text-rose-600">*</span>
          </p>
          <button
            type="button"
            onClick={addPosMeaning}
            className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加释义</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {attributes.posMeanings.map((pm, idx) => (
            <div
              key={idx}
              className="space-y-2 rounded-xl border border-stone-200/80 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`释义 ${idx + 1} 词性`}
                  value={pm.pos}
                  onChange={(e) => updatePosMeaning(idx, { pos: e.target.value as PosTag })}
                  className="min-h-[40px] rounded-lg border border-stone-200 bg-stone-50 px-2 font-mono text-base font-semibold text-stone-900 sm:text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {ALL_POS_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
                <PosBadge pos={pm.pos} size="xs" showHint />
                <input
                  type="text"
                  data-testid={idx === 0 ? 'attr-input-meaning-0' : undefined}
                  value={pm.meaning}
                  onChange={(e) => updatePosMeaning(idx, { meaning: e.target.value })}
                  placeholder="中文精准释义（如：改善；缓和）"
                  className="min-h-[40px] min-w-[160px] flex-1 rounded-lg border border-stone-200 bg-white px-2.5 text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                {attributes.posMeanings.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removePosMeaning(idx)}
                    aria-label="删除该条释义"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={pm.pattern ?? ''}
                  onChange={(e) => updatePosMeaning(idx, { pattern: e.target.value })}
                  placeholder="搭配结构（如：vt. + sth. / vi. + with）"
                  className="min-h-[40px] w-full rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 font-mono text-base text-stone-800 sm:text-xs dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
                />
                <input
                  type="text"
                  value={pm.englishDef ?? ''}
                  onChange={(e) => updatePosMeaning(idx, { englishDef: e.target.value })}
                  placeholder="英文释义（可选，用于反推练习）"
                  className="min-h-[40px] w-full rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 text-base text-stone-800 sm:text-xs dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. High-Frequency Collocations */}
      <div className="space-y-2 rounded-xl border border-stone-200/90 bg-stone-50/60 p-3 dark:border-slate-700/80 dark:bg-slate-800/40">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
            6. 高频词组搭配（{attributes.collocations.length}）
          </p>
          <button
            type="button"
            onClick={addCollocation}
            className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加词组</span>
          </button>
        </div>

        {attributes.collocations.length === 0 ? (
          <p className="text-xs text-stone-500 dark:text-slate-400">
            暂无高频词组，可手动添加或点击上方「AI 一键补全」。
          </p>
        ) : (
          <div className="space-y-2">
            {attributes.collocations.map((col, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={col.phrase}
                  onChange={(e) => updateCollocation(idx, { phrase: e.target.value })}
                  placeholder="英文搭配（如：ameliorate living conditions）"
                  className="min-h-[40px] min-w-[160px] flex-1 rounded-lg border border-stone-200 bg-white px-2.5 text-base text-stone-900 sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={col.meaning}
                  onChange={(e) => updateCollocation(idx, { meaning: e.target.value })}
                  placeholder="中文含义"
                  className="min-h-[40px] min-w-[140px] flex-1 rounded-lg border border-stone-200 bg-white px-2.5 text-base text-stone-900 sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => removeCollocation(idx)}
                  aria-label="删除词组"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 7. Examples */}
      <div className="space-y-2 rounded-xl border border-stone-200/90 bg-stone-50/60 p-3 dark:border-slate-700/80 dark:bg-slate-800/40">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
            7. 例句用法（{attributes.examples.length}）
          </p>
          <button
            type="button"
            onClick={addExample}
            className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加例句</span>
          </button>
        </div>

        {attributes.examples.length === 0 ? (
          <p className="text-xs text-stone-500 dark:text-slate-400">
            暂无例句，可手动添加或由多源验证/AI 补全。
          </p>
        ) : (
          <div className="space-y-2.5">
            {attributes.examples.map((ex, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-stone-200/80 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="flex items-start gap-2">
                  <textarea
                    rows={2}
                    value={ex.sentence}
                    onChange={(e) => updateExample(idx, { sentence: e.target.value })}
                    placeholder="雅思 B2-C1 英文例句"
                    className="w-full flex-1 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-base text-stone-900 sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => removeExample(idx)}
                    aria-label="删除例句"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <input
                  type="text"
                  value={ex.translation}
                  onChange={(e) => updateExample(idx, { translation: e.target.value })}
                  placeholder="例句中文翻译"
                  className="min-h-[40px] w-full rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 text-base text-stone-800 sm:text-sm dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 8. Derivatives */}
      <div className="space-y-2 rounded-xl border border-stone-200/90 bg-stone-50/60 p-3 dark:border-slate-700/80 dark:bg-slate-800/40">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
            8. 词性派生词族（{attributes.derivatives.length}）
          </p>
          <button
            type="button"
            onClick={addDerivative}
            className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加派生词</span>
          </button>
        </div>

        {attributes.derivatives.length === 0 ? (
          <p className="text-xs text-stone-500 dark:text-slate-400">
            暂无派生词（例如：amelioration n. 改善）。
          </p>
        ) : (
          <div className="space-y-2">
            {attributes.derivatives.map((der, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={der.word}
                  onChange={(e) => updateDerivative(idx, { word: e.target.value })}
                  placeholder="派生词"
                  className="min-h-[40px] min-w-[120px] flex-1 rounded-lg border border-stone-200 bg-white px-2.5 font-mono text-base text-stone-900 sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={String(der.pos)}
                  onChange={(e) => updateDerivative(idx, { pos: e.target.value })}
                  placeholder="词性 (n./adj.)"
                  className="min-h-[40px] w-24 rounded-lg border border-stone-200 bg-white px-2.5 font-mono text-base text-stone-900 sm:text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={der.meaning}
                  onChange={(e) => updateDerivative(idx, { meaning: e.target.value })}
                  placeholder="中文释义"
                  className="min-h-[40px] min-w-[130px] flex-1 rounded-lg border border-stone-200 bg-white px-2.5 text-base text-stone-900 sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => removeDerivative(idx)}
                  aria-label="删除派生词"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 9. AI Explanation */}
      <div>
        <label
          htmlFor="attr-ai-explanation"
          className="mb-1 block text-xs font-semibold text-stone-700 dark:text-slate-300"
        >
          9. AI 释义 / 记忆要点（展示于学习页底部与词卡详情）
        </label>
        <textarea
          id="attr-ai-explanation"
          data-testid="attr-input-ai-explanation"
          rows={3}
          value={attributes.aiExplanation ?? ''}
          onChange={(e) => updateField('aiExplanation', e.target.value)}
          placeholder="例如：常用于雅思环境/政策类写作，强调改善原有负面局面，比 improve 更正式。"
          className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      {validationError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center gap-2 border-t border-stone-200/80 pt-3 dark:border-slate-700/80">
        {mode === 'draft' && onSaveDraft && (
          <button
            type="button"
            data-testid="btn-admin-save-draft"
            onClick={() => void onSaveDraft()}
            disabled={isSaving || isPublishing}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          >
            <Save className="h-4 w-4 shrink-0" />
            <span>{isSaving ? '保存中...' : '保存草稿'}</span>
          </button>
        )}

        {onPublish && (
          <button
            type="button"
            data-testid="btn-admin-publish"
            onClick={() => void onPublish()}
            disabled={isPublishing || isSaving}
            className="inline-flex min-h-[46px] flex-1 touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#162d4a] disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
          >
            <Upload className="h-4 w-4 shrink-0" />
            <span>
              {isPublishing
                ? '正在入库...'
                : mode === 'published_edit'
                  ? '保存词条修改'
                  : '第 4 步 · 入库发布到 20 词章节'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
