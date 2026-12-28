'use strict';

// Curated offline Kokoro voices (FP32, 24 kHz) + live 2-voice blending.
// Windows 11 Microsoft Natural voices (e.g. Ryan, Guy) are auto-discovered via SAPI.

const KOKORO_VOICES = [
  { value: 'kokoro:af_bella', engine: 'kokoro', voiceId: 'af_bella', name: 'Bella', shortName: 'Bella', locale: 'en-US', gender: 'Female', lang: 'English (US)', badge: 'Kokoro' },
  { value: 'kokoro:af_nicole', engine: 'kokoro', voiceId: 'af_nicole', name: 'Nicole', shortName: 'Nicole', locale: 'en-US', gender: 'Female', lang: 'English (US)', badge: 'Kokoro' }
];

const BUILTIN_VOICES = [...KOKORO_VOICES];
const BUILTIN_BY_VALUE = new Map(BUILTIN_VOICES.map(v => [v.value, v]));
const KOKORO_BY_RAW_ID = new Map(KOKORO_VOICES.map(v => [v.voiceId, v.value]));
const DEFAULT_VOICE = 'kokoro:af_bella';

// Stable, natural per-engine pacing.
const ENGINE_DEFAULT_SPEED = {
  kokoro: 1.06
};

function getAllVoices() {
  return BUILTIN_VOICES;
}

function getDefaultSpeedForEngine(engine) {
  return ENGINE_DEFAULT_SPEED[engine] || 1.06;
}

// The model speed stays in each engine's clean, artifact-free range. Short
// phrases are brought up to sentence pace afterwards by timeStretch, because
// pushing the model's own speed knob is what distorts short male replies.
function getAdaptiveSpeed(engine) {
  return getDefaultSpeedForEngine(engine);
}

// Normalizes short Kokoro text so abbreviations like "ok" and excited 1-2 word
// phrases ("Thank you!") sound natural instead of sassy or clipped.
function normalizeKokoroText(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) {
    return '';
  }
  s = s.replace(/\bok\b/gi, 'Okay');
  const words = s.split(/\s+/).filter(Boolean).length;
  if (words <= 2) {
    s = s.replace(/!+$/, '.');
  }
  if (!/[.!?]$/.test(s)) {
    s += '.';
  }
  return s;
}

function resolveVoiceId(voiceRef) {
  if (typeof voiceRef === 'string') {
    if (voiceRef.startsWith('sapi:') && voiceRef.length > 5) {
      return voiceRef;
    }
    if (BUILTIN_BY_VALUE.has(voiceRef)) {
      return voiceRef;
    }
    if (KOKORO_BY_RAW_ID.has(voiceRef)) {
      return KOKORO_BY_RAW_ID.get(voiceRef);
    }
    const lower = voiceRef.toLowerCase();
    if (lower.includes('nicole')) {
      return 'kokoro:af_nicole';
    }
    if (lower.includes('aria') || lower.includes('ava') || lower.includes('jenny') || lower.includes('natasha') || lower.includes('clara') || lower.includes('sonia')) {
      return 'kokoro:af_bella';
    }
  }
  return DEFAULT_VOICE;
}

function parseVoiceRef(voiceRef) {
  const resolved = resolveVoiceId(voiceRef);
  if (resolved.startsWith('sapi:')) {
    const voiceId = resolved.slice(5);
    const shortName = voiceId.replace(/^Microsoft\s+/i, '').trim() || voiceId;
    return {
      value: resolved,
      engine: 'sapi',
      voiceId,
      name: `${shortName} (Natural)`,
      shortName,
      badge: 'Microsoft'
    };
  }
  return BUILTIN_BY_VALUE.get(resolved) || BUILTIN_VOICES[0];
}

function resolveKokoroBlendVoice(voiceRef) {
  if (!voiceRef || voiceRef === 'none') {
    return null;
  }
  if (KOKORO_BY_RAW_ID.has(voiceRef)) {
    return voiceRef;
  }
  const v = BUILTIN_BY_VALUE.get(voiceRef);
  if (v && v.engine === 'kokoro') {
    return v.voiceId;
  }
  return null;
}

