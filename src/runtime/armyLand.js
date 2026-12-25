/*! Open Historia — land test for army blocks and armies © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The "army" war style keeps its blocks and armies on land. This reads the small
// land grid built by scripts/build-land-grid.mjs (public/assets/land-grid.json):
// a bitset over 0.25-degree cells where a set bit means the cell's centre lies
// inside a region of the stock scenario map. A place in the sea is moved to the
// centre of the nearest land cell, so a block never sits on water.
// Pure apart from loadLandGrid's fetch; loads under plain Node.

const LAND_GRID_ASSET = "/assets/land-grid.json";
const LAND_SNAP_MOST_CELLS = 48;

const clean = (value) => String(value ?? "").trim();
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

const decodeBase64 = (text) => {
  try {
    if (typeof atob === "function") {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes;
    }
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(text, "base64"));
  } catch {
    // Not base64: no grid.
  }
  return null;
};

// Turns the asset's JSON into the grid the helpers below read, or null.
export const decodeLandGrid = (value) => {
  if (!value || typeof value !== "object") return null;
  const cell = Number(value.cell);
  const cols = Math.round(Number(value.cols));
  const rows = Math.round(Number(value.rows));
  const bytes = typeof value.bits === "string" && value.bits ? decodeBase64(value.bits) : null;
  if (!(cell > 0) || !(cols > 0) || !(rows > 0) || !bytes) return null;
  if (bytes.length * 8 < cols * rows) return null;
  return { cell, cols, rows, bytes };
};

// A grid from plain cell values, for tests: `isLandAt(col, row)`.
export const landGridFrom = (cols, rows, cell, isLandAt) => {
  const bytes = new Uint8Array(Math.ceil((cols * rows) / 8));
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (!isLandAt(col, row)) continue;
      const index = row * cols + col;
      bytes[index >> 3] |= 1 << (index & 7);
    }
  }
  return { cell, cols, rows, bytes };
};

const cellOf = (grid, lng, lat) => {
  const col = clamp(Math.floor((lng + 180) / grid.cell), 0, grid.cols - 1);
  const row = clamp(Math.floor((lat + 90) / grid.cell), 0, grid.rows - 1);
  return { col, row };
};

const cellIsLand = (grid, col, row) => {
  if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return false;
  const index = row * grid.cols + col;
  return (grid.bytes[index >> 3] & (1 << (index & 7))) !== 0;
};

const cellCenter = (grid, col, row) => ({
  lng: -180 + (col + 0.5) * grid.cell,
  lat: -90 + (row + 0.5) * grid.cell,
});

// Whether a place lies in a land cell. With no grid every place counts as land.
export const isLand = (grid, lng, lat) => {
  const x = Number(lng);
  const y = Number(lat);
  if (!grid || !Number.isFinite(x) || !Number.isFinite(y)) return true;
  const { col, row } = cellOf(grid, x, y);
  return cellIsLand(grid, col, row);
};

// The same place when it is on land; otherwise the centre of the nearest land
// cell (within LAND_SNAP_MOST_CELLS turns of the grid), or the place unchanged
// when no land is found. Always returns { lng, lat }.
export const nearestLandPoint = (grid, point, { mostCells = LAND_SNAP_MOST_CELLS } = {}) => {
  const lng = Number(point?.lng);
  const lat = Number(point?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return { lng, lat };
  if (!grid) return { lng, lat };
  const { col, row } = cellOf(grid, lng, lat);
  if (cellIsLand(grid, col, row)) return { lng, lat };
  const cos = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const kmPerLng = 111.32 * grid.cell * cos;
  const kmPerLat = 111.32 * grid.cell;
  const most = Math.max(1, Math.round(Number(mostCells) || LAND_SNAP_MOST_CELLS));
  for (let ring = 1; ring <= most; ring += 1) {
    let best = null;
    let bestKm = Infinity;
    for (let dy = -ring; dy <= ring; dy += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const c = col + dx;
        const r = row + dy;
        if (!cellIsLand(grid, c, r)) continue;
        const center = cellCenter(grid, c, r);
        const km = Math.hypot((center.lng - lng) * kmPerLng, (center.lat - lat) * kmPerLat);
        if (km < bestKm) {
          bestKm = km;
          best = center;
        }
      }
    }
    if (best) return best;
  }
  return { lng, lat };
};

let landGridPromise = null;

// Fetches and decodes the land grid once per page; resolves to null when the
// file is missing (older desktop builds), in which case nothing is snapped.
export const loadLandGrid = () => {
  if (!landGridPromise) {
    landGridPromise = (async () => {
      try {
        if (typeof fetch !== "function") return null;
        const response = await fetch(LAND_GRID_ASSET);
        if (!response?.ok) return null;
        return decodeLandGrid(await response.json());
      } catch {
        return null;
      }
    })();
  }
  return landGridPromise;
};
