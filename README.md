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

## Quick Setup Guide (Discord)

Follow these 3 steps to get Voice Bot speaking in Discord:

### 1. Install VB-Cable (Virtual Microphone)
Voice Bot sends its audio into a virtual cable so Discord hears it as your microphone.

1. Download **VB-CABLE Virtual Audio Device** from [vb-audio.com/Cable](https://vb-audio.com/Cable/).
2. Extract the downloaded `.zip` file.
3. Right-click **`VBCABLE_Setup_x64.exe`** → **Run as administrator** → click **Install Driver** (restart your PC if prompted).

### 2. Install Voice Bot (+ Optional Microsoft Natural Voices)
1. Go to **[Releases](https://github.com/RavenMods/voice-bot/releases/latest)** and download:
   - **`Voice Bot-Portable-3.7.0.exe`** *(single-file portable app — double-click, no install needed)*, **or**
   - **`Voice Bot-Setup-3.7.0.exe`** *(standard Windows installer with Desktop & Start Menu shortcuts)*.
   - *(Note: Because this is an unsigned open-source build, Windows SmartScreen may show "More info → Run anyway" on first launch.)*
2. **Bella** and **Nicole** work offline immediately out of the box.
3. **Optional — Add 8 offline Microsoft Natural voices (`Ryan`, `Andrew HD`, `Guy`, `Sonia`, `Aria`, `Jenny`, `Prabhat`, `Neerja`) on Windows 11:**
   - Download **`Install-Windows-Natural-Voices.bat`** from the same **[Releases](https://github.com/RavenMods/voice-bot/releases/latest)** page and double-click it.
   - When the **NaturalVoiceSAPIAdapter** window opens:
     1. Click **Install** on the **64-bit** version (accept the UAC prompt).
     2. Uncheck **Enable Microsoft Edge online voices** (keeps everything 100% offline).
     3. Close the window, then click **Settings → Refresh voices** in Voice Bot.

### 3. Connect Voice Bot to Discord
1. Open **Voice Bot** → **Settings** → **Audio** → set **Output Device** to **`CABLE Input (VB-Audio Virtual Cable)`**.
2. Open **Discord** → **User Settings** → **Voice & Video** → set **Input Device (Microphone)** to **`CABLE Output (VB-Audio Virtual Cable)`**.
3. *(Recommended in Discord)* If Discord clips the start of short words, turn **Noise Suppression (Krisp)** off or lower your **Input Sensitivity** threshold.

---

## Soundboard Shortcuts & Commands

Create instant callout buttons for phrases you use often and bind any of them to a global keyboard shortcut (such as `F13`, `F14`, `F15`, or combos like `Alt+1`):

- **Add a phrase:** Click **+ Add**, type what you want Voice Bot to say, and press **Enter**.
- **Assign a shortcut:** Hover any soundboard button, click the edit icon, click the shortcut field, and press your key (press `Esc` or `Backspace` to clear).
- **Always active:** Your shortcuts work globally while gaming or in Discord — even when Voice Bot is minimized to the tray — and every phrase pre-caches in the background for **0 ms** playback.
- **Reorder:** Drag and drop buttons into any order.

<p align="center">
  <img src="assets/preview-soundboard.png" alt="Assigning a custom shortcut to a soundboard phrase" width="100%" />
</p>

## Features

- **100% Local & Offline Neural Voices**
  - **Bundled Kokoro-82M (24 kHz):** **Bella** & **Nicole** work immediately offline with live 2-voice blending.
  - **Microsoft Natural Voices (Offline):** Auto-discovers installed Windows 11 Narrator Natural Voices (`Ryan`, `Andrew HD`, `Guy`, `Sonia`, `Aria`, etc.) via `NaturalVoiceSAPIAdapter` (~25 ms local synthesis).
- **Clean Minimalist UI:** System, Light, Dark, and true **OLED** themes with 5 colour accents, smooth sliding toggle animations, `Ctrl + Scroll` / `Ctrl + +/-` zoom, Always-on-Top pin, and a responsive viewport-locked layout built for both widescreen and half-screen vertical monitors.

## Build From Source

```bash
npm install
npm start
npm run lint:check
npm test
npm run build:win
```
