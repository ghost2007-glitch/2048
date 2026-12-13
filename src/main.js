/**
 * main.js — Application entry point for 2048
 *
 * Features:
 * - Encrypted & integrity-checked local persistence (AES-256-GCM via Web Crypto)
 * - 15-step undo stack, move buffering, GPU-composited animations
 * - Touch swipe, mouse drag swipe, and Arrow/WASD keyboard controls
 * - Offline-first Service Worker registration for high-concurrency static delivery
 */

import './style.css';
import {
  createEmptyBoard,
  cloneBoard,
  spawnTile,
  applyMove,
  checkWin,
  checkLoss,
  getMaxTile,
  GRID_SIZE,
} from './game.js';

import {
  showScreen,
  showOverlay,
  hideOverlay,
  updateScoreDisplay,
  updateHomeStats,
  updateUndoButton,
  updateSoundButton,
  popScoreAdd,
  renderBoard,
  moveTileEl,
  removeTileEl,
  upgradeTileEl,
  addTileEl,
  repositionAllTiles,
  initGridObserver,
} from './ui.js';

import {
  secureStorage,
  validateBestScore,
  validateGameState,
  validatePreferences,
} from './security.js';

import { soundFX } from './sound.js';

// ─── Storage Keys ─────────────────────────────────────────────────────────────
const BEST_KEY = 'puzzle2048_best_v2';
const BEST_TILE_KEY = 'puzzle2048_best_tile_v2';
const STATE_KEY = 'puzzle2048_state_v2';
const PREFS_KEY = 'puzzle2048_prefs_v2';
const MAX_UNDO_STEPS = 15;

// ─── Runtime State ────────────────────────────────────────────────────────────
let board = createEmptyBoard();
let score = 0;
let bestScore = 0;
let bestTile = 0;
let moves = 0;
let tiles = []; // [{ id, value, r, c }]
let undoStack = [];
let nextTileId = 1;
let gameActive = false;
let wonAlready = false;
let isAnimating = false;
let queuedDirection = null;
let sessionToken = 0;
let savedGameCache = null;

const pendingTimers = new Set();

function trackTimer(fn, ms) {
  const id = setTimeout(() => {
    pendingTimers.delete(id);
    fn();
  }, ms);
  pendingTimers.add(id);
  return id;
}

function clearPendingTimers() {
  for (const id of pendingTimers) {
    clearTimeout(id);
  }
  pendingTimers.clear();
}

function delaySession(ms, token) {
  return new Promise(resolve => {
    trackTimer(() => resolve(token === sessionToken), ms);
  });
}

function makeTileId() {
  return nextTileId++;
}

function rebuildTilesFromBoard(sourceBoard) {
  const rebuilt = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const value = sourceBoard[r][c];
      if (value !== null) {
        rebuilt.push({ id: makeTileId(), value, r, c });
      }
    }
  }
  return rebuilt;
}

// ─── Encrypted Persistence ────────────────────────────────────────────────────
async function persistActiveGame() {
  if (!gameActive && checkLoss(board)) {
    secureStorage.removeItem(STATE_KEY);
    savedGameCache = null;
    return;
  }
  const snapshot = {
    board: cloneBoard(board),
    score,
    moves,
    wonAlready,
  };
  savedGameCache = snapshot;
  await secureStorage.setSecureItem(STATE_KEY, snapshot, validateGameState);
}

async function persistBestMetrics(newScore, maxTile) {
  if (newScore > bestScore) {
    bestScore = newScore;
    await secureStorage.setSecureItem(BEST_KEY, bestScore, validateBestScore);
  }
  if (maxTile > bestTile) {
    bestTile = maxTile;
    await secureStorage.setSecureItem(BEST_TILE_KEY, bestTile, validateBestScore);
  }
}

function refreshHomeUI() {
  updateHomeStats({
    bestScore,
    bestTile,
    savedGame: savedGameCache,
  });
}

// ─── Game Lifecycle ───────────────────────────────────────────────────────────
function startNewGame() {
  clearPendingTimers();
  sessionToken++;
  isAnimating = false;
  queuedDirection = null;

  board = createEmptyBoard();
  score = 0;
  moves = 0;
  tiles = [];
  undoStack = [];
  wonAlready = false;
  gameActive = true;

  const s1 = spawnTile(board);
  if (s1) tiles.push({ id: makeTileId(), ...s1 });
  const s2 = spawnTile(board);
  if (s2) tiles.push({ id: makeTileId(), ...s2 });

  const maxTile = getMaxTile(board);
  if (maxTile > bestTile) {
    persistBestMetrics(bestScore, maxTile);
  }

  hideOverlay();
  showScreen('screen-game');
  requestAnimationFrame(() => {
    renderBoard(tiles.map(t => ({ ...t, isNew: true })));
    updateScoreDisplay(score, bestScore, moves, maxTile);
    updateUndoButton(undoStack.length);
  });

  persistActiveGame();
}

