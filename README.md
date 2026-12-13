# 2048 — Puzzle Game

A fast, high-contrast, offline-first **2048** puzzle web & Android (Capacitor) application designed for instant responsiveness and massive static concurrency.

## Features

- **Strong, High-Contrast Interface**: Crisp WCAG-readable tile palette across every power of 2 (`2` through `4096+`), GPU-composited `translate3d` animations, floating score popups, and responsive layout for desktop and mobile.
- **Tactile Controls**: Arrow keys, `WASD`, touch swipes, mouse drag swipes, `Z`/`U` for 15-step Undo, `R` for instant Restart, and synthesized Web Audio sound effects (zero external audio files).
- **Encrypted Client Persistence**: Uses the Web Crypto API (`AES-256-GCM` with a non-extractable `CryptoKey` stored in IndexedDB and strict JSON schema validation) in `src/security.js` to protect saved game state, best score, highest tile, and user preferences against tampering.
- **10,000+ Concurrent Users Ready**:
  - 100% client-side execution with zero server roundtrips per move (~13.6 kB gzipped bundle).
  - Zero external runtime font or API dependencies.
  - Offline-first Service Worker (`public/sw.js`) and immutable CDN cache headers (`public/_headers`, `vercel.json`).
- **Hardened Security**:
  - Strict Content Security Policy (`CSP`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
  - Cryptographically unbiased RNG (`crypto.getRandomValues`) in `src/game.js`.
  - Hardened Android manifest (`android:allowBackup="false"`, `android:usesCleartextTraffic="false"`).

## Scripts

```bash
npm install      # Install dependencies
npm run dev      # Start local Vite dev server
npm run build    # Build production static bundle into dist/
npm run preview  # Preview production build locally
npm test         # Run unit, AES-GCM crypto, and 10k-user load tests
```
