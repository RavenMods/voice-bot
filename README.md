<div align="center">
  <img src="assets/app-icon.png" alt="Voice Bot" width="72" height="72" />
  <h1>Voice Bot</h1>
  <p>Fast, 100% offline desktop text-to-speech for Discord and gaming.</p>
  <p>
    <a href="https://github.com/RavenMods/voice-bot/releases/latest"><strong>Download Latest Release (v3.7.0)</strong></a>
  </p>
</div>

<br />

<p align="center">
  <img src="assets/preview-dark.png" alt="Voice Bot OLED Dark Theme" width="100%" />
</p>

<table>
  <tr>
    <td width="50%">
      <img src="assets/preview-light.png" alt="Voice Bot Light Theme" width="100%" />
    </td>
    <td width="50%">
      <img src="assets/preview-settings.png" alt="Voice Bot Settings" width="100%" />
    </td>
  </tr>
</table>

## Soundboard Shortcuts & Commands

Create instant callout buttons for phrases you use often and bind any of them to a global keyboard shortcut (such as `F13`, `F14`, `F15`, or key combos like `Alt+1`):

- **Add a phrase:** Click **+ Add**, type what you want Voice Bot to say, and press **Enter**.
- **Assign a shortcut:** Hover any soundboard button, click the edit icon, click the shortcut field, and press your key (press `Esc` or `Backspace` to clear).
- **Always active:** Your shortcuts work globally while gaming or in Discord — even when Voice Bot is minimized to the tray — and every phrase pre-caches in the background for **0 ms** playback.
- **Reorder:** Drag and drop buttons into any order.

<p align="center">
  <img src="assets/preview-soundboard.png" alt="Assigning a custom shortcut to a soundboard phrase" width="100%" />
</p>

## Download

Grab the latest build from **[Releases](https://github.com/RavenMods/voice-bot/releases/latest)**:

- **`Voice Bot-Portable-3.7.0.exe`** — single-file portable app (double-click, no install needed)
- **`Voice Bot-Setup-3.7.0.exe`** — Windows installer (Desktop & Start Menu shortcuts)
- **`Install-Windows-Natural-Voices.bat`** *(optional)* — 1-click helper to add offline Microsoft Natural voices (`Ryan`, `Andrew HD`, `Guy`, `Sonia`, `Aria`, `Jenny`, `Prabhat`, `Neerja`) on Windows 11

> **Windows SmartScreen:** Since this is a free, unsigned open-source build, Windows may show *"Windows protected your PC"* on first launch — click **More info → Run anyway**.

## Features

- **100% Local & Offline Neural Voices**
  - **Bundled Kokoro-82M (24 kHz):** **Bella** & **Nicole** work immediately offline with live 2-voice blending.
  - **Microsoft Natural Voices (Offline):** Auto-discovers installed Windows 11 Narrator Natural Voices (`Ryan`, `Andrew HD`, `Guy`, `Sonia`, `Aria`, etc.) via `NaturalVoiceSAPIAdapter` (~25 ms local synthesis).
- **Discord Audio Routing:** Route output straight to VB-Cable or VoiceMeeter in Settings.
- **Clean Minimalist UI:** System, Light, Dark, and true **OLED** themes with 5 colour accents, smooth sliding toggle animations, `Ctrl + Scroll` / `Ctrl + +/-` zoom, Always-on-Top pin, and a responsive viewport-locked layout built for both widescreen and half-screen vertical monitors.

## Build From Source

```bash
npm install
npm start
npm run lint:check
npm test
npm run build:win
```
