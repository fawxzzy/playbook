// Replay fixture of the Mazer Daily incident (2026-12-28/29), shared by the script test and the engine rule test.
// The spec said: Daily is the same game as Endless with only Daily values tweaked. The workers instead added a second
// generator, a second screen and a second board sizing. `coreFiles` is the real core on main; `incidentFiles` is what
// the Daily lane added (must be flagged); `configOnlyFiles` is what the spec asked for (must pass).

export const coreFiles = {
  'src/maze/generator.ts': `// The one maze generator. Endless and every other mode call this.
export type Cell = { x: number; y: number; walls: [boolean, boolean, boolean, boolean]; visited: boolean };
export type Maze = { width: number; height: number; cells: Cell[] };

const OPPOSITE = [2, 3, 0, 1];
const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export const createGrid = (width: number, height: number): Maze => {
  const cells: Cell[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      cells.push({ x, y, walls: [true, true, true, true], visited: false });
    }
  }
  return { width, height, cells };
};

export const pickNeighbor = (maze: Maze, cell: Cell, random: () => number): number | null => {
  const options: number[] = [];
  for (let side = 0; side < 4; side += 1) {
    const nx = cell.x + STEP[side][0];
    const ny = cell.y + STEP[side][1];
    if (nx < 0 || ny < 0 || nx >= maze.width || ny >= maze.height) continue;
    if (!maze.cells[ny * maze.width + nx].visited) options.push(side);
  }
  if (options.length === 0) return null;
  return options[Math.floor(random() * options.length)];
};

export const carvePassages = (maze: Maze, random: () => number): Maze => {
  const stack: Cell[] = [maze.cells[0]];
  maze.cells[0].visited = true;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const side = pickNeighbor(maze, current, random);
    if (side === null) {
      stack.pop();
      continue;
    }
    const next = maze.cells[(current.y + STEP[side][1]) * maze.width + current.x + STEP[side][0]];
    current.walls[side] = false;
    next.walls[OPPOSITE[side]] = false;
    next.visited = true;
    stack.push(next);
  }
  return maze;
};

export const generateMaze = (width: number, height: number, random: () => number): Maze =>
  carvePassages(createGrid(width, height), random);
`,
  'src/game/GameScreen.tsx': `import { generateMaze } from '../maze/generator';
import { boardSizeFor } from './boardSize';

export type GameConfig = { mode: string; width: number; height: number; seed: number; label: string; buildIn: boolean };

export const GameScreen = (config: GameConfig) => {
  const size = boardSizeFor(config.width, config.height);
  const maze = generateMaze(config.width, config.height, () => 0.5);
  return { size, maze, label: config.label, buildIn: config.buildIn };
};
`,
  'src/game/boardSize.ts': `export const boardSizeFor = (width: number, height: number): { px: number; py: number } => ({
  px: width * 32,
  py: height * 32
});
`
};

export const incidentFiles = {
  // A second generator: the real one, copied and renamed (what dailyMazeCore was).
  'src/daily/dailyMazeCore.ts': `// Daily maze core: seeded daily generator.
export type DailyCell = { x: number; y: number; walls: [boolean, boolean, boolean, boolean]; visited: boolean };
export type DailyMaze = { width: number; height: number; cells: DailyCell[] };

const DAILY_OPPOSITE = [2, 3, 0, 1];
const DAILY_STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export const createDailyGrid = (width: number, height: number): DailyMaze => {
  const cells: DailyCell[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      cells.push({ x, y, walls: [true, true, true, true], visited: false });
    }
  }
  return { width, height, cells };
};

export const pickDailyNeighbor = (maze: DailyMaze, cell: DailyCell, random: () => number): number | null => {
  const options: number[] = [];
  for (let side = 0; side < 4; side += 1) {
    const nx = cell.x + DAILY_STEP[side][0];
    const ny = cell.y + DAILY_STEP[side][1];
    if (nx < 0 || ny < 0 || nx >= maze.width || ny >= maze.height) continue;
    if (!maze.cells[ny * maze.width + nx].visited) options.push(side);
  }
  if (options.length === 0) return null;
  return options[Math.floor(random() * options.length)];
};

export const carveDailyPassages = (maze: DailyMaze, random: () => number): DailyMaze => {
  const stack: DailyCell[] = [maze.cells[0]];
  maze.cells[0].visited = true;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const side = pickDailyNeighbor(maze, current, random);
    if (side === null) {
      stack.pop();
      continue;
    }
    const next = maze.cells[(current.y + DAILY_STEP[side][1]) * maze.width + current.x + DAILY_STEP[side][0]];
    current.walls[side] = false;
    next.walls[DAILY_OPPOSITE[side]] = false;
    next.visited = true;
    stack.push(next);
  }
  return maze;
};

export const dailyMazeToGameMaze = (maze: DailyMaze) => ({ width: maze.width, height: maze.height, cells: maze.cells });
`,
  // A second screen and a second board sizing.
  'src/screens/DailyScreen.tsx': `import { dailyMazeToGameMaze } from '../daily/dailyMazeCore';

export const DailyScreen = (date: string) => {
  const heading = 'Daily ' + date;
  return { heading, board: dailyMazeToGameMaze };
};
`
};

