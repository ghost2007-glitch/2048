/**
 * ui.js — GPU-composited DOM rendering and screen navigation for 2048.
 */
import { GRID_SIZE } from './game.js';

export const el = {
  screenHome:      () => document.getElementById('screen-home'),
  screenGame:      () => document.getElementById('screen-game'),
  overlay:         () => document.getElementById('overlay'),
  overlayNewBest:  () => document.getElementById('overlay-new-best'),
  overlayIcon:     () => document.getElementById('overlay-icon'),
  overlayTitle:    () => document.getElementById('overlay-title'),
  overlayMsg:      () => document.getElementById('overlay-msg'),
  overlayScore:    () => document.getElementById('overlay-score-value'),
  overlayTile:     () => document.getElementById('overlay-tile-value'),
  overlayMoves:    () => document.getElementById('overlay-moves-value'),
  btnContinue:     () => document.getElementById('btn-continue'),
  btnResume:       () => document.getElementById('btn-resume'),
  resumeScoreHint: () => document.getElementById('resume-score-hint'),
  btnPlayLabel:    () => document.getElementById('btn-play-label'),
  currentScore:    () => document.getElementById('current-score'),
  bestScore:       () => document.getElementById('best-score'),
  moveCount:       () => document.getElementById('move-count'),
  homeBestScore:   () => document.getElementById('home-best-score'),
  homeBestTile:    () => document.getElementById('home-best-tile'),
  gridTiles:       () => document.getElementById('grid-tiles'),
  scoreAddPopup:   () => document.getElementById('score-add-popup'),
  btnUndo:         () => document.getElementById('btn-undo'),
  undoCount:       () => document.getElementById('undo-count'),
  btnSound:        () => document.getElementById('btn-sound'),
  iconSoundOn:     () => document.getElementById('icon-sound-on'),
  iconSoundOff:    () => document.getElementById('icon-sound-off'),
  statusPill:      () => document.getElementById('game-status-pill'),
};

let _currentScreen = null;
let _cachedMetrics = null;
let _tileElements = new Map(); // id -> DOMElement (O(1) lookup, avoids querySelector)

export function invalidateGridMetrics() {
  _cachedMetrics = null;
}

export function initGridObserver(onResize) {
  const gridEl = el.gridTiles();
  if (!gridEl || typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => {
    invalidateGridMetrics();
    if (onResize) onResize();
  });
  ro.observe(gridEl);
}

function getGridMetrics() {
  if (_cachedMetrics && _cachedMetrics.tileSize > 0) {
    return _cachedMetrics;
  }

  const gridEl = el.gridTiles();
  const bgEl = document.querySelector('.grid-background');
  if (!gridEl) return { tileSize: 0, gap: 0, padding: 0 };

  const refEl = bgEl || gridEl;
  const style = window.getComputedStyle(refEl);
  const gridW = gridEl.clientWidth;
  const padding = parseFloat(style.paddingLeft) || 12;
  const gap = parseFloat(style.columnGap) || parseFloat(style.gap) || 10;
  const inner = gridW - padding * 2;
  const tileSize = Math.max(0, (inner - gap * (GRID_SIZE - 1)) / GRID_SIZE);

  _cachedMetrics = { tileSize, gap, padding };
  return _cachedMetrics;
}

export function cellToPixel(row, col) {
  const { tileSize, gap, padding } = getGridMetrics();
  return {
    x: padding + col * (tileSize + gap),
    y: padding + row * (tileSize + gap),
  };
}

export function showScreen(id) {
  const allScreens = document.querySelectorAll('.screen');
  const target = document.getElementById(id);
  if (!target || _currentScreen === id) return;

  allScreens.forEach(s => {
    if (s.id === id) {
      s.classList.remove('slide-out');
      s.classList.add('active');
    } else {
      s.classList.add('slide-out');
      s.classList.remove('active');
    }
  });
  _currentScreen = id;
  invalidateGridMetrics();
}

export function showOverlay({ type, score, maxTile, moves, isNewBest }) {
  const overlay = el.overlay();
  const icon = el.overlayIcon();
  const title = el.overlayTitle();
  const msg = el.overlayMsg();
  const cont = el.btnContinue();
  const newBestBadge = el.overlayNewBest();

  if (type === 'win') {
    icon.textContent = '🏆';
    title.textContent = '2048 Reached!';
    msg.textContent = 'Strong finish! Keep playing to push your score even higher.';
    cont.classList.remove('hidden');
  } else {
    icon.textContent = '🧩';
    title.textContent = 'No More Moves';
    msg.textContent = 'Board full! Start a fresh round or review your run stats.';
    cont.classList.add('hidden');
  }

  newBestBadge.classList.toggle('hidden', !isNewBest);
  el.overlayScore().textContent = score.toLocaleString();
  el.overlayTile().textContent = maxTile.toLocaleString();
  el.overlayMoves().textContent = moves.toLocaleString();

  overlay.classList.remove('hidden');
  void overlay.offsetHeight;
  overlay.classList.add('visible');
}

export function hideOverlay() {
  const overlay = el.overlay();
  overlay.classList.remove('visible');
  setTimeout(() => {
    if (!overlay.classList.contains('visible')) {
      overlay.classList.add('hidden');
    }
  }, 260);
}

