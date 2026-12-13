/**
 * game.js — Pure 2048 game logic (no DOM dependencies)
 * 
 * The board is a 4×4 array of arrays: board[row][col] = null | number
 * All move functions return { newBoard, score, moved, mergedPositions }
 */
import { secureRandom } from './security.js';

export const GRID_SIZE = 4;
export const WIN_VALUE = 2048;

/** Create an empty 4×4 board */
export function createEmptyBoard() {
  return Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(null));
}

/** Deep clone a board */
export function cloneBoard(board) {
  return board.map(row => [...row]);
}

/** Return all empty cell positions as [{r, c}] */
export function getEmptyCells(board) {
  const cells = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (board[r][c] === null) cells.push({ r, c });
    }
  }
  return cells;
}

/** Spawn a new tile (90% = 2, 10% = 4) in a random empty cell. Returns new position or null. */
export function spawnTile(board) {
  const empties = getEmptyCells(board);
  if (empties.length === 0) return null;
  const { r, c } = empties[Math.floor(secureRandom() * empties.length)];
  board[r][c] = secureRandom() < 0.9 ? 2 : 4;
  return { r, c, value: board[r][c] };
}

/**
 * Slide and merge a single row leftward.
 * Returns { row: number[], score: number, merged: boolean[] }
 * merged[i] = true if cell i was created by a merge this move
 */
function slideRowLeft(row) {
  const vals = row.filter(v => v !== null);
  let score = 0;
  const merged = Array(GRID_SIZE).fill(false);
  const result = [];
  let i = 0;

  while (i < vals.length) {
    if (i + 1 < vals.length && vals[i] === vals[i + 1]) {
      const mergedVal = vals[i] * 2;
      result.push(mergedVal);
      score += mergedVal;
      merged[result.length - 1] = true;
      i += 2;
    } else {
      result.push(vals[i]);
      i++;
    }
  }

  // Pad with nulls
  while (result.length < GRID_SIZE) result.push(null);
  return { row: result, score, merged };
}

/** Check if two boards are equal */
function boardsEqual(a, b) {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (a[r][c] !== b[r][c]) return false;
    }
  }
  return true;
}

/**
 * Apply a move in the given direction.
 * direction: 'left' | 'right' | 'up' | 'down'
 * Returns: { newBoard, score, moved, mergedPositions: [{r,c}] }
 */
export function applyMove(board, direction) {
  const old = cloneBoard(board);
  let newBoard = cloneBoard(board);
  let totalScore = 0;
  const mergedPositions = [];

  // Rotate board so we always process "left"
  if (direction === 'right') newBoard = rotateBoard(newBoard, 2);
  if (direction === 'up')    newBoard = rotateBoard(newBoard, 3);  // 270° CW → up becomes left
  if (direction === 'down')  newBoard = rotateBoard(newBoard, 1);  // 90° CW

  // Slide each row left
  for (let r = 0; r < GRID_SIZE; r++) {
    const { row, score, merged } = slideRowLeft(newBoard[r]);
    newBoard[r] = row;
    totalScore += score;
    for (let c = 0; c < GRID_SIZE; c++) {
      if (merged[c]) mergedPositions.push({ r, c });
    }
  }

  // Rotate back
  if (direction === 'right') newBoard = rotateBoard(newBoard, 2);
  if (direction === 'up')    newBoard = rotateBoard(newBoard, 1);
  if (direction === 'down')  newBoard = rotateBoard(newBoard, 3);

  const moved = !boardsEqual(old, newBoard);

  return { newBoard, score: totalScore, moved, mergedPositions };
}

/**
 * Rotate board 90° clockwise, n times.
 * 1 = 90°CW, 2 = 180°, 3 = 270°CW (=90°CCW)
 */
function rotateBoard(board, n) {
  let b = board;
  for (let i = 0; i < n; i++) {
    b = rotateCW(b);
  }
  return b;
}

function rotateCW(board) {
  const N = GRID_SIZE;
  const result = Array.from({ length: N }, () => Array(N).fill(null));
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      result[c][N - 1 - r] = board[r][c];
    }
  }
  return result;
}

/** Check if any tile has reached WIN_VALUE */
export function checkWin(board) {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (board[r][c] === WIN_VALUE) return true;
    }
  }
  return false;
}

/** Check if any tile exceeds WIN_VALUE (for "continuing" after win) */
export function hasTileAbove(board, value) {
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (board[r][c] > value) return true;
    }
  }
  return false;
}

/** Check if the game is over (no empty cells and no valid merges) */
export function checkLoss(board) {
  if (getEmptyCells(board).length > 0) return false;
  const dirs = ['left', 'right', 'up', 'down'];
  for (const dir of dirs) {
    const { moved } = applyMove(board, dir);
    if (moved) return false;
  }
  return true;
}

/** Return the highest tile value currently on the board */
export function getMaxTile(board) {
  let max = 0;
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      if (board[r][c] !== null && board[r][c] > max) {
        max = board[r][c];
      }
    }
  }
  return max;
}
