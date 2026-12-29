import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WordEntry } from '../../../src/types';

vi.mock('../../../src/core/audio', () => ({
  playWordAudio: vi.fn().mockResolvedValue({
    ok: true,
    source: 'online',
    accent: 'uk',
    word: 'test',
  }),
  stopWordAudio: vi.fn(),
}));

import { playWordAudio, stopWordAudio } from '../../../src/core/audio';
import {
  CommuterRadioBar,
  estimatePlaybackSafetyTimeoutMs,
  getNextRadioStep,
} from '../../../src/components/word/CommuterRadioBar';

function makeWord(overrides: Partial<WordEntry> & { id: string; word: string }): WordEntry {
  const now = '2026-12-29T00:00:00.000Z';
  return {
    chapter: 1,
    orderInChapter: 1,
    letterStructure: overrides.word,
    phonetics: { uk: '/test/', us: '/test/' },
    pos: ['vt.'],
    posMeanings: [{ pos: 'vt.', meaning: '测试释义' }],
    frequency: 'high',
    isHighFreq: true,
    topics: ['environment'],
    collocations: [],
    examples: [],
    derivatives: [],
    learnedInChapter: false,
    inWordbook: false,
    bookStatus: 'new',
    srs: {
      reps: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      dueDate: '2026-12-29',
      lapses: 0,
    },
    source: 'builtin',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const SAMPLE_WORDS: WordEntry[] = [
  makeWord({
    id: 'w1',
    word: 'mitigate',
    chapter: 1,
    orderInChapter: 1,
    posMeanings: [{ pos: 'vt.', meaning: '缓解；减轻' }],
    examples: [
      {
        sentence: 'Trees help mitigate urban heat.',
        translation: '树木有助于缓解城市热岛效应。',
      },
    ],
  }),
  makeWord({
    id: 'w2',
    word: 'resilient',
    chapter: 2,
    orderInChapter: 2,
    pos: ['adj.'],
    posMeanings: [{ pos: 'adj.', meaning: '有韧性的；能迅速恢复的' }],
    examples: [],
  }),
];

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('getNextRadioStep', () => {
  it('advances word -> meaning -> example -> next word when example exists', () => {
    expect(getNextRadioStep(SAMPLE_WORDS, 0, 'word')).toEqual({
      index: 0,
      phase: 'meaning',
    });
    expect(getNextRadioStep(SAMPLE_WORDS, 0, 'meaning')).toEqual({
      index: 0,
      phase: 'example',
    });
    expect(getNextRadioStep(SAMPLE_WORDS, 0, 'example')).toEqual({
      index: 1,
      phase: 'word',
    });
  });

  it('skips example when the word has no non-empty first example', () => {
    expect(getNextRadioStep(SAMPLE_WORDS, 1, 'word')).toEqual({
      index: 1,
      phase: 'meaning',
    });
    expect(getNextRadioStep(SAMPLE_WORDS, 1, 'meaning')).toEqual({
      index: 0,
      phase: 'word',
    });

    const whitespaceOnly = [{ examples: [{ sentence: '   ' }] }, { examples: [] }];
    expect(getNextRadioStep(whitespaceOnly, 0, 'meaning')).toEqual({
      index: 1,
      phase: 'word',
    });
  });

  it('wraps from the last word back to index 0 after example', () => {
    const withTrailingExample = [
      { examples: [] },
      { examples: [{ sentence: 'Final example sentence.' }] },
    ];
    expect(getNextRadioStep(withTrailingExample, 1, 'meaning')).toEqual({
      index: 1,
      phase: 'example',
    });
    expect(getNextRadioStep(withTrailingExample, 1, 'example')).toEqual({
      index: 0,
      phase: 'word',
    });
  });

  it('returns { index: 0, phase: "word" } for an empty array and normalizes out-of-range indices', () => {
    expect(getNextRadioStep([], 0, 'word')).toEqual({ index: 0, phase: 'word' });
    expect(getNextRadioStep([], 3, 'meaning')).toEqual({ index: 0, phase: 'word' });
    expect(getNextRadioStep([], -1, 'example')).toEqual({ index: 0, phase: 'word' });
    expect(getNextRadioStep(SAMPLE_WORDS, -1, 'word')).toEqual({
      index: 1,
      phase: 'meaning',
    });
  });
});

describe('CommuterRadioBar', () => {
  it('renders null when isOpen is false', () => {
    const { container } = render(
      React.createElement(CommuterRadioBar, {
        words: SAMPLE_WORDS,
        accent: 'uk',
        isOpen: false,
        onClose: vi.fn(),
      }),
    );
    expect(container.firstChild).toBeNull();
    expect(playWordAudio).not.toHaveBeenCalled();
  });

  it('renders honest empty state and close button when words list is empty', () => {
    const onClose = vi.fn();
    render(
      React.createElement(CommuterRadioBar, {
        words: [],
        accent: 'uk',
        isOpen: true,
        onClose,
      }),
    );

    expect(screen.getByTestId('commuter-radio-empty').textContent).toContain(
      '当前范围暂无可播放词条',
    );
    fireEvent.click(screen.getByTestId('commuter-radio-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(stopWordAudio).toHaveBeenCalled();
  });

  it('renders controls and supports blind mode, rate toggle, navigation, and close', () => {
    const onClose = vi.fn();
    const onActiveWordChange = vi.fn();

    render(
      React.createElement(CommuterRadioBar, {
        words: SAMPLE_WORDS,
        accent: 'uk',
        isOpen: true,
        onClose,
        onActiveWordChange,
      }),
    );

    expect(screen.getByTestId('commuter-radio-bar')).toBeTruthy();
    expect(screen.getByTestId('commuter-radio-word').textContent).toBe('mitigate');
    expect(screen.getByTestId('commuter-radio-meaning').textContent).toContain('缓解；减轻');
    expect(screen.getByTestId('commuter-radio-toggle-play')).toBeTruthy();
    expect(screen.getByTestId('commuter-radio-prev')).toBeTruthy();
    expect(screen.getByTestId('commuter-radio-next')).toBeTruthy();
    expect(screen.getByTestId('commuter-radio-rate').textContent).toBe('1.0x');
    expect(screen.getByTestId('commuter-radio-blind')).toBeTruthy();
    expect(onActiveWordChange).toHaveBeenCalledWith(SAMPLE_WORDS[0], 0);

    // Rate toggle
    fireEvent.click(screen.getByTestId('commuter-radio-rate'));
    expect(screen.getByTestId('commuter-radio-rate').textContent).toBe('0.75x');

    // Blind mode hides English word and Chinese meaning
    fireEvent.click(screen.getByTestId('commuter-radio-blind'));
    expect(screen.getByTestId('commuter-radio-blind-hint').textContent).toContain('盲听模式');
    expect(screen.queryByTestId('commuter-radio-word')).toBeNull();
    expect(screen.queryByTestId('commuter-radio-meaning')).toBeNull();
    expect(screen.getByTestId('commuter-radio-bar').textContent).not.toContain('mitigate');
    expect(screen.getByTestId('commuter-radio-bar').textContent).not.toContain('缓解；减轻');

    // Disable blind mode reveals word again
    fireEvent.click(screen.getByTestId('commuter-radio-blind'));
    expect(screen.getByTestId('commuter-radio-word').textContent).toBe('mitigate');

    // Next word advances and triggers callback
    fireEvent.click(screen.getByTestId('commuter-radio-next'));
    expect(screen.getByTestId('commuter-radio-word').textContent).toBe('resilient');
    expect(onActiveWordChange).toHaveBeenLastCalledWith(SAMPLE_WORDS[1], 1);

    // Pause / resume toggle
    const playBtn = screen.getByTestId('commuter-radio-toggle-play');
    expect(playBtn.getAttribute('aria-label')).toBe('暂停播放');
    fireEvent.click(playBtn);
    expect(playBtn.getAttribute('aria-label')).toBe('继续播放');

    // Close triggers onClose and stopWordAudio
    vi.mocked(stopWordAudio).mockClear();
    fireEvent.click(screen.getByTestId('commuter-radio-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(stopWordAudio).toHaveBeenCalledTimes(1);
  });

  it('waits for actual word and sentence onEnd callbacks before advancing', async () => {
    vi.useFakeTimers();
    let triggerWordEnd: (() => void) | undefined;
    let triggerSentenceEnd: (() => void) | undefined;

    vi.mocked(playWordAudio).mockImplementation((_word, accent, options) => {
      triggerWordEnd = options?.onEnd;
      return Promise.resolve({
        ok: true,
        source: 'online',
        accent: accent ?? 'uk',
        word: _word,
      });
    });

    const playSentence = vi.fn(
      (_sentence: string, _accent: string, _rate: number, onEnd?: () => void) => {
        triggerSentenceEnd = onEnd;
        return Promise.resolve({ ok: true });
      },
    );

    render(
      React.createElement(CommuterRadioBar, {
        words: SAMPLE_WORDS,
        accent: 'us',
        isOpen: true,
        onClose: vi.fn(),
        playSentence,
      }),
    );

    expect(playWordAudio).toHaveBeenCalledWith(
      'mitigate',
      'us',
      expect.objectContaining({ rate: 1, onEnd: expect.any(Function) }),
    );
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('单词');

    // Long word still playing past old 1100ms cutoff MUST stay on word phase
    await flushMicrotasks();
    await act(async () => {
      vi.advanceTimersByTime(1800);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('单词');

    // Only after real onEnd + 900ms pause does it advance to meaning
    await act(async () => {
      triggerWordEnd?.();
      vi.advanceTimersByTime(899);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('单词');

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('释义');

    await act(async () => {
      vi.advanceTimersByTime(2200);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('例句');
    expect(playSentence).toHaveBeenCalledWith(
      'Trees help mitigate urban heat.',
      'us',
      1,
      expect.any(Function),
    );

    // Full unwrapped example with highlighted target word and Chinese translation
    const exampleEl = screen.getByTestId('commuter-radio-example');
    expect(exampleEl.className).not.toContain('truncate');
    expect(exampleEl.textContent).toBe('Trees help mitigate urban heat.');
    expect(exampleEl.querySelector('mark')?.textContent).toBe('mitigate');
    expect(screen.getByTestId('commuter-radio-translation').textContent).toBe(
      '树木有助于缓解城市热岛效应。',
    );

    // Blind mode hides example and translation too
    fireEvent.click(screen.getByTestId('commuter-radio-blind'));
    expect(screen.queryByTestId('commuter-radio-example')).toBeNull();
    expect(screen.queryByTestId('commuter-radio-translation')).toBeNull();
    fireEvent.click(screen.getByTestId('commuter-radio-blind'));
    expect(screen.getByTestId('commuter-radio-example').textContent).toBe(
      'Trees help mitigate urban heat.',
    );

    // Long sentence still playing past old 1400ms cutoff MUST stay on example phase
    await flushMicrotasks();
    await act(async () => {
      vi.advanceTimersByTime(2400);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('例句');
    expect(screen.getByTestId('commuter-radio-word').textContent).toBe('mitigate');

    // Advances to next word only after sentence onEnd + 1200ms pause
    await act(async () => {
      triggerSentenceEnd?.();
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getByTestId('commuter-radio-word').textContent).toBe('resilient');
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('单词');
  });

  it('does not cut off playback when words array gets a new reference with identical active word', async () => {
    const { rerender } = render(
      React.createElement(CommuterRadioBar, {
        words: SAMPLE_WORDS,
        accent: 'uk',
        isOpen: true,
        onClose: vi.fn(),
      }),
    );

    await flushMicrotasks();
    vi.mocked(playWordAudio).mockClear();
    vi.mocked(stopWordAudio).mockClear();

    const clonedWords = SAMPLE_WORDS.map((w) => ({ ...w }));
    rerender(
      React.createElement(CommuterRadioBar, {
        words: clonedWords,
        accent: 'uk',
        isOpen: true,
        onClose: vi.fn(),
      }),
    );

    await flushMicrotasks();
    expect(stopWordAudio).not.toHaveBeenCalled();
    expect(playWordAudio).not.toHaveBeenCalled();
  });

  it('falls back to safety timeout when audio never emits onEnd', async () => {
    vi.useFakeTimers();
    const safetyMs = estimatePlaybackSafetyTimeoutMs('mitigate', 1);

    render(
      React.createElement(CommuterRadioBar, {
        words: SAMPLE_WORDS,
        accent: 'uk',
        isOpen: true,
        onClose: vi.fn(),
      }),
    );

    await flushMicrotasks();
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('单词');

    await act(async () => {
      vi.advanceTimersByTime(safetyMs + 900);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('释义');
  });

  it('advances quickly without waiting for safety timeout when playback returns ok: false', async () => {
    vi.useFakeTimers();
    vi.mocked(playWordAudio).mockResolvedValueOnce({
      ok: false,
      source: 'unavailable',
      accent: 'uk',
      word: 'mitigate',
      error: 'unavailable',
    });

    render(
      React.createElement(CommuterRadioBar, {
        words: SAMPLE_WORDS,
        accent: 'uk',
        isOpen: true,
        onClose: vi.fn(),
      }),
    );

    await flushMicrotasks();
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getByTestId('commuter-radio-phase').textContent).toContain('释义');
  });

  it('registers and cleans up navigator.mediaSession safely', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
    const originalMediaMetadata = globalThis.MediaMetadata;

    const handlers = new Map<string, MediaSessionActionHandler | null>();
    const setActionHandler = vi.fn((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      handlers.set(action, handler);
    });
    const fakeMediaSession = {
      metadata: null as MediaMetadata | null,
      playbackState: 'none' as MediaSessionPlaybackState,
      setActionHandler,
    };

    class FakeMediaMetadata {
      title: string;
      artist: string;
      album: string;
      constructor(init: MediaMetadataInit = {}) {
        this.title = init.title ?? '';
        this.artist = init.artist ?? '';
        this.album = init.album ?? '';
      }
    }

    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: fakeMediaSession,
    });
    Object.defineProperty(globalThis, 'MediaMetadata', {
      configurable: true,
      value: FakeMediaMetadata,
    });

    try {
      const { unmount } = render(
        React.createElement(CommuterRadioBar, {
          words: SAMPLE_WORDS,
          accent: 'uk',
          isOpen: true,
          onClose: vi.fn(),
        }),
      );

      expect(fakeMediaSession.metadata).toEqual({
        title: 'mitigate',
        artist: 'OpenDict 随身听',
        album: '第 1 章',
      });
      expect(fakeMediaSession.playbackState).toBe('playing');
      expect(handlers.get('play')).toBeTypeOf('function');
      expect(handlers.get('pause')).toBeTypeOf('function');
      expect(handlers.get('nexttrack')).toBeTypeOf('function');
      expect(handlers.get('previoustrack')).toBeTypeOf('function');

      unmount();

      expect(fakeMediaSession.metadata).toBeNull();
      expect(fakeMediaSession.playbackState).toBe('none');
      expect(handlers.get('play')).toBeNull();
      expect(handlers.get('pause')).toBeNull();
      expect(handlers.get('nexttrack')).toBeNull();
      expect(handlers.get('previoustrack')).toBeNull();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(navigator, 'mediaSession', originalDescriptor);
      } else {
        Reflect.deleteProperty(navigator, 'mediaSession');
      }
      if (originalMediaMetadata) {
        Object.defineProperty(globalThis, 'MediaMetadata', {
          configurable: true,
          value: originalMediaMetadata,
        });
      } else {
        Reflect.deleteProperty(globalThis, 'MediaMetadata');
      }
    }
  });
});
