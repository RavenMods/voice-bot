const {
  KOKORO_VOICES,
  DEFAULT_VOICE,
  getAllVoices,
  getDefaultSpeedForEngine,
  getAdaptiveSpeed,
  normalizeKokoroText,
  resolveVoiceId,
  parseVoiceRef,
  resolveKokoroBlendVoice,
  clampBlendRatio,
  blendStyleVectors,
  trimSilence,
  activeSpeechSeconds,
  paceCorrectionRate,
  timeStretch,
  normalizeAudio,
  encodeWav,
  concatAudioChunks
} = require('../src/voices');

const {
  parseAccelerator,
  sanitizeSoundboard,
  buildCacheKey,
  pushHistory,
  clampWindowBounds
} = require('../src/helpers');

describe('Multi-engine voice catalog & audio DSP utilities', () => {
  test('provides curated Kokoro voices (Bella & Nicole) with stable pacing and text cleanup', () => {
    expect(KOKORO_VOICES.map(v => v.name)).toEqual(['Bella', 'Nicole']);
    expect(getAllVoices()).toHaveLength(2);
    expect(getAllVoices().some(v => v.value === DEFAULT_VOICE)).toBe(true);
    expect(getDefaultSpeedForEngine('kokoro')).toBe(1.06);
    expect(getAdaptiveSpeed('kokoro', 'Ok')).toBe(1.06);
    expect(normalizeKokoroText('ok')).toBe('Okay.');
    expect(normalizeKokoroText('Thank you!')).toBe('Thank you.');
    expect(normalizeKokoroText('Mechanic after this one')).toBe('Mechanic after this one.');
  });

  test('resolveVoiceId upgrades bare Kokoro IDs, supports SAPI voices, and maps removed voices safely', () => {
    expect(resolveVoiceId('af_bella')).toBe('kokoro:af_bella');
    expect(resolveVoiceId('kokoro:af_nicole')).toBe('kokoro:af_nicole');
    expect(resolveVoiceId('sapi:Microsoft Ryan')).toBe('sapi:Microsoft Ryan');
    expect(parseVoiceRef('sapi:Microsoft Ryan').engine).toBe('sapi');
    expect(resolveVoiceId('kokoro:bm_fable')).toBe(DEFAULT_VOICE);
    expect(resolveVoiceId('supertonic:M5')).toBe(DEFAULT_VOICE);
    expect(resolveVoiceId('en-US-AriaNeural')).toBe('kokoro:af_bella');
    expect(resolveVoiceId(null)).toBe(DEFAULT_VOICE);
  });

  test('Kokoro voice blending resolves valid Kokoro targets and interpolates vectors accurately', () => {
    expect(resolveKokoroBlendVoice('kokoro:af_nicole')).toBe('af_nicole');
    expect(resolveKokoroBlendVoice('af_bella')).toBe('af_bella');
    expect(resolveKokoroBlendVoice('bm_fable')).toBeNull();
    expect(resolveKokoroBlendVoice('supertonic:M1')).toBeNull();
    expect(resolveKokoroBlendVoice('')).toBeNull();

    expect(clampBlendRatio(0.4)).toBe(0.4);
    expect(clampBlendRatio(0)).toBe(0.05);
    expect(clampBlendRatio(2)).toBe(0.95);

    const a = new Float32Array([1, 0, -1]);
    const b = new Float32Array([0, 1, 1]);
    const mid = blendStyleVectors(a, b, 0.5);
    expect(mid[0]).toBeCloseTo(0.5);
    expect(mid[1]).toBeCloseTo(0.5);
    expect(mid[2]).toBeCloseTo(0.0);
  });

  test('trimSilence strips excess dead air while guaranteeing safe lead-in and tail padding', () => {
    const sr = 1000;
    const samples = new Float32Array(1200);
    // Speech only between index 500..600 (100ms of speech with 500ms/600ms dead air)
    for (let i = 500; i < 600; i++) {
      samples[i] = 0.5;
    }
    const trimmed = trimSilence(samples, sr, 0.01);
    // 90ms lead + 100ms speech + 180ms tail = 370 samples
    expect(trimmed.length).toBe(370);
    expect(trimmed[0]).toBe(0);
    expect(trimmed[140]).toBeCloseTo(0.5);
  });

  test('timeStretch speeds speech up without changing pitch, and pace correction never slows speech', () => {
    const sr = 24000;
    const tone = new Float32Array(sr);
    for (let i = 0; i < tone.length; i++) {
      tone[i] = 0.5 * Math.sin((2 * Math.PI * 200 * i) / sr);
    }
    const fast = timeStretch(tone, sr, 1.5);
    expect(fast.length).toBeGreaterThan(sr / 1.5 - sr * 0.05);
    expect(fast.length).toBeLessThan(sr / 1.5 + sr * 0.05);
    // Pitch preserved: count zero crossings per second (~400 for a 200 Hz tone).
    let zc = 0;
    const mid = fast.subarray(1000, fast.length - 1000);
    for (let i = 1; i < mid.length; i++) {
      if ((mid[i - 1] < 0) !== (mid[i] < 0)) {
        zc++;
      }
    }
    expect(zc / (mid.length / sr)).toBeGreaterThan(360);
    expect(zc / (mid.length / sr)).toBeLessThan(440);

    expect(timeStretch(tone, sr, 1)).toBe(tone);
    expect(activeSpeechSeconds(tone, sr)).toBeCloseTo(1, 1);
    expect(paceCorrectionRate(5, 1, 11.5)).toBeCloseTo(1.4);
    expect(paceCorrectionRate(12, 1, 11.5)).toBe(1);
    expect(paceCorrectionRate(9, 1, 11.5)).toBeCloseTo(11.5 / 9);
  });

  test('normalizeAudio scales quiet voices to target peak without boosting pure silence', () => {
    const quiet = new Float32Array([0, 0.25, -0.4, 0.1]);
    const norm = normalizeAudio(quiet, 0.85, 3.5);
    expect(Math.max(...Array.from(norm, Math.abs))).toBeCloseTo(0.85, 2);

    const silent = new Float32Array([0, 0.001, -0.001]);
    expect(normalizeAudio(silent, 0.85, 3.5)).toBe(silent);
  });

  test('encodeWav creates valid 16-bit mono PCM WAV header and guards NaN samples', () => {
    const samples = new Float32Array([0, 0.5, Number.NaN, 1.5, -1.5]);
    const wav = encodeWav(samples, 44100);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(44100);
    expect(wav.length).toBe(44 + samples.length * 2);
    expect(wav.readInt16LE(44 + 4)).toBe(0);
    expect(wav.readInt16LE(44 + 6)).toBe(32767);
    expect(wav.readInt16LE(44 + 8)).toBe(-32768);
  });

  test('concatAudioChunks joins multiple sentence chunks with silence gap', () => {
    const a = new Float32Array([0.2, 0.3]);
    const b = new Float32Array([0.4, 0.5]);
    const merged = concatAudioChunks([a, b], 1000, 10);
    expect(merged.length).toBe(14);
    expect(merged[0]).toBeCloseTo(0.2);
    expect(merged[5]).toBe(0);
    expect(merged[12]).toBeCloseTo(0.4);
  });
});

