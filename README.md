# Voice Bot

A fast, 100% offline desktop text-to-speech app for talking on Discord and gaming without a microphone or internet connection.

## Download

Grab the latest build from the **[Releases](../../releases/latest)** page:
- **`Voice Bot-Portable-3.6.0.exe`** — single-file portable app (just double-click, no install needed)
- **`Voice Bot-Setup-3.6.0.exe`** — standard Windows installer (Desktop & Start Menu shortcuts)
- **`Install-Windows-Natural-Voices.bat`** *(optional)* — 1-click helper to add offline Microsoft Natural voices (`Ryan`, `Andrew HD`, `Guy`, `Sonia`, `Aria`, `Jenny`, `Prabhat`, `Neerja`) on Windows 11

> **Windows SmartScreen:** Since this is a free, unsigned open-source app, Windows may show *"Windows protected your PC"* on first launch — click **More info → Run anyway**.

## Features

- **100% Local & Offline Neural Voices**
  - **Bundled Kokoro-82M (24 kHz):** **Bella** & **Nicole** work immediately offline with live 2-voice blending.
  - **Microsoft Natural Voices (Offline):** Auto-discovers installed Windows 11 Narrator Natural Voices (`Ryan`, `Andrew HD`, `Guy`, `Sonia`, `Aria`, etc.) via `NaturalVoiceSAPIAdapter` (~25 ms synthesis).
- **Soundboard & Global Hotkeys:** Always-active global hotkeys (`Ctrl+Shift+1..9` or custom per-button keys), plus global Stop & Skip hotkeys and background 0 ms caching.
- **Discord Audio Routing:** Route output straight to VB-Cable or VoiceMeeter in Settings.
- **Clean Minimalist UI:** System, Light, Dark, and true **OLED** themes with 5 colour accents, `Ctrl + Scroll` / `Ctrl + +/-` zoom, Always-on-Top pin, and a responsive layout built for both widescreen and half-screen vertical monitors.

## Build From Source

```bash
npm install
npm start
npm run lint:check
npm test
npm run build:win
```