function resumeSavedGame() {
  if (!savedGameCache || !validateGameState(savedGameCache)) {
    startNewGame();
    return;
  }

  clearPendingTimers();
  sessionToken++;
  isAnimating = false;
  queuedDirection = null;

  board = cloneBoard(savedGameCache.board);
  score = savedGameCache.score;
  moves = savedGameCache.moves;
  wonAlready = savedGameCache.wonAlready;
  undoStack = [];
  gameActive = !checkLoss(board);
  tiles = rebuildTilesFromBoard(board);

  hideOverlay();
  showScreen('screen-game');
  requestAnimationFrame(() => {
    renderBoard(tiles.map(t => ({ ...t, isNew: false })));
    updateScoreDisplay(score, bestScore, moves, getMaxTile(board));
    updateUndoButton(undoStack.length);
  });
}

function undoLastMove() {
  if (!gameActive || isAnimating || undoStack.length === 0) return;

  const prev = undoStack.pop();
  board = cloneBoard(prev.board);
  score = prev.score;
  moves = prev.moves;
  wonAlready = prev.wonAlready;
  tiles = rebuildTilesFromBoard(board);

  renderBoard(tiles);
  updateScoreDisplay(score, bestScore, moves, getMaxTile(board));
  updateUndoButton(undoStack.length);
  soundFX.playSlide();
  persistActiveGame();
}

// ─── Move Processing ──────────────────────────────────────────────────────────
async function processMove(direction) {
  if (!gameActive) return;

  if (isAnimating) {
    queuedDirection = direction;
    return;
  }

  const { newBoard, score: gained, moved } = applyMove(board, direction);
  if (!moved) return;

  const token = sessionToken;
  isAnimating = true;

  // Save snapshot for Undo before applying move
  undoStack.push({
    board: cloneBoard(board),
    score,
    moves,
    wonAlready,
  });
  if (undoStack.length > MAX_UNDO_STEPS) {
    undoStack.shift();
  }
  updateUndoButton(undoStack.length);

  const oldBoard = cloneBoard(board);
  board = newBoard;
  moves += 1;

  const maxMerged = reconcileTiles(oldBoard, newBoard, direction, token);

  const prevBest = bestScore;
  if (gained > 0) {
    score += gained;
    popScoreAdd(gained);
    soundFX.playMerge(maxMerged);
  } else {
    soundFX.playSlide();
  }

  const maxTile = getMaxTile(board);
  await persistBestMetrics(score, maxTile);
  updateScoreDisplay(score, bestScore, moves, maxTile);

  // Wait for GPU slide transition (110ms)
  const stillValid1 = await delaySession(120, token);
  if (!stillValid1) return;

  const spawned = spawnTile(board);
  if (spawned) {
    const newTile = { id: makeTileId(), ...spawned };
    tiles.push(newTile);
    addTileEl({ ...newTile, isNew: true });
  }

  const updatedMaxTile = getMaxTile(board);
  updateScoreDisplay(score, bestScore, moves, updatedMaxTile);

  // Brief settle for spawn pop-in
  const stillValid2 = await delaySession(90, token);
  if (!stillValid2) return;

  isAnimating = false;

  // Win check (once per session)
  if (!wonAlready && checkWin(board)) {
    wonAlready = true;
    gameActive = false;
    queuedDirection = null;
    soundFX.playWin();
    await persistActiveGame();
    showOverlay({
      type: 'win',
      score,
      maxTile: updatedMaxTile,
      moves,
      isNewBest: score > prevBest && score > 0,
    });
    return;
  }

  // Loss check
  if (checkLoss(board)) {
    gameActive = false;
    queuedDirection = null;
    soundFX.playGameOver();
    secureStorage.removeItem(STATE_KEY);
    savedGameCache = null;
    const stillValid3 = await delaySession(180, token);
    if (!stillValid3) return;
    showOverlay({
      type: 'loss',
      score,
      maxTile: updatedMaxTile,
      moves,
      isNewBest: score > prevBest && score > 0,
    });
    return;
  }

  persistActiveGame();

  // Process buffered swipe/key immediately if one arrived mid-slide
  if (queuedDirection) {
    const nextDir = queuedDirection;
    queuedDirection = null;
    processMove(nextDir);
  }
}

