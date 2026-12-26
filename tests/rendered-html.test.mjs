import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);
const releaseUrl = new URL("../release/sichuan-ghost-mahjong/index.html", import.meta.url);

test("builds a self-contained playable release", async () => {
  const html = await readFile(releaseUrl, "utf8");

  assert.match(html, /<title>四川省-蔡小白<\/title>/);
  assert.match(html, /四川省-蔡小白/);
  assert.doesNotMatch(html, /SICHUAN MAHJONG/);
  assert.doesNotMatch(html, /離線版/);
  assert.match(html, /offline-download/);
  assert.match(html, /sichuan-ghost-mahjong-offline\.zip/);
  assert.match(html, /cockatoo-sou1\.png/);
  assert.match(html, /mahjong-tile-base-v2\.png/);
  assert.match(html, /ghost-mask\.png/);
  assert.match(html, /\.suo-1 \.tile-art/);

  await access(new URL("../release/sichuan-ghost-mahjong/.nojekyll", import.meta.url));
});

test("keeps the ghost trigger and roulette timing rules", async () => {
  const source = await readFile(pageUrl, "utf8");
  const activateA = source.slice(
    source.indexOf("const activateA"),
    source.indexOf("const activateS"),
  );

  assert.match(source, /window\.setTimeout\(resolve, 3000\)/);
  assert.match(activateA, /kind === "ghost-mask"/);
  assert.equal((activateA.match(/triggerGhostEffect\(next\)/g) ?? []).length, 1);
});

