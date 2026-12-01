/** Local physical movement only. This module has no authority over case facts or world time. */
export type TownPoint = [number, number];
export type TownBounds = [number, number, number, number];
export interface TownDestination { id: string; label: string; entrance: TownPoint }
export interface TownNavigationData {
  schema: string;
  assetSha256: string;
  sourceSha256: string;
  player: { spawn: TownPoint; radius: number; height: number; speed: number; interactionDistance: number };
  bounds: TownBounds;
  surfaces: { id: string; bounds: TownBounds; height: number }[];
  colliders: { id: string; bounds: TownBounds; z: [number, number] }[];
  destinations: TownDestination[];
  residents: { id: string; position: TownPoint }[];
  worldBound: false;
  caseIntegrated: false;
}

function distanceToBounds(x: number, y: number, b: TownBounds) {
  return Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));
}

/** Spatial index and swept movement use the geometry measured from the saved Blender scene. */
export function createTownNavigator(data: TownNavigationData) {
  const radius = data.player.radius;
  const grid = new Map<string, TownBounds[]>();
  for (const { bounds: b } of data.colliders) {
    for (let x = Math.floor(b[0] - radius - .02); x <= Math.floor(b[2] + radius + .02); x++) {
      for (let y = Math.floor(b[1] - radius - .02); y <= Math.floor(b[3] + radius + .02); y++) {
        const key = `${x},${y}`;
        const entries = grid.get(key) ?? [];
        entries.push(b);
        grid.set(key, entries);
      }
    }
  }
  const onSurface = (x: number, y: number) => data.surfaces.some(({ bounds: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
  const valid = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    // Test the capsule footprint against the union, allowing transitions onto the bridge.
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      if (!onSurface(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius)) return false;
    }
    return (grid.get(`${Math.floor(x)},${Math.floor(y)}`) ?? []).every(b => distanceToBounds(x, y, b) > radius + .01);
  };
  const move = (start: TownPoint, dx: number, dy: number): TownPoint => {
    if (![...start, dx, dy].every(Number.isFinite) || !valid(...start)) return [...start];
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) / .075));
    if (count > 200) return [...start]; // Reject a corrupt or suspended-tab timestep.
    let [x, y] = start;
    for (let i = 0; i < count; i++) {
      const nx = x + dx / count, ny = y + dy / count;
      if (valid(nx, ny)) { x = nx; y = ny; }
      else if (valid(nx, y)) x = nx;
      else if (valid(x, ny)) y = ny;
    }
    return [x, y];
  };
  const nearest = (point: TownPoint): TownDestination | null => {
    let result: TownDestination | null = null, best = data.player.interactionDistance;
    for (const d of data.destinations) {
      const distance = Math.hypot(point[0] - d.entrance[0], point[1] - d.entrance[1]);
      if (distance <= best) { best = distance; result = d; }
    }
    return result;
  };
  const height = (point: TownPoint) => Math.max(.04, ...data.surfaces
    .filter(s => point[0] >= s.bounds[0] && point[0] <= s.bounds[2] && point[1] >= s.bounds[1] && point[1] <= s.bounds[3])
    .map(s => s.height));
  /**
   * The shop a tap meant when it landed on a building rather than the street:
   * the entrance closest to any point along the tap ray (sampled at several
   * heights, so a tap on the door, the shopfront or the roof all count).
   */
  const tapped = (samples: TownPoint[], reach = 5): TownDestination | null => {
    let result: TownDestination | null = null, best = reach;
    for (const d of data.destinations) for (const p of samples) {
      const distance = Math.hypot(p[0] - d.entrance[0], p[1] - d.entrance[1]);
      if (distance < best) { best = distance; result = d; }
    }
    return result;
  };
  const path = createPathfinder(data.bounds, valid);
  return { valid, move, nearest, height, path, tapped };
}

/**
 * Walking route for a tap: straight when the line is clear, otherwise A* over a
 * half-unit grid of valid capsule positions, string-pulled to a few corners.
 * The grid is built on first use (~15 ms for Riverbend) and reused.
 */