function reconcileTiles(oldBoard, newBoard, direction, token) {
  const N = GRID_SIZE;
  const mapping = computeMoveMappings(oldBoard, direction);

  const newTiles = [];
  const usedOldIds = new Set();
  const removedIds = new Set();
  const mergedUpgrades = [];
  let maxMergedValue = 0;

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const targetVal = newBoard[r][c];
      if (targetVal === null) continue;
      const info = mapping[r][c];
      if (!info) continue;

      const { survivingFrom, mergedFrom } = info;
      const primaryOldTile = tiles.find(
        t => t.r === survivingFrom.r && t.c === survivingFrom.c && !usedOldIds.has(t.id)
      );
      if (!primaryOldTile) continue;

      usedOldIds.add(primaryOldTile.id);

      if (mergedFrom) {
        const secondaryTile = tiles.find(
          t => t.r === mergedFrom.r && t.c === mergedFrom.c && !usedOldIds.has(t.id)
        );
        if (secondaryTile) {
          usedOldIds.add(secondaryTile.id);
          moveTileEl(secondaryTile.id, r, c);
          removedIds.add(secondaryTile.id);
        }
        moveTileEl(primaryOldTile.id, r, c);
        mergedUpgrades.push({ id: primaryOldTile.id, value: targetVal });
        if (targetVal > maxMergedValue) maxMergedValue = targetVal;
      } else {
        moveTileEl(primaryOldTile.id, r, c);
      }

      newTiles.push({ id: primaryOldTile.id, value: targetVal, r, c });
    }
  }

  trackTimer(() => {
    if (token !== sessionToken) return;
    removedIds.forEach(id => removeTileEl(id));
    mergedUpgrades.forEach(({ id, value }) => upgradeTileEl(id, value));
    tiles = tiles.filter(t => !removedIds.has(t.id));
    newTiles.forEach(nt => {
      const t = tiles.find(tt => tt.id === nt.id);
      if (t) {
        t.r = nt.r;
        t.c = nt.c;
        t.value = nt.value;
      }
    });
  }, 115);

  return maxMergedValue;
}

function computeMoveMappings(srcBoard, direction) {
  const N = GRID_SIZE;
  const mapping = Array.from({ length: N }, () => Array(N).fill(null));

  let coords = buildCoordGrid(N);
  if (direction === 'right') coords = rotateCoordGrid(coords, 2);
  if (direction === 'up') coords = rotateCoordGrid(coords, 3);
  if (direction === 'down') coords = rotateCoordGrid(coords, 1);

  for (let r = 0; r < N; r++) {
    const rowCells = [];
    for (let c = 0; c < N; c++) {
      const { origR, origC } = coords[r][c];
      if (srcBoard[origR][origC] !== null) {
        rowCells.push({ value: srcBoard[origR][origC], origR, origC });
      }
    }

    const result = [];
    let i = 0;
    while (i < rowCells.length) {
      if (i + 1 < rowCells.length && rowCells[i].value === rowCells[i + 1].value) {
        result.push({
          survivingFrom: { r: rowCells[i].origR, c: rowCells[i].origC },
          mergedFrom: { r: rowCells[i + 1].origR, c: rowCells[i + 1].origC },
        });
        i += 2;
      } else {
        result.push({
          survivingFrom: { r: rowCells[i].origR, c: rowCells[i].origC },
          mergedFrom: null,
        });
        i++;
      }
    }

    for (let c = 0; c < result.length; c++) {
      const { origR, origC } = coords[r][c];
      mapping[origR][origC] = result[c];
    }
  }

  return mapping;
}

function buildCoordGrid(N) {
  return Array.from({ length: N }, (_, r) =>
    Array.from({ length: N }, (_, c) => ({ origR: r, origC: c }))
  );
}

function rotateCoordGrid(grid, n) {
  let g = grid;
  for (let i = 0; i < n; i++) g = rotateCoordGridCW(g);
  return g;
}

function rotateCoordGridCW(grid) {
  const N = grid.length;
  const result = Array.from({ length: N }, () => Array(N).fill(null));
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      result[c][N - 1 - r] = grid[r][c];
    }
  }
  return result;
}

// ─── Input Handling ───────────────────────────────────────────────────────────
const KEY_MAP = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
};