test("moves directional ghost effects without reshuffling the tiles", async () => {
  const source = await readFile(pageUrl, "utf8");
  const movement = source.slice(
    source.indexOf("function moveTilesToward"),
    source.indexOf("function splitRemaining"),
  );
  const ghostEffects = source.slice(
    source.indexOf("function applyGhostEffect"),
    source.indexOf("function shuffleOccupied"),
  );

  assert.doesNotMatch(movement, /shuffled\(/);
  assert.match(movement, /pattern === "up" \|\| pattern === "down"/);
  assert.match(movement, /pattern === "left" \|\| pattern === "right"/);
  assert.match(movement, /distanceFromCenter/);
  assert.match(ghostEffects, /moveTilesToward\(board, pattern, boardRows, boardCols\)/);
  assert.match(ghostEffects, /effect === "smile"[\s\S]*arrangeVeryEasy\(buildBoard\(level, difficultyId\), boardRows, boardCols\)/);
  assert.match(ghostEffects, /effect === "angry"[\s\S]*buildBoard/);
  assert.match(ghostEffects, /effect === "horizontal"[\s\S]*splitRemaining/);
  assert.match(ghostEffects, /effect === "vertical"[\s\S]*splitRemaining/);
});

test("fills split sides densely and guarantees easy pairs beside the center gap", async () => {
  const source = await readFile(pageUrl, "utf8");
  const splitSource = source.slice(
    source.indexOf("function centeredAxisValues"),
    source.indexOf("function applyGhostEffect"),
  );
  const executable = ts.transpileModule(
    `const BOARD_MARGIN = 1; type Tile = { uid: string; kind: string };\n` +
    `function shuffled<T>(items: T[]): T[] { return [...items]; }\n` +
    `function groupPairIndexes(board: (Tile | null)[]): number[][] {\n` +
    `  const groups = new Map<string, number[]>();\n` +
    `  board.forEach((tile, index) => { if (tile) groups.set(tile.kind, [...(groups.get(tile.kind) ?? []), index]); });\n` +
    `  return [...groups.values()].flatMap((indexes) => indexes.length >= 2 ? [[indexes[0], indexes[1]]] : []);\n` +
    `}\n${splitSource}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const helpers = Function(`${executable}\nreturn { splitRemaining, splitSlotPairs };`)();
  const rows = 9, cols = 11;
  const board = Array(rows * cols).fill(null);
  for (let pair = 0; pair < 12; pair += 1) {
    board[pair * 2] = { uid: `${pair}-a`, kind: `kind-${pair}` };
    board[pair * 2 + 1] = { uid: `${pair}-b`, kind: `kind-${pair}` };
  }

  for (const split of ["horizontal", "vertical"]) {
    const next = helpers.splitRemaining(board, split, rows, cols);
    const expectedSlots = helpers.splitSlotPairs(split, rows, cols).slice(0, 12).flat().sort((a, b) => a - b);
    const occupiedSlots = next.flatMap((tile, index) => tile ? [index] : []).sort((a, b) => a - b);
    assert.deepEqual(occupiedSlots, expectedSlots);
    if (split === "horizontal") {
      const centerRow = Math.floor(rows / 2);
      const easyPairs = Array.from({ length: cols - 2 }, (_, offset) => offset + 1)
        .filter((col) => next[(centerRow - 1) * cols + col] && next[(centerRow - 1) * cols + col]?.kind === next[(centerRow + 1) * cols + col]?.kind).length;
      assert.ok(easyPairs >= 3);
      assert.ok(Array.from({ length: cols }, (_, col) => next[centerRow * cols + col]).every((tile) => tile === null));
    } else {
      const centerCol = Math.floor(cols / 2);
      const easyPairs = Array.from({ length: rows - 2 }, (_, offset) => offset + 1)
        .filter((row) => next[row * cols + centerCol - 1] && next[row * cols + centerCol - 1]?.kind === next[row * cols + centerCol + 1]?.kind).length;
      assert.ok(easyPairs >= 3);
      assert.ok(Array.from({ length: rows }, (_, row) => next[row * cols + centerCol]).every((tile) => tile === null));
    }
  }
});

test("does not draw the same ghost effect twice within a level", async () => {
  const source = await readFile(pageUrl, "utf8");
  const drawSource = source.slice(source.indexOf("const GHOST_EFFECTS"), source.indexOf("function seededRandom"));
  const executable = ts.transpileModule(
    `type GhostEffectId = "smile" | "angry" | "up" | "down" | "left" | "right" | "in" | "out" | "horizontal" | "vertical";\n${drawSource}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const draw = Function(`${executable}\nreturn { drawGhostEffectIndex, GHOST_EFFECTS };`)();
  const used = new Set(["smile"]);
  assert.notEqual(draw.drawGhostEffectIndex(used, () => 0), 0);
  const allButLast = new Set(draw.GHOST_EFFECTS.slice(0, -1).map((effect) => effect.id));
  assert.equal(draw.drawGhostEffectIndex(allButLast, () => 0), draw.GHOST_EFFECTS.length - 1);
  assert.match(source, /usedGhostEffectsRef\.current\.add\(GHOST_EFFECTS\[selectedEffectIndex\]\.id\)/);
  assert.ok((source.match(/usedGhostEffectsRef\.current = new Set\(\)/g) ?? []).length >= 3);
});

test("offers persisted developer controls and manual ghost selection", async () => {
  const source = await readFile(pageUrl, "utf8");

  assert.match(source, /const DEVELOPER_MODE_KEY = "sichuan-ghost-developer-mode-v1"/);
  assert.match(source, /setDeveloperMode\(storedDeveloperMode\)/);
  assert.match(source, /aria-label="開發者模式設定"/);
  assert.match(source, /developerMode && <button className="developer-cheat"/);
  assert.match(source, /<kbd>Ins<\/kbd>/);
  assert.match(source, /stage: "choosing"/);
  assert.match(source, /const chooseDeveloperGhostEffect/);
  assert.match(source, /onClick=\{\(\) => chooseDeveloperGhostEffect\(index\)\}/);
});

test("pauses the countdown behind a dancing cockatoo cover", async () => {
  const [source, css] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(cssUrl, "utf8"),
  ]);

  assert.match(source, /type Phase = "playing" \| "paused"/);
  assert.match(source, /phase !== "playing" \|\| showDataTools \|\| confirmation\) return;\s*const timer = window\.setInterval/);
  assert.match(source, /const pauseGame/);
  assert.match(source, /const resumeGame/);
  assert.match(source, /phase === "paused" &&/);
  assert.match(source, /className="pause-dance" role="img" aria-label="蔡小白鸚鵡正在跳舞"/);
  assert.match(css, /\.pause-dance>span[\s\S]*cockatoo-sou1\.png/);
  assert.match(css, /@keyframes parrot-dance/);
});