function clampBlendRatio(ratio) {
  const n = Number(ratio);
  if (!Number.isFinite(n)) {
    return 0.5;
  }
  return Math.round(Math.min(0.95, Math.max(0.05, n)) * 100) / 100;
}

function blendStyleVectors(vecA, vecB, ratio) {
  const r = clampBlendRatio(ratio);
  const len = Math.min(vecA.length, vecB.length);
  const out = new Float32Array(len);
  const wA = 1 - r;
  for (let i = 0; i < len; i++) {
    out[i] = vecA[i] * wA + vecB[i] * r;
  }
  return out;
}

// Trims excessive leading/trailing dead air while preserving soft consonants
// (0.002 threshold) and guaranteeing 90ms lead-in + 180ms tail padding so
// Discord's voice gate and VB-Cable never clip the start or end of a phrase.
function trimSilence(samples, sampleRate = 24000, threshold = 0.002) {
  if (!samples || !samples.length) {
    return new Float32Array(0);
  }
  let start = 0;
  while (start < samples.length && (!Number.isFinite(samples[start]) || Math.abs(samples[start]) < threshold)) {
    start++;
  }
  if (start >= samples.length) {
    return samples;
  }
  let end = samples.length - 1;
  while (end > start && (!Number.isFinite(samples[end]) || Math.abs(samples[end]) < threshold)) {
    end--;
  }

  const leadPad = Math.round(sampleRate * 0.09);
  const tailPad = Math.round(sampleRate * 0.18);
  const speechLen = end - start + 1;
  const out = new Float32Array(leadPad + speechLen + tailPad);

  // Copy natural room tone where available inside the pad windows.
  const copyStart = Math.max(0, start - leadPad);
  const copyEnd = Math.min(samples.length, end + 1 + tailPad);
  const destOffset = leadPad - (start - copyStart);
  out.set(samples.subarray(copyStart, copyEnd), destOffset);

  const fade = Math.min(Math.round(sampleRate * 0.006), Math.floor(out.length / 8));
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

// Seconds between the first and last frame that carries real speech energy.
function activeSpeechSeconds(samples, sampleRate = 24000) {
  if (!samples || !samples.length) {
    return 0;
  }
  const win = Math.max(1, Math.round(sampleRate * 0.01));
  let peakAll = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (Number.isFinite(a) && a > peakAll) {
      peakAll = a;
    }
  }
  if (peakAll < 1e-4) {
    return 0;
  }
  const thr = peakAll * 0.06;
  let first = -1;
  let last = -1;
  for (let i = 0, f = 0; i + win <= samples.length; i += win, f++) {
    let p = 0;
    for (let j = i; j < i + win; j++) {
      const a = Math.abs(samples[j]);
      if (a > p) {
        p = a;
      }
    }
    if (p > thr) {
      if (first < 0) {
        first = f;
      }
      last = f;
    }
  }
  return first < 0 ? 0 : ((last - first + 1) * win) / sampleRate;
}

// Rate needed to bring a clip up to a target speaking pace (units/sec),
// never slowing speech down and capped at 1.4x so words never skip or clip.
function paceCorrectionRate(units, speechSeconds, targetRate, maxRate = 1.4) {
  if (!(units > 0) || !(speechSeconds > 0) || !(targetRate > 0)) {
    return 1;
  }
  const actual = units / speechSeconds;
  const rate = targetRate / actual;
  if (rate < 1.06) {
    return 1;
  }
  return Math.min(maxRate, rate);
}

