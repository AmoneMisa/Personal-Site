export interface MapCluster<T> { lat: number; lng: number; items: T[] }

interface Located { lat: number; lng: number }

/**
 * Groups points closer than `radiusPx` on screen. The biggest groups come first,
 * so a map that is still being drawn already shows where the listings are.
 */
export function clusterMapPoints<T extends Located>(
  points: readonly T[],
  project: (point: T) => { x: number; y: number },
  radiusPx: number,
): MapCluster<T>[] {
  type Cell = { x: number; y: number; latSum: number; lngSum: number; items: T[] };
  const cells: Cell[] = [];
  const grid = new Map<string, Cell[]>();
  for (const point of points) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const { x, y } = project(point);
    const cellX = Math.floor(x / radiusPx);
    const cellY = Math.floor(y / radiusPx);
    let placed: Cell | undefined;
    for (let dx = -1; dx <= 1 && !placed; dx++) {
      for (let dy = -1; dy <= 1 && !placed; dy++) {
        placed = grid.get(`${cellX + dx}:${cellY + dy}`)
          ?.find((cell) => (cell.x - x) ** 2 + (cell.y - y) ** 2 <= radiusPx * radiusPx);
      }
    }
    if (placed) {
      placed.items.push(point);
      placed.latSum += point.lat;
      placed.lngSum += point.lng;
      continue;
    }
    const created: Cell = { x, y, latSum: point.lat, lngSum: point.lng, items: [point] };
    cells.push(created);
    const key = `${cellX}:${cellY}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(created); else grid.set(key, [created]);
  }
  return cells
    .map(({ latSum, lngSum, items }) => ({ lat: latSum / items.length, lng: lngSum / items.length, items }))
    .sort((a, b) => b.items.length - a.items.length);
}

const FRAME_BUDGET_MS = 8;

/**
 * Draws items in order, a few milliseconds per frame, so a weak phone keeps
 * answering to touch meanwhile. The first portion is drawn at once. Returns a stop function.
 */
export function drawInFrames<T>(items: readonly T[], draw: (item: T) => void): () => void {
  let next = 0;
  let frame = 0;
  const step = () => {
    const until = performance.now() + FRAME_BUDGET_MS;
    do {
      if (next >= items.length) return;
      draw(items[next++]!);
    } while (performance.now() < until);
    frame = requestAnimationFrame(step);
  };
  step();
  return () => {
    next = items.length;
    cancelAnimationFrame(frame);
  };
}
