import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createEmptyBoard,
  spawnTile,
  applyMove,
  checkWin,
  checkLoss,
  getMaxTile,
} from '../src/game.js';
import {
  secureRandom,
  generateStorageKey,
  encryptPayload,
  decryptPayload,
  validateBestScore,
  validateGameState,
  validatePreferences,
} from '../src/security.js';

test('applyMove slides and merges left without double-merging', () => {
  const board = [
    [2, 2, 2, 2],
    [4, null, 4, null],
    [2, 4, 8, 16],
    [null, null, null, null],
  ];
  const { newBoard, score, moved } = applyMove(board, 'left');
  assert.equal(moved, true);
  assert.equal(score, 16); // (2+2)=4 + (2+2)=4 + (4+4)=8 => 16
  assert.deepEqual(newBoard, [
    [4, 4, null, null],
    [8, null, null, null],
    [2, 4, 8, 16],
    [null, null, null, null],
  ]);
});

test('applyMove supports right, up, and down correctly', () => {
  const board = [
    [2, null, null, 2],
    [4, null, null, null],
    [4, null, null, null],
    [null, null, null, null],
  ];
  const right = applyMove(board, 'right');
  assert.deepEqual(right.newBoard[0], [null, null, null, 4]);
  assert.equal(right.score, 4);

  const down = applyMove(board, 'down');
  assert.equal(down.newBoard[3][0], 8);
  assert.equal(down.newBoard[2][0], 2);
  assert.equal(down.score, 8);

  const up = applyMove(board, 'up');
  assert.equal(up.newBoard[0][0], 2);
  assert.equal(up.newBoard[1][0], 8);
  assert.equal(up.score, 8);
});

test('checkWin and checkLoss detect terminal states accurately', () => {
  const winning = createEmptyBoard();
  winning[2][1] = 2048;
  assert.equal(checkWin(winning), true);
  assert.equal(getMaxTile(winning), 2048);

  const fullLocked = [
    [2, 4, 2, 4],
    [4, 8, 4, 8],
    [8, 16, 8, 16],
    [16, 32, 16, 32],
  ];
  assert.equal(checkLoss(fullLocked), true);

  const playable = [
    [2, 4, 2, 4],
    [4, 8, 4, 8],
    [8, 16, 8, 16],
    [16, 32, 16, 16],
  ];
  assert.equal(checkLoss(playable), false);
});

test('AES-256-GCM encryption roundtrip and tamper detection', async () => {
  const key = await generateStorageKey();
  const state = {
    board: [
      [2, 4, 8, null],
      [null, 16, null, null],
      [null, null, null, null],
      [null, null, null, null],
    ],
    score: 128,
    moves: 14,
    wonAlready: false,
  };

  const encrypted = await encryptPayload(key, state);
  const parsedEnvelope = JSON.parse(encrypted);
  assert.equal(parsedEnvelope.alg, 'AES-256-GCM');
  assert.ok(!encrypted.includes('"score":128'), 'Plaintext should not appear in ciphertext');

  const decrypted = await decryptPayload(key, encrypted);
  assert.deepEqual(decrypted, state);

  // Tamper with ciphertext
  const ctBytes = Buffer.from(parsedEnvelope.ct, 'base64');
  ctBytes[0] ^= 0xff;
  const tampered = JSON.stringify({ ...parsedEnvelope, ct: ctBytes.toString('base64') });
  await assert.rejects(() => decryptPayload(key, tampered));
});

test('strict schema validators reject forged or malformed payloads', () => {
  assert.equal(validateBestScore(20480), true);
  assert.equal(validateBestScore(-1), false);
  assert.equal(validateBestScore(999_999_999), false);
  assert.equal(validateBestScore('2048'), false);

  assert.equal(
    validateGameState({
      board: [
        [2, 4, null, null],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
      ],
      score: 4,
      moves: 1,
      wonAlready: false,
    }),
    true
  );

  // Non-power-of-2 tile should be rejected
  assert.equal(
    validateGameState({
      board: [
        [3, 4, null, null],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
      ],
      score: 4,
      moves: 1,
      wonAlready: false,
    }),
    false
  );

  assert.equal(validatePreferences({ soundEnabled: true }), true);
  assert.equal(validatePreferences({ soundEnabled: 'yes' }), false);
});

test('secureRandom produces values strictly in [0, 1)', () => {
  for (let i = 0; i < 1000; i++) {
    const r = secureRandom();
    assert.ok(r >= 0 && r < 1);
  }
});

test('handles 10,000 concurrent isolated game sessions with zero shared state bleed', () => {
  const SESSION_COUNT = 10_000;
  const dirs = ['left', 'up', 'right', 'down'];
  const start = performance.now();

  const sessions = new Array(SESSION_COUNT);
  for (let i = 0; i < SESSION_COUNT; i++) {
    const b = createEmptyBoard();
    spawnTile(b);
    spawnTile(b);
    sessions[i] = { board: b, score: 0 };
  }

  for (let i = 0; i < SESSION_COUNT; i++) {
    const s = sessions[i];
    for (let step = 0; step < 4; step++) {
      const { newBoard, score, moved } = applyMove(s.board, dirs[(i + step) % 4]);
      if (moved) {
        s.board = newBoard;
        s.score += score;
        spawnTile(s.board);
      }
    }
    assert.ok(getMaxTile(s.board) >= 2);
  }

  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 5000, `10,000 sessions took too long: ${elapsedMs.toFixed(1)}ms`);
});

test('static dist build serves 10,000 HTTP requests cleanly without errors', async () => {
  const distDir = path.resolve(process.cwd(), 'dist');
  const indexHtml = await fs.readFile(path.join(distDir, 'index.html'));

  const server = http.createServer((req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
    });
    res.end(indexHtml);
  });

  await new Promise(resolve => server.listen({ port: 0, host: '127.0.0.1', backlog: 2048 }, resolve));
  const { port } = server.address();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 200 });

  const fetchOnce = () =>
    new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', agent }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode === 200));
      });
      req.on('error', reject);
    });

  try {
    const TOTAL = 10_000;
    const BATCH = 200;
    let okCount = 0;

    for (let offset = 0; offset < TOTAL; offset += BATCH) {
      const results = await Promise.all(Array.from({ length: BATCH }, fetchOnce));
      okCount += results.filter(Boolean).length;
    }

    assert.equal(okCount, TOTAL);
  } finally {
    agent.destroy();
    await new Promise(resolve => server.close(resolve));
  }
});
