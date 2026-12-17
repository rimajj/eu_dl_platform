// Kartenkacheln für ein Gebiet vorab laden (Cache Storage "tiles"), damit die Karte im Feld ohne Netz geht.
// Standardquelle: EOX Sentinel-2 cloudless 2016 (CC BY 4.0). Per VITE_TILE_URL austauschbar (z. B. eigener Kachelserver).
// OpenStreetMap-Kacheln dürfen nicht massenhaft geladen werden und sind daher nicht voreingestellt.

export const TILE_URL: string = import.meta.env.VITE_TILE_URL || 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg';
export const TILE_ATTRIBUTION: string = import.meta.env.VITE_TILE_ATTRIBUTION || 'Sentinel-2 cloudless – https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)';
export const MAX_TILES_PER_DOWNLOAD = 15000;

export interface BBox { west: number; south: number; east: number; north: number }

function lon2x(lon: number, z: number) { return Math.floor(((lon + 180) / 360) * 2 ** z); }
function lat2y(lat: number, z: number) {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

export function tileList(b: BBox, minZ: number, maxZ: number): { z: number; x: number; y: number }[] {
  const out: { z: number; x: number; y: number }[] = [];
  for (let z = minZ; z <= maxZ; z++) {
    const x0 = lon2x(b.west, z), x1 = lon2x(b.east, z), y0 = lat2y(b.north, z), y1 = lat2y(b.south, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}

export function tileUrl(z: number, x: number, y: number) {
  return TILE_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

export interface Area { id: string; name: string; bbox: BBox; minZ: number; maxZ: number; count: number; savedAt: string }

export async function downloadArea(b: BBox, minZ: number, maxZ: number, onProgress: (done: number, total: number, failed: number) => void, signal?: AbortSignal) {
  const tiles = tileList(b, minZ, maxZ);
  if (tiles.length > MAX_TILES_PER_DOWNLOAD) throw new Error(`Zona demasiado grande (${tiles.length} mosaicos). Acerque el mapa.`);
  const cache = await caches.open('tiles');
  let done = 0, failed = 0;
  const queue = [...tiles];
  async function worker() {
    while (queue.length && !signal?.aborted) {
      const t = queue.shift()!;
      const url = tileUrl(t.z, t.x, t.y);
      try {
        if (!(await cache.match(url))) {
          const r = await fetch(url, { mode: 'cors' });
          if (r.ok) await cache.put(url, r); else failed++;
        }
      } catch { failed++; }
      done++;
      if (done % 10 === 0 || done === tiles.length) onProgress(done, tiles.length, failed);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return { total: tiles.length, failed };
}

export async function storageEstimate() {
  const e = await navigator.storage?.estimate?.();
  return { usedMb: Math.round((e?.usage ?? 0) / 1e6), quotaMb: Math.round((e?.quota ?? 0) / 1e6) };
}