test("keeps the occupied slots and guarantees a move even when random shuffles fail", async () => {
  const source = await readFile(pageUrl, "utf8");
  const executable = ts.transpileModule(
    source.slice(source.indexOf("function isDiagonalMatch"), source.indexOf("function arrangeEasy")) +
    source.slice(source.indexOf("function shuffleOccupied"), source.indexOf("function normalizeSave")),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const { hasMove, shuffleWithMove } = Function(
    `function shuffled(items) { return [...items]; }\n${executable}\nreturn { hasMove, shuffleWithMove };`,
  )();
  const blocked = ["a", "b", "d", "c", null, "a", "b", "d", "c"]
    .map((kind, index) => kind === null ? null : { kind, uid: index });
  assert.equal(hasMove(blocked, 3, 3), false);
  const next = shuffleWithMove(blocked, 3, 3);
  assert.equal(hasMove(next, 3, 3), true);
  assert.deepEqual(next.map(Boolean), blocked.map(Boolean));
  assert.deepEqual(next.filter(Boolean).map((tile) => tile.uid).sort(), [0, 1, 2, 3, 5, 6, 7, 8]);
});

test("moves inward and outward effects to radial slots without changing the tiles", async () => {
  const source = await readFile(pageUrl, "utf8");
  const slotSource = source.slice(
    source.indexOf("function innerBoardSlots"),
    source.indexOf("function initialBoardSlots"),
  );
  const movementSource = source.slice(
    source.indexOf("function distanceFromCenter"),
    source.indexOf("function splitRemaining"),
  );
  const executable = ts.transpileModule(
    `const BOARD_MARGIN = 1; type Tile = { uid: string }; ${slotSource}\n${movementSource}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const moveTilesToward = Function(`${executable}\nreturn moveTilesToward;`)();
  const rows = 9;
  const cols = 11;
  const board = Array(rows * cols).fill(null);
  const sources = [12, 16, 20, 35, 41, 56, 63, 74, 84, 86];
  sources.forEach((index, uid) => { board[index] = { uid: String(uid) }; });
  const distance = (index) => Math.abs(Math.floor(index / cols) - (rows - 1) / 2) + Math.abs(index % cols - (cols - 1) / 2);
  const innerSlots = Array.from({ length: rows * cols }, (_, index) => index).filter((index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    return row >= 1 && row < rows - 1 && col >= 1 && col < cols - 1;
  });
  const occupied = (next) => next.flatMap((tile, index) => tile ? [index] : []);
  const identities = (next) => next.filter(Boolean).map((tile) => tile.uid).sort();
  const expectedIn = [...innerSlots].sort((a, b) => distance(a) - distance(b) || a - b).slice(0, sources.length).sort((a, b) => a - b);
  const expectedOut = [...innerSlots].sort((a, b) => distance(b) - distance(a) || a - b).slice(0, sources.length).sort((a, b) => a - b);

  const inward = moveTilesToward(board, "in", rows, cols);
  const outward = moveTilesToward(board, "out", rows, cols);
  assert.deepEqual(occupied(inward), expectedIn);
  assert.deepEqual(occupied(outward), expectedOut);
  assert.deepEqual(identities(inward), identities(board));
  assert.deepEqual(identities(outward), identities(board));
});

test("rewards distant matches and occupied diagonal crossings", async () => {
  const source = await readFile(pageUrl, "utf8");
  const rewardSource = source.slice(
    source.indexOf("function isDiagonalMatch"),
    source.indexOf("function compressPath"),
  );
  const executable = ts.transpileModule(
    `type Tile = { uid: string }; type MatchReward = { seconds: number; distanceBonus: number; crossedTiles: number; crossedBonus: number; bonusPoints: number }; ${rewardSource}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const calculateMatchReward = Function(`${executable}\nreturn calculateMatchReward;`)();
  const board = Array(100).fill(null);
  [22, 33, 44, 55].forEach((index) => { board[index] = { uid: String(index) }; });

  assert.deepEqual(calculateMatchReward(board, 11, 88, 10), {
    seconds: 10,
    distanceBonus: 3,
    crossedTiles: 4,
    crossedBonus: 3,
    bonusPoints: 150,
  });
  assert.deepEqual(calculateMatchReward(board, 11, 17, 10), {
    seconds: 6,
    distanceBonus: 2,
    crossedTiles: 0,
    crossedBonus: 0,
    bonusPoints: 50,
  });
  assert.equal(calculateMatchReward(board, 11, 12, 10).seconds, 4);
});

test("uses lightweight original procedural audio with persisted independent controls", async () => {
  const [source, css] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(cssUrl, "utf8"),
  ]);

  assert.match(source, /const AUDIO_SETTINGS_KEY = "sichuan-ghost-audio-v1"/);
  assert.match(source, /new AudioContext\(\{ latencyHint: "interactive" \}\)/);
  assert.match(source, /const BGM_NOTES = \[/);
  assert.match(source, /window\.setInterval\(playBackgroundMusicStep, 620\)/);
  assert.match(source, /document\.addEventListener\("visibilitychange", syncVisibility\)/);
  assert.match(source, /playSoundEffect\(reward\.seconds > 4 \? "bonus" : "match"\)/);
  assert.match(source, /aria-pressed=\{musicEnabled\}/);
  assert.match(source, /aria-pressed=\{soundEnabled\}/);
  assert.match(source, /musicVolume: normalizeVolume/);
  assert.match(source, /soundVolume: normalizeVolume/);
  assert.match(source, /aria-label="音樂音量"/);
  assert.match(source, /aria-label="音效音量"/);
  assert.match(source, /背景音樂/);
  assert.match(source, /遊戲音效/);
  assert.match(source, /設定與資料/);
  assert.match(css, /\.audio-toggle-grid/);
  assert.match(css, /\.volume-controls/);
  assert.doesNotMatch(source, /\.(?:mp3|ogg|wav|m4a)/i);
});

test("keeps desktop status visible with table-only scrolling and an optional fit mode", async () => {
  const [source, css] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(cssUrl, "utf8"),
  ]);

  assert.match(source, /type DisplayMode = "standard" \| "fit"/);
  assert.match(source, /const DISPLAY_SETTINGS_KEY = "sichuan-ghost-display-v1"/);
  assert.match(source, /className=\{`game-shell display-\$\{displayMode\}`\}/);
  assert.match(source, /標準顯示/);
  assert.match(source, /一頁顯示/);
  assert.match(css, /@media \(min-width: 841px\)/);
  assert.match(css, /\.game-shell \{[^}]*overflow: clip/);
  assert.match(css, /\.mahjong-table \{ min-height: 0; overflow: auto/);
  assert.match(css, /\.display-fit \.mahjong-table[^}]*overflow: hidden/);
  assert.match(source, /"--board-fit-width": `\$\{boardAspect \* 100\}cqh`/);
  assert.match(css, /\.display-standard \.board[^}]*--board-standard-width/);
  assert.match(css, /\.display-fit \.board[^}]*--board-fit-width/);
  assert.match(css, /@media \(max-width: 620px\)/);
});