export const configOnlyFiles = {
  // What the spec asked for: Daily values passed into the real GameScreen.
  'src/daily/dailyConfig.ts': `export const dailyGameConfig = {
  mode: 'daily',
  width: 11,
  height: 17,
  seed: 20261229,
  label: 'Daily challenge',
  buildIn: true
};
`
};

export const gameScreenWithDailyMode = `import { generateMaze } from '../maze/generator';
import { boardSizeFor } from './boardSize';

export type GameConfig = { mode: string; width: number; height: number; seed: number; label: string; buildIn: boolean };

export const GameScreen = (config: GameConfig) => {
  const size = boardSizeFor(config.width, config.height);
  const maze = generateMaze(config.width, config.height, () => 0.5);
  const heading = config.mode === 'daily' ? config.label : 'Endless';
  return { size, maze, label: heading, buildIn: config.buildIn };
};
`;

// The same generator copied with EVERY identifier renamed (no shared word with the core). The token-set similarity is
// about 0.27 here, so only the shape signal (identifiers, strings and numbers collapsed) can see the copy.
export const renamedCopyFiles = {
  'src/daily/lattice.ts': `// Builds boards.
export type Quark = { col: number; row: number; edges: [boolean, boolean, boolean, boolean]; seen: boolean };
export type Lattice = { cols: number; rows: number; slots: Quark[] };

const FLIP = [2, 3, 0, 1];
const DELTA = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export const buildBlank = (cols: number, rows: number): Lattice => {
  const slots: Quark[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      slots.push({ col, row, edges: [true, true, true, true], seen: false });
    }
  }
  return { cols, rows, slots };
};

export const choosePath = (lat: Lattice, unit: Quark, rng: () => number): number | null => {
  const cands: number[] = [];
  for (let dir = 0; dir < 4; dir += 1) {
    const cx = unit.col + DELTA[dir][0];
    const cy = unit.row + DELTA[dir][1];
    if (cx < 0 || cy < 0 || cx >= lat.cols || cy >= lat.rows) continue;
    if (!lat.slots[cy * lat.cols + cx].seen) cands.push(dir);
  }
  if (cands.length === 0) return null;
  return cands[Math.floor(rng() * cands.length)];
};

export const weaveRoutes = (lat: Lattice, rng: () => number): Lattice => {
  const trail: Quark[] = [lat.slots[0]];
  lat.slots[0].seen = true;
  while (trail.length > 0) {
    const here = trail[trail.length - 1];
    const dir = choosePath(lat, here, rng);
    if (dir === null) {
      trail.pop();
      continue;
    }
    const there = lat.slots[(here.row + DELTA[dir][1]) * lat.cols + here.col + DELTA[dir][0]];
    here.edges[dir] = false;
    there.edges[FLIP[dir]] = false;
    there.seen = true;
    trail.push(there);
  }
  return lat;
};

export const makeLattice = (cols: number, rows: number, rng: () => number): Lattice =>
  weaveRoutes(buildBlank(cols, rows), rng);
`
};

// Real new code that is NOT a copy of any core: different structure and different words. Must never be flagged.
export const unrelatedFiles = {
  'src/daily/streak.ts': `export type StreakDay = { date: string; won: boolean; seconds: number };

export const longestStreak = (days: StreakDay[]): number => {
  let best = 0;
  let run = 0;
  for (const day of days) {
    if (day.won) {
      run += 1;
      best = Math.max(best, run);
    } else {
      run = 0;
    }
  }
  return best;
};

export const averageSeconds = (days: StreakDay[]): number => {
  const wins = days.filter((day) => day.won);
  if (wins.length === 0) return 0;
  return wins.reduce((sum, day) => sum + day.seconds, 0) / wins.length;
};

export const summarize = (days: StreakDay[]): string => {
  const streak = longestStreak(days);
  const average = Math.round(averageSeconds(days));
  switch (true) {
    case streak >= 30:
      return 'Legend: ' + streak + ' days, ' + average + 's average';
    case streak >= 7:
      return 'Regular: ' + streak + ' days, ' + average + 's average';
    default:
      return 'Keep going: ' + streak + ' days';
  }
};
`
};

export const coreReuseConfig =(overrides = {}) => ({
  enabled: true,
  base: 'main',
  cores: [
    { id: 'maze-generator', paths: ['src/maze/**'], description: 'the one maze generator' },
    { id: 'game-screen', paths: ['src/game/**'], description: 'the one game screen and board sizing' }
  ],
  watch: ['src/**'],
  patterns: [
    { id: 'second-generator', identRegex: 'MazeCore|ToGameMaze|(generate|build|create)\\w*Maze', message: 'a second maze generator', core: 'maze-generator' },
    { id: 'second-screen', pathRegex: '(^|/)(screens?|pages?)/[^/]*(daily|weekly|event)', message: 'a second game screen', core: 'game-screen' },
    { id: 'second-board-sizing', identRegex: 'board(Size|Sizing)\\w*|computeBoard\\w*', message: 'a second board sizing', core: 'game-screen' }
  ],
  similarity: { minTokenJaccard: 0.6 },
  justifications: 'docs/core-reuse-justifications.json',
  ...overrides
});