window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  const dir = KEY_MAP[e.key];
  if (dir && gameActive) {
    e.preventDefault();
    processMove(dir);
    return;
  }

  if ((e.key === 'z' || e.key === 'Z' || e.key === 'u' || e.key === 'U') && gameActive) {
    e.preventDefault();
    undoLastMove();
    return;
  }

  if ((e.key === 'r' || e.key === 'R') && document.getElementById('screen-game').classList.contains('active')) {
    e.preventDefault();
    startNewGame();
  }
});

// Touch + Mouse Swipe scoped to the board wrapper
const gridWrapper = document.getElementById('grid-wrapper');
const SWIPE_THRESHOLD = 32;
let pointerStart = null;

if (gridWrapper) {
  gridWrapper.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    pointerStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });

  gridWrapper.addEventListener('touchend', e => {
    if (!pointerStart || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - pointerStart.x;
    const dy = e.changedTouches[0].clientY - pointerStart.y;
    pointerStart = null;
    handleSwipeDelta(dx, dy);
  }, { passive: true });

  gridWrapper.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    pointerStart = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener('mouseup', e => {
    if (!pointerStart) return;
    const dx = e.clientX - pointerStart.x;
    const dy = e.clientY - pointerStart.y;
    pointerStart = null;
    handleSwipeDelta(dx, dy);
  });
}

function handleSwipeDelta(dx, dy) {
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (Math.max(adx, ady) < SWIPE_THRESHOLD) return;
  processMove(adx > ady ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
}

// ─── Button Wiring ────────────────────────────────────────────────────────────
document.getElementById('btn-play').addEventListener('click', startNewGame);
document.getElementById('btn-resume').addEventListener('click', resumeSavedGame);
document.getElementById('btn-new-game').addEventListener('click', startNewGame);
document.getElementById('btn-undo').addEventListener('click', undoLastMove);

document.getElementById('btn-sound').addEventListener('click', async () => {
  const next = !soundFX.enabled;
  soundFX.setEnabled(next);
  updateSoundButton(next);
  if (next) soundFX.playSlide();
  await secureStorage.setSecureItem(PREFS_KEY, { soundEnabled: next }, validatePreferences);
});

function goHome() {
  clearPendingTimers();
  sessionToken++;
  isAnimating = false;
  queuedDirection = null;
  gameActive = false;
  hideOverlay();
  refreshHomeUI();
  showScreen('screen-home');
}

document.getElementById('btn-home').addEventListener('click', goHome);
document.getElementById('btn-overlay-home').addEventListener('click', goHome);

document.getElementById('btn-try-again').addEventListener('click', () => {
  hideOverlay();
  startNewGame();
});

document.getElementById('btn-continue').addEventListener('click', () => {
  hideOverlay();
  wonAlready = true;
  gameActive = true;
  isAnimating = false;
  persistActiveGame();
});

initGridObserver(() => {
  if (tiles.length > 0) {
    repositionAllTiles(tiles);
  }
});

// ─── Service Worker Registration (Static CDN / Offline-First Scale) ───────────
function registerServiceWorker() {
  const isCapacitorNative = Boolean(window.Capacitor?.isNativePlatform?.());
  if (isCapacitorNative || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration is progressive enhancement
    });
  });
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────
async function initApp() {
  registerServiceWorker();

  // Migrate legacy unencrypted best score if present, then remove plaintext key
  let legacyBest = 0;
  try {
    const rawLegacy = localStorage.getItem('puzzle2048_best');
    if (rawLegacy) {
      const parsed = parseInt(rawLegacy, 10);
      if (validateBestScore(parsed)) legacyBest = parsed;
      localStorage.removeItem('puzzle2048_best');
    }
  } catch {
    // Ignore storage read errors
  }

  const [loadedBest, loadedTile, loadedState, loadedPrefs] = await Promise.all([
    secureStorage.getSecureItem(BEST_KEY, validateBestScore, 0),
    secureStorage.getSecureItem(BEST_TILE_KEY, validateBestScore, 0),
    secureStorage.getSecureItem(STATE_KEY, validateGameState, null),
    secureStorage.getSecureItem(PREFS_KEY, validatePreferences, { soundEnabled: true }),
  ]);

  bestScore = Math.max(loadedBest, legacyBest);
  if (legacyBest > loadedBest) {
    await secureStorage.setSecureItem(BEST_KEY, bestScore, validateBestScore);
  }
  bestTile = loadedTile;
  savedGameCache = loadedState;

  soundFX.setEnabled(loadedPrefs.soundEnabled);
  updateSoundButton(loadedPrefs.soundEnabled);
  updateScoreDisplay(0, bestScore, 0, 2);
  refreshHomeUI();
  showScreen('screen-home');
}

initApp();