test("includes the cockatoo one-bamboo pair and excludes flower tiles", async () => {
  const [source, css, tileFiles] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(cssUrl, "utf8"),
    readdir(new URL("../public/tiles/", import.meta.url)),
  ]);

  assert.match(source, /guaranteedSouOne/);
  assert.match(source, /normalKinds\.flatMap\(\(base\) => \[base, base\]\)/);
  assert.match(source, /normalPairPool\.splice/);
  assert.match(source, /slice\(0, normalPairCount - 1\)/);
  assert.doesNotMatch(source, /normalKinds\[Math\.floor\(random\(\) \* normalKinds\.length\)\]/);
  assert.match(source, /effect === "angry"[\s\S]*buildBoard\(level, difficultyId\)/);
  assert.doesNotMatch(source, /buildBoard\(level, difficultyId, false\)/);
  assert.match(source, /tile\.kind === "suo-1"/);
  assert.doesNotMatch(source, /tile-fallback/);
  assert.doesNotMatch(css, /tile-fallback/);
  assert.match(css, /\.suo-1 \.tile-art/);
  assert.match(css, /background-color:\s*#0d5543/);
  assert.match(css, /mahjong-tile-base-v2\.png/);
  assert.equal(tileFiles.filter((name) => name.endsWith(".svg")).length, 34);
  assert.equal(tileFiles.some((name) => /^Flower-/i.test(name)), false);
  await access(new URL("../public/art/mahjong-tile-base-v2.png", import.meta.url));
});

