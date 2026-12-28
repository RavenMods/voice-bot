'use strict';

const { spawn } = require('child_process');
const readline = require('readline');

// Persistent hidden PowerShell host for Windows SAPI 5 Natural Voices (24 kHz WAV).
// Keeps System.Speech loaded in memory so each phrase generates in ~25-35 ms offline.

const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$currentVoice = ''

function Write-Json($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  try {
    $req = $line | ConvertFrom-Json
    if ($req.cmd -eq 'list') {
      $list = @()
      foreach ($v in $synth.GetInstalledVoices()) {
        if (-not $v.Enabled) { continue }
        $info = $v.VoiceInfo
        if ($info.Name -match 'Desktop$') { continue }
        $list += @{
          name = $info.Name
          culture = $info.Culture.Name
          gender = $info.Gender.ToString()
        }
      }
      Write-Json @{ id = $req.id; ok = $true; voices = $list }
    } elseif ($req.cmd -eq 'speak') {
      $sw = [System.Diagnostics.Stopwatch]::StartNew()
      if ($currentVoice -ne $req.voice) {
        $synth.SelectVoice($req.voice)
        $currentVoice = $req.voice
      }
      $synth.SetOutputToWaveFile($req.outFile, $fmt)
      $synth.Speak($req.text)
      $synth.SetOutputToNull()
      $sw.Stop()
      Write-Json @{ id = $req.id; ok = $true; ms = [int]$sw.ElapsedMilliseconds; sampleRate = 24000 }
    } elseif ($req.cmd -eq 'quit') {
      break
    }
  } catch {
    $errId = if ($req -and $req.id) { $req.id } else { 0 }
    Write-Json @{ id = $errId; ok = $false; error = $_.Exception.Message }
  }
}
$synth.Dispose()
`;

let proc = null;
let rl = null;
let nextId = 1;
const pending = new Map();
let cachedVoices = null;

function rejectAll(err) {
  for (const [id, p] of pending.entries()) {
    pending.delete(id);
    p.reject(err);
  }
}

function ensureHost() {
  if (process.platform !== 'win32') {
    return null;
  }
  if (proc && !proc.killed && proc.exitCode === null) {
    return proc;
  }

  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  proc = spawn('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle', 'Hidden',
    '-EncodedCommand', encoded
  ], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });

  rl = readline.createInterface({ input: proc.stdout });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    const p = pending.get(msg.id);
    if (!p) {
      return;
    }
    pending.delete(msg.id);
    if (msg.ok) {
      p.resolve(msg);
    } else {
      p.reject(new Error(msg.error || 'Windows Natural Voice synthesis failed'));
    }
  });

  proc.on('error', (err) => {
    rejectAll(err);
    proc = null;
  });

  proc.on('exit', () => {
    rejectAll(new Error('Windows Natural Voice host exited'));
    proc = null;
  });

  return proc;
}

function sendRequest(payload) {
  const host = ensureHost();
  if (!host) {
    return Promise.reject(new Error('Windows Natural Voices are only available on Windows'));
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      host.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
    } catch (err) {
      pending.delete(id);
      reject(err);
    }
  });
}

function formatSapiVoice(raw) {
  const cleanName = String(raw.name || '').replace(/^Microsoft\s+/i, '').trim() || raw.name;
  const locale = raw.culture || 'en-US';
  const langLabel = locale === 'en-GB' ? 'English (UK)'
    : locale === 'en-AU' ? 'English (AU)'
      : locale.startsWith('en') ? 'English (US)' : locale;
  return {
    value: `sapi:${raw.name}`,
    engine: 'sapi',
    voiceId: raw.name,
    name: `${cleanName} (Natural)`,
    shortName: cleanName,
    locale,
    gender: raw.gender === 'Female' ? 'Female' : 'Male',
    lang: langLabel,
    badge: 'Microsoft'
  };
}

async function listSapiVoices(forceRefresh = false) {
  if (process.platform !== 'win32') {
    return [];
  }
  if (cachedVoices && !forceRefresh) {
    return cachedVoices;
  }
  try {
    const res = await sendRequest({ cmd: 'list' });
    const rawList = Array.isArray(res.voices) ? res.voices : (res.voices ? [res.voices] : []);
    cachedVoices = rawList
      .filter(v => v && v.name)
      .map(formatSapiVoice)
      .sort((a, b) => a.shortName.localeCompare(b.shortName));
    return cachedVoices;
  } catch (err) {
    console.warn('Could not enumerate Windows Natural Voices:', err.message);
    return [];
  }
}

async function synthesizeSapi(voiceName, text, outFile) {
  const res = await sendRequest({ cmd: 'speak', voice: voiceName, text, outFile });
  return {
    outFile,
    engine: 'sapi',
    sampleRate: res.sampleRate || 24000,
    ms: res.ms || 0
  };
}

function stopSapiHost() {
  if (!proc) {
    return;
  }
  try {
    proc.stdin.write(JSON.stringify({ id: 0, cmd: 'quit' }) + '\n');
  } catch { /* ignore */ }
  try {
    proc.kill();
  } catch { /* ignore */ }
  proc = null;
  rl = null;
}

module.exports = {
  listSapiVoices,
  synthesizeSapi,
  stopSapiHost
};