function createPathfinder(bounds: TownBounds, valid: (x: number, y: number) => boolean, cell = .5) {
  const [x0, y0, x1, y1] = bounds;
  const cols = Math.ceil((x1 - x0) / cell), rows = Math.ceil((y1 - y0) / cell);
  let open: Uint8Array | null = null;
  const center = (i: number): TownPoint => [x0 + (i % cols + .5) * cell, y0 + (Math.floor(i / cols) + .5) * cell];
  const clear = (a: TownPoint, b: TownPoint) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / .1);
    for (let i = 1; i <= n; i++) if (!valid(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)) return false;
    return true;
  };
  const nearestOpen = (grid: Uint8Array, p: TownPoint) => {
    const c0 = Math.floor((p[0] - x0) / cell), r0 = Math.floor((p[1] - y0) / cell);
    for (let ring = 0; ring < 8; ring++) {
      let best = -1, bestDistance = Infinity;
      for (let r = r0 - ring; r <= r0 + ring; r++) for (let c = c0 - ring; c <= c0 + ring; c++) {
        if (c < 0 || r < 0 || c >= cols || r >= rows || !grid[r * cols + c]) continue;
        const q = center(r * cols + c), distance = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (distance < bestDistance) { bestDistance = distance; best = r * cols + c; }
      }
      if (best >= 0) return best;
    }
    return -1;
  };
  return (from: TownPoint, to: TownPoint): TownPoint[] | null => {
    if (clear(from, to)) return [[...to]];
    if (!open) {
      open = new Uint8Array(cols * rows);
      for (let i = 0; i < open.length; i++) open[i] = valid(...center(i)) ? 1 : 0;
    }
    const grid = open, start = nearestOpen(grid, from), goal = nearestOpen(grid, to);
    if (start < 0 || goal < 0) return null;
    const cost = new Float32Array(cols * rows).fill(Infinity), prev = new Int32Array(cols * rows).fill(-1), done = new Uint8Array(cols * rows);
    const heap: [number, number][] = [];
    const push = (i: number, f: number) => {
      heap.push([f, i]);
      for (let k = heap.length - 1; k > 0;) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let k = 0; ;) {
          const l = 2 * k + 1, r = l + 1; let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]]; k = m;
        }
      }
      return top[1];
    };
    const goalPoint = center(goal), estimate = (i: number) => { const p = center(i); return Math.hypot(p[0] - goalPoint[0], p[1] - goalPoint[1]); };
    cost[start] = 0; push(start, estimate(start));
    while (heap.length) {
      const i = pop();
      if (done[i]) continue;
      done[i] = 1;
      if (i === goal) break;
      const c = i % cols, r = Math.floor(i / cols);
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc, nr = r + dr;
        if ((!dr && !dc) || nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const j = nr * cols + nc;
        if (!grid[j] || done[j]) continue;
        if (dr && dc && (!grid[r * cols + nc] || !grid[nr * cols + c])) continue; // no corner cutting
        const next = cost[i] + (dr && dc ? Math.SQRT2 : 1) * cell;
        if (next < cost[j]) { cost[j] = next; prev[j] = i; push(j, next + estimate(j)); }
      }
    }
    if (goal !== start && prev[goal] < 0) return null;
    const cells: TownPoint[] = [];
    for (let i = goal; i >= 0; i = prev[i]) { cells.push(center(i)); if (i === start) break; }
    const raw: TownPoint[] = [...cells.reverse(), [to[0], to[1]]];
    // String-pull: from each corner, jump to the farthest point still in a straight line.
    const route: TownPoint[] = [];
    for (let at = from, k = 0; k < raw.length;) {
      let far = k;
      for (let m = raw.length - 1; m > k; m--) if (clear(at, raw[m])) { far = m; break; }
      route.push(raw[far]); at = raw[far]; k = far + 1;
    }
    return route;
  };
}