describe('Helpers (shortcuts, soundboard, cache, history, window bounds)', () => {
  test('parseAccelerator handles modifiers, letters, F-keys, and rejects invalid tokens', () => {
    const mockLib = { UiohookKey: { E: 18, F13: 100, Numpad7: 71, NumpadHome: 72 } };
    const altE = parseAccelerator('Alt+E', mockLib, 'win32');
    expect(altE.alt).toBe(true);
    expect(altE.typing).toBe(false);
    expect(altE.keycodes.has(18)).toBe(true);
    expect(parseAccelerator('Ctrl++', mockLib, 'win32')).toBeNull();
  });

  test('sanitizeSoundboard accepts array or object format and strips bad entries', () => {
    const cleaned = sanitizeSoundboard({
      app: 'voice-bot',
      soundboard: [
        { label: '  Hello ', text: ' Hi there ', gameHotkey: 'F13' },
        { label: '', text: 'ignored' },
        null
      ]
    });
    expect(cleaned).toEqual([{ label: 'Hello', text: 'Hi there', gameHotkey: 'F13' }]);
  });

  test('buildCacheKey differentiates voice, text, and Kokoro blend settings', () => {
    const k1 = buildCacheKey('kokoro:bm_fable', 'Hello');
    const k2 = buildCacheKey('kokoro:bm_fable', 'Hello', 'am_onyx', 0.5);
    const k3 = buildCacheKey('kokoro:bm_fable', 'Hello', 'am_onyx', 0.7);
    const k4 = buildCacheKey('supertonic:M1', 'Hello');
    expect(k1).not.toBe(k2);
    expect(k2).not.toBe(k3);
    expect(k1).not.toBe(k4);
  });

  test('pushHistory deduplicates, moves repeated item to front, and caps length', () => {
    expect(pushHistory(['two', 'one', 'three'], 'one', 3)).toEqual(['one', 'two', 'three']);
    expect(pushHistory(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
  });

  test('clampWindowBounds resets off-screen coordinates to centered defaults', () => {
    const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
    expect(clampWindowBounds({ x: 100, y: 100, width: 900, height: 700 }, displays))
      .toEqual({ x: 100, y: 100, width: 900, height: 700 });
    expect(clampWindowBounds({ x: 5000, y: 100, width: 900, height: 700 }, displays))
      .toEqual({ width: 900, height: 700 });
  });
});
