'use strict';

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { Tensor, env } = require('@huggingface/transformers');
const { KokoroTTS } = require('kokoro-js');
const { phonemize } = require('phonemizer');

const {
  getAdaptiveSpeed,
  normalizeKokoroText,
  clampBlendRatio,
  blendStyleVectors,
  trimSilence,
  activeSpeechSeconds,
  paceCorrectionRate,
  timeStretch,
  normalizeAudio,
  encodeWav,
  concatAudioChunks
} = require('./voices');

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const KOKORO_TARGET_PACE = Number(process.env.VB_KOKORO_PACE) || 11.0;
const KOKORO_VOICE_PACE = { af_nicole: 9.2 };
const KOKORO_VOICE_SPEED = { af_nicole: 0.96 };

let loadedKokoro = null;
let loadingPromise = null;
const kokoroVoiceCache = new Map();

function splitTextChunks(text, maxChars = 260) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return [];
  }
  if (clean.length <= maxChars) {
    return [clean];
  }
  const sentences = clean.match(/[^.!?]+[.!?]*\s*/g) || [clean];
  const chunks = [];
  let current = '';
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) {
      continue;
    }
    if (current && (current.length + 1 + s.length) > maxChars) {
      chunks.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
}

function loadKokoroVoiceVector(voiceId) {
  if (kokoroVoiceCache.has(voiceId)) {
    return kokoroVoiceCache.get(voiceId);
  }
  const kokoroEntryDir = path.dirname(require.resolve('kokoro-js'));
  const binPath = path.resolve(kokoroEntryDir, '..', 'voices', `${voiceId}.bin`);
  const buf = fs.readFileSync(binPath);
  const vec = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  kokoroVoiceCache.set(voiceId, vec);
  return vec;
}

const PUNCT_RE = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g;

async function phonemizeForKokoro(text, langCode) {
  const normalized = text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\S \n]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();

  const parts = [];
  let last = 0;
  for (const m of normalized.matchAll(PUNCT_RE)) {
    if (last < m.index) {
      parts.push({ punct: false, text: normalized.slice(last, m.index) });
    }
    if (m[0].length > 0) {
      parts.push({ punct: true, text: m[0] });
    }
    last = m.index + m[0].length;
  }
  if (last < normalized.length) {
    parts.push({ punct: false, text: normalized.slice(last) });
  }

  const espeakLang = langCode === 'a' ? 'en-us' : 'en';
  const mapped = await Promise.all(parts.map(async p => (
    p.punct ? p.text : (await phonemize(p.text, espeakLang)).join(' ')
  )));
  let out = mapped.join('')
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l');
  if (langCode === 'a') {
    out = out.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
  }
  return out.trim();
}

async function ensureKokoro() {
  if (loadedKokoro) {
    return loadedKokoro;
  }
  if (!loadingPromise) {
    loadingPromise = (async () => {
      const t0 = Date.now();
      const modelRoot = workerData.kokoroDir;
      env.cacheDir = modelRoot;
      env.localModelPath = modelRoot;
      env.allowLocalModels = true;
      env.allowRemoteModels = false;

      parentPort.postMessage({ type: 'status', engine: 'kokoro', state: 'loading' });
      const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype: 'fp32',
        device: 'cpu'
      });
      loadedKokoro = tts;
      parentPort.postMessage({ type: 'status', engine: 'kokoro', state: 'ready', loadMs: Date.now() - t0 });
      return tts;
    })().catch(err => {
      loadingPromise = null;
      parentPort.postMessage({ type: 'status', engine: 'kokoro', state: 'error', error: err.message });
      throw err;
    });
  }
  return loadingPromise;
}

async function synthesizeKokoro(text, voiceId, blendVoiceId, blendRatio) {
  const tts = await ensureKokoro();
  const segments = splitTextChunks(text, 260);
  const chunks = [];
  const sampleRate = 24000;

  const useBlend = blendVoiceId && blendVoiceId !== voiceId;
  const vecA = loadKokoroVoiceVector(voiceId);
  const vecB = useBlend ? loadKokoroVoiceVector(blendVoiceId) : null;
  const ratio = clampBlendRatio(blendRatio);

  for (const seg of segments) {
    const clean = normalizeKokoroText(seg);
    if (!clean) {
      continue;
    }
    const speed = KOKORO_VOICE_SPEED[voiceId] || getAdaptiveSpeed('kokoro');
    const targetPace = KOKORO_VOICE_PACE[voiceId] || KOKORO_TARGET_PACE;
    const langCode = (useBlend && ratio > 0.5) ? blendVoiceId.charAt(0) : voiceId.charAt(0);
    const phonemes = await phonemizeForKokoro(clean, langCode);
    const { input_ids } = tts.tokenizer(phonemes, { truncation: true });
    const nativeRow = Math.min(Math.max(input_ids.dims.at(-1) - 2, 0), 509);
    const row = Math.max(nativeRow, 16);
    const offset = 256 * row;
    const styleVec = useBlend
      ? blendStyleVectors(vecA.subarray(offset, offset + 256), vecB.subarray(offset, offset + 256), ratio)
      : vecA.subarray(offset, offset + 256);

    const { waveform } = await tts.model({
      input_ids,
      style: new Tensor('float32', styleVec, [1, 256]),
      speed: new Tensor('float32', [speed], [1])
    });
    if (waveform && waveform.data && waveform.data.length) {
      const units = phonemes.replace(/[\sˈˌː.,!?;:"'…—-]/g, '').length;
      const rate = paceCorrectionRate(units, activeSpeechSeconds(waveform.data, sampleRate), targetPace);
      chunks.push(timeStretch(waveform.data, sampleRate, rate));
    }
  }

  return { samples: concatAudioChunks(chunks, sampleRate, 95), sampleRate };
}

async function handleSynthesize(msg) {
  try {
    const { id, voiceId, blendVoiceId, blendRatio, text, outFile } = msg;
    const t0 = Date.now();
    const result = await synthesizeKokoro(text, voiceId, blendVoiceId, blendRatio);

    if (!result || !result.samples || !result.samples.length) {
      throw new Error('Local TTS engine produced empty audio');
    }

    const trimmed = trimSilence(result.samples, result.sampleRate);
    const normalized = normalizeAudio(trimmed, 0.85, 3.5);
    fs.writeFileSync(outFile, encodeWav(normalized, result.sampleRate));

    parentPort.postMessage({
      type: 'result',
      id,
      ok: true,
      outFile,
      engine: 'kokoro',
      sampleRate: result.sampleRate,
      ms: Date.now() - t0,
      durationSec: Number((normalized.length / result.sampleRate).toFixed(2))
    });
  } catch (err) {
    parentPort.postMessage({
      type: 'result',
      id: msg.id,
      ok: false,
      error: (err && err.message) || String(err)
    });
  }
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') {
    return;
  }
  if (msg.type === 'warmup') {
    ensureKokoro().catch(() => {});
  } else if (msg.type === 'synthesize') {
    handleSynthesize(msg);
  }
});
