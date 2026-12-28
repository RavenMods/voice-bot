# Voice Bot Build Guide

## Prerequisites

- **Node.js** (v18+) and **npm** (v9+)
- Bundled offline model in:
  - `resources/kokoro-model/onnx-community/Kokoro-82M-v1.0-ONNX/`

## Verification & Build

```bash
npm run lint:check
npm run test:ci
npm run build:win
```

Generates:
- `dist/Voice Bot-Portable-3.7.0.exe`
- `dist/Voice Bot-Setup-3.7.0.exe`