export function updateScoreDisplay(current, best, moves = 0, maxTile = 2) {
  const curEl = el.currentScore();
  const bestEl = el.bestScore();
  const movesEl = el.moveCount();
  const homeEl = el.homeBestScore();
  const pillEl = el.statusPill();

  const prevScore = curEl.textContent;
  const nextScore = current.toLocaleString();

  curEl.textContent = nextScore;
  bestEl.textContent = best.toLocaleString();
  if (movesEl) movesEl.textContent = moves.toLocaleString();
  if (homeEl) homeEl.textContent = best.toLocaleString();
  if (pillEl) pillEl.textContent = `Max tile: ${maxTile.toLocaleString()}`;

  if (prevScore !== nextScore && current > 0) {
    curEl.classList.remove('bump');
    void curEl.offsetWidth;
    curEl.classList.add('bump');
  }
}

export function updateHomeStats({ bestScore, bestTile, savedGame }) {
  const homeBest = el.homeBestScore();
  const homeTile = el.homeBestTile();
  const btnResume = el.btnResume();
  const resumeHint = el.resumeScoreHint();
  const playLabel = el.btnPlayLabel();

  if (homeBest) homeBest.textContent = bestScore.toLocaleString();
  if (homeTile) homeTile.textContent = bestTile > 0 ? bestTile.toLocaleString() : '—';

  if (btnResume && resumeHint && playLabel) {
    if (savedGame) {
      btnResume.classList.remove('hidden');
      resumeHint.textContent = `Score ${savedGame.score.toLocaleString()}`;
      playLabel.textContent = 'New Game';
    } else {
      btnResume.classList.add('hidden');
      playLabel.textContent = 'Play Now';
    }
  }
}

export function updateUndoButton(remaining) {
  const btn = el.btnUndo();
  const badge = el.undoCount();
  if (!btn || !badge) return;
  btn.disabled = remaining <= 0;
  badge.textContent = String(remaining);
}

export function updateSoundButton(enabled) {
  const btn = el.btnSound();
  const onIcon = el.iconSoundOn();
  const offIcon = el.iconSoundOff();
  if (!btn || !onIcon || !offIcon) return;
  btn.setAttribute('aria-pressed', String(enabled));
  onIcon.classList.toggle('hidden', !enabled);
  offIcon.classList.toggle('hidden', enabled);
}

export function popScoreAdd(value) {
  const container = el.scoreAddPopup();
  if (!container) return;
  // Cap concurrent popups to avoid DOM bloat during rapid play
  while (container.childElementCount >= 3) {
    container.firstElementChild.remove();
  }
  const item = document.createElement('div');
  item.className = 'score-popup-item';
  item.textContent = `+${value.toLocaleString()}`;
  container.appendChild(item);
  setTimeout(() => item.remove(), 780);
}

export function renderBoard(tiles) {
  const container = el.gridTiles();
  if (!container) return;
  container.replaceChildren();
  _tileElements.clear();

  const frag = document.createDocumentFragment();
  for (const tile of tiles) {
    const node = createTileEl(tile);
    _tileElements.set(tile.id, node);
    frag.appendChild(node);
  }
  container.appendChild(frag);
}

export function createTileEl({ id, value, r, c, isNew = false, isMerged = false }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'tile';
  wrapper.dataset.value = value > 2048 ? 'super' : String(value);
  wrapper.dataset.id = String(id);

  const inner = document.createElement('div');
  inner.className = 'tile-inner';
  inner.textContent = value.toLocaleString();
  wrapper.appendChild(inner);

  const { tileSize } = getGridMetrics();
  wrapper.style.width = `${tileSize}px`;
  wrapper.style.height = `${tileSize}px`;

  const pos = cellToPixel(r, c);
  wrapper.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;

  if (isNew) wrapper.classList.add('tile-new');
  if (isMerged) wrapper.classList.add('tile-merge');

  return wrapper;
}

export function moveTileEl(tileId, r, c) {
  const tileEl = _tileElements.get(tileId);
  if (!tileEl) return;
  const pos = cellToPixel(r, c);
  tileEl.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
}

export function removeTileEl(tileId) {
  const tileEl = _tileElements.get(tileId);
  if (tileEl) {
    tileEl.remove();
    _tileElements.delete(tileId);
  }
}

export function upgradeTileEl(tileId, newValue) {
  const tileEl = _tileElements.get(tileId);
  if (!tileEl) return;
  tileEl.dataset.value = newValue > 2048 ? 'super' : String(newValue);
  const inner = tileEl.firstElementChild;
  if (inner) inner.textContent = newValue.toLocaleString();

  tileEl.classList.remove('tile-new', 'tile-merge');
  void tileEl.offsetWidth;
  tileEl.classList.add('tile-merge');
}

export function addTileEl(tile) {
  const container = el.gridTiles();
  if (!container) return;
  const node = createTileEl({ ...tile, isNew: true });
  _tileElements.set(tile.id, node);
  container.appendChild(node);
}

export function repositionAllTiles(tiles) {
  invalidateGridMetrics();
  const { tileSize } = getGridMetrics();
  for (const { id, r, c } of tiles) {
    const tileEl = _tileElements.get(id);
    if (!tileEl) continue;
    const pos = cellToPixel(r, c);
    tileEl.style.width = `${tileSize}px`;
    tileEl.style.height = `${tileSize}px`;
    tileEl.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
  }
}