test("uses the familiar seven-dot layout and clear segmented bamboo", async () => {
  const [sevenDots, twoBamboo, sevenBamboo, eightBamboo, nineBamboo, oneCharacter] = await Promise.all([
    readFile(new URL("../public/tiles/Pin7.svg", import.meta.url), "utf8"),
    readFile(new URL("../public/tiles/Sou2.svg", import.meta.url), "utf8"),
    readFile(new URL("../public/tiles/Sou7.svg", import.meta.url), "utf8"),
    readFile(new URL("../public/tiles/Sou8.svg", import.meta.url), "utf8"),
    readFile(new URL("../public/tiles/Sou9.svg", import.meta.url), "utf8"),
    readFile(new URL("../public/tiles/Man1.svg", import.meta.url), "utf8"),
  ]);

  assert.equal((sevenDots.match(/<circle r="15"/g) ?? []).length, 7);
  assert.match(sevenDots, /translate\(48 48\)/);
  assert.match(sevenDots, /translate\(80 79\)/);
  assert.match(sevenDots, /translate\(112 110\)/);
  assert.equal((sevenBamboo.match(/M-9-20Q0-24 9-20/g) ?? []).length, 7);
  assert.doesNotMatch(sevenBamboo, /<rect x="-7"/);
  assert.match(twoBamboo, /translate\(80 76\)/);
  assert.match(twoBamboo, /translate\(80 148\)/);
  assert.equal((eightBamboo.match(/M-9-20Q0-24 9-20/g) ?? []).length, 8);
  assert.match(eightBamboo, /rotate\(45\)/);
  assert.match(eightBamboo, /rotate\(-45\)/);
  assert.equal((eightBamboo.match(/fill="#15568a"/g) ?? []).length, 0);
  assert.equal((nineBamboo.match(/fill="#b52227"/g) ?? []).length, 9);
  assert.match(oneCharacter, /font-size="58"[\s\S]*font-size="58"/);
});

test("offers scored board-size difficulties and lightweight match effects", async () => {
  const [source, css] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(cssUrl, "utf8"),
  ]);

  assert.match(source, /id: "casual"[\s\S]*rows: 6, cols: 8[\s\S]*multiplier: 0\.8/);
  assert.match(source, /id: "beginner"[\s\S]*rows: 8, cols: 10[\s\S]*multiplier: 1/);
  assert.match(source, /id: "standard"[\s\S]*rows: 8, cols: 12[\s\S]*multiplier: 1\.35/);
  assert.match(source, /id: "expert"[\s\S]*rows: 10, cols: 14[\s\S]*multiplier: 1\.75/);
  assert.match(source, /difficulty: DifficultyId/);
  assert.match(source, /className="match-path-core"/);
  assert.match(source, /const path = findMatchPath\(board, selected, index, boardRows, boardCols\)/);
  assert.match(source, /const GAME_VERSION = "1\.7\.0"/);
  assert.match(source, /className="menu-version">版本 v\{GAME_VERSION\}/);
  assert.match(source, /className="menu-seal" role="img" aria-label="一索鸚鵡"/);
  assert.match(css, /\.tile\.selected::after/);
  assert.match(css, /@keyframes tile-match/);
  assert.match(css, /@keyframes path-draw/);
  assert.match(css, /prefers-reduced-motion/);
});