// Pitch-preserving WSOLA time-stretch with normalized cross-correlation
// so phase stays locked without mid-word skips or clipped endings.
function timeStretch(input, sampleRate = 24000, rate = 1) {
  if (!input || input.length < 2 || !(rate > 1.01)) {
    return input;
  }
  const frame = Math.max(16, Math.round(sampleRate * 0.03));
  const hopOut = Math.floor(frame / 2);
  const hopIn = hopOut * rate;
  const tol = Math.round(sampleRate * 0.006);
  if (input.length < frame * 2) {
    return input;
  }

  const win = new Float32Array(frame);
  for (let i = 0; i < frame; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1));
  }

  const outLen = Math.ceil(input.length / rate) + frame * 3;
  const out = new Float32Array(outLen);
  const norm = new Float32Array(outLen);
  let outPos = 0;
  let nominal = 0;
  let prevStart = -1;

  while (nominal + frame <= input.length && outPos + frame <= outLen) {
    const center = Math.round(nominal);
    let best = Math.min(center, input.length - frame);
    if (prevStart >= 0) {
      const ref = prevStart + hopOut;
      let refEnergy = 1e-9;
      for (let k = 0; k < hopOut && ref + k < input.length; k++) {
        refEnergy += input[ref + k] * input[ref + k];
      }
      let bestScore = -Infinity;
      for (let d = -tol; d <= tol; d++) {
        const cand = center + d;
        if (cand < 0 || cand + frame > input.length) {
          continue;
        }
        let dot = 0;
        let candEnergy = 1e-9;
        for (let k = 0; k < hopOut && ref + k < input.length; k++) {
          const c = input[cand + k];
          dot += c * input[ref + k];
          candEnergy += c * c;
        }
        const score = dot / Math.sqrt(candEnergy * refEnergy);
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
    }
    for (let k = 0; k < frame; k++) {
      out[outPos + k] += input[best + k] * win[k];
      norm[outPos + k] += win[k];
    }
    prevStart = best;
    outPos += hopOut;
    nominal += hopIn;
  }

  // Flush the final tail frame so the last consonant is never dropped.
  const tailStart = Math.max(0, input.length - frame);
  if (prevStart < tailStart && outPos + frame <= outLen) {
    for (let k = 0; k < frame; k++) {
      out[outPos + k] += input[tailStart + k] * win[k];
      norm[outPos + k] += win[k];
    }
    outPos += hopOut;
  }

  const finalLen = Math.min(outLen, outPos + hopOut);
  const result = new Float32Array(finalLen);
  for (let i = 0; i < finalLen; i++) {
    result[i] = norm[i] > 1e-3 ? out[i] / norm[i] : out[i];
  }
  return result;
}

// Normalizes peak amplitude so every voice plays at consistent loudness on Discord.
function normalizeAudio(samples, targetPeak = 0.85, maxGain = 3.5) {
  if (!samples || !samples.length) {
    return new Float32Array(0);
  }
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (Number.isFinite(v)) {
      const a = Math.abs(v);
      if (a > peak) {
        peak = a;
      }
    }
  }
  if (peak < 0.005) {
    return samples;
  }
  const gain = Math.min(maxGain, targetPeak / peak);
  if (Math.abs(gain - 1) < 0.03) {
    return samples;
  }
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    out[i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v * gain)) : 0;
  }
  return out;
}

// Encodes mono Float32Array samples (-1..1) into a standard 16-bit PCM WAV Buffer.
function encodeWav(samples, sampleRate = 24000) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = Buffer.allocUnsafe(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    let s = samples[i];
    if (!Number.isFinite(s)) {
      s = 0;
    } else if (s > 1) {
      s = 1;
    } else if (s < -1) {
      s = -1;
    }
    const int16 = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    buffer.writeInt16LE(int16, offset);
    offset += 2;
  }
  return buffer;
}

function concatAudioChunks(chunks, sampleRate = 24000, gapMs = 95) {
  if (!chunks.length) {
    return new Float32Array(0);
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  const gapSamples = Math.round((sampleRate * gapMs) / 1000);
  const total = chunks.reduce((acc, c) => acc + c.length, 0) + gapSamples * (chunks.length - 1);
  const out = new Float32Array(total);
  let offset = 0;
  chunks.forEach((chunk, idx) => {
    out.set(chunk, offset);
    offset += chunk.length;
    if (idx < chunks.length - 1) {
      offset += gapSamples;
    }
  });
  return out;
}

module.exports = {
  KOKORO_VOICES,
  BUILTIN_VOICES,
  DEFAULT_VOICE,
  ENGINE_DEFAULT_SPEED,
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
};