test("round-trips the retry flag on the original checkpoint and consumes it on load", async () => {
  const source = await readFile(pageUrl, "utf8");
  const code = ts.transpileModule(
    source.slice(source.indexOf("function normalizeSave"), source.indexOf("function normalizeRanking")) +
    source.slice(source.indexOf("function readSave"), source.indexOf("function readRankings")) +
    source.slice(source.indexOf("function writeSave"), source.indexOf("function writeGameRecord")),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const storage = new Map();
  const localStorage = { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  const { readSave, writeSave } = Function("window", "SAVE_KEY", "isDifficultyId",
    code + "\nreturn { readSave, writeSave };")({ localStorage }, "save", (id) => id === "casual");
  const checkpoint = {
    version: 2, playerName: "小白", difficulty: "casual", level: 3, clearedLevels: 2,
    time: 90, score: 500, savedAt: "2026-12-18T00:00:00Z",
  };
  writeSave(checkpoint);
  assert.deepEqual(readSave(), checkpoint);
  writeSave({ ...readSave(), retryPending: true });
  const retry = readSave();
  assert.equal(retry.retryPending, true);
  delete retry.retryPending;
  writeSave(retry);
  assert.deepEqual(readSave(), checkpoint);
});

test("preserves the level checkpoint on timeout and clears it on confirmed settlement", async () => {
  const source = await readFile(pageUrl, "utf8");
  const timeout = source.slice(source.indexOf("const endGame ="), source.indexOf("const pauseGame ="));
  assert.match(timeout, /setPhase\("over"\)/);
  assert.doesNotMatch(timeout, /removeItem\(SAVE_KEY\)|setSavedProgress\(null\)|writeGameRecord\(null/);
  assert.match(source, /const returnToMenu =[\s\S]*?setSavedProgress\(readSave\(\)\)/);
  assert.match(source, /const confirmAction =[\s\S]*?writeGameRecord\(null, nextRankings\)/);
});

test("backs up progress and rankings and previews settlement with remaining time", async () => {
  const [source, css] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(cssUrl, "utf8"),
  ]);

  assert.match(source, /format: "sichuan-ghost-mahjong-record"/);
  assert.match(source, /progress: SaveData \| null/);
  assert.match(source, /rankings: Ranking\[\]/);
  assert.match(source, /匯出遊戲紀錄/);
  assert.match(source, /匯入遊戲紀錄/);
  assert.match(source, /inGame \? "結算本局" : "結算當前遊戲進度"/);
  assert.match(source, /結算總分/);
  assert.match(source, /writeGameRecord\(null, nextRankings\)/);
  assert.match(source, /className="text-button settle-button"/);
  assert.match(css, /\.record-transfer/);
  assert.match(css, /\.settle-button/);
  assert.match(source, /const START_TIME = 240/);
  assert.match(source, /const BOARD_MARGIN = 1/);
  assert.match(source, /const GHOST_GAP = 1/);
  assert.match(source, /centerRow \+ 1 \+ layer/);
  assert.match(source, /centerCol \+ 1 \+ layer/);
  assert.doesNotMatch(source, /setTimeout\(enterNextLevel/);
  assert.match(source, /準備好再繼續/);
  assert.match(source, /showNewGameSetup/);
  assert.match(source, /選擇新遊戲難度/);
  assert.match(source, /讀取進度會沿用存檔原本的難度/);
  assert.match(css, /\.new-game-card/);
  assert.match(source, /showDataTools/);
  assert.match(source, /設定與資料/);
  assert.match(source, /entry\.difficulty \? difficultyById\(entry\.difficulty\)\.label : "\?"/);
  assert.match(css, /\.data-tools-card/);
  assert.match(source, /occupiedBoardOffset/);
  assert.match(source, /compactBoard/);
  assert.doesNotMatch(source, /compactOrder/);
  assert.match(source, /const compactCols = boardCols - BOARD_MARGIN \* 2/);
  assert.match(source, /row < boardRows - BOARD_MARGIN/);
  assert.match(source, /col < boardCols - BOARD_MARGIN/);
  assert.match(source, /const visualRows = compactBoard \? boardRows - BOARD_MARGIN \* 2 : boardRows/);
  assert.match(source, /compactBoard \? <button type="button" className="tile tile-placeholder" disabled/);
  assert.match(css, /\.tile-placeholder \{[^}]*visibility: hidden/);
  assert.match(source, /remaining >= previousRemainingRef\.current/);
  assert.match(source, /point\.row - BOARD_MARGIN \+ boardOffset\.row/);
  assert.match(source, /point\.col - BOARD_MARGIN \+ boardOffset\.col/);
  assert.doesNotMatch(source, /"--cell-offset-x": compactBoard \? "0%"/);
  assert.match(source, /matchMedia\("\(max-width: 620px\)"\)/);
  assert.match(css, /translate: var\(--cell-offset-x,0\) var\(--cell-offset-y,0\)/);
  assert.match(css, /\.tile-suo:not\(\.suo-1\) \.tile-art/);
});
