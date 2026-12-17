// GPS-Zugriff. Im Browser über navigator.geolocation; in der Android-Hülle (Capacitor) über das
// Hintergrund-Plugin, damit die Aufzeichnung bei ausgeschaltetem Bildschirm weiterläuft.
import type { GpsFix } from '@chacra/shared';

type Cap = { Plugins?: Record<string, any>; isNativePlatform?: () => boolean };
const cap = (): Cap | undefined => (window as unknown as { Capacitor?: Cap }).Capacitor;

export function isNative() { return Boolean(cap()?.isNativePlatform?.()); }

/** Startet die Positionsverfolgung; gibt eine Stopp-Funktion zurück */
export function watchGps(onFix: (f: GpsFix) => void, onError: (msg: string) => void): () => void {
  const bg = cap()?.Plugins?.BackgroundGeolocation;
  if (isNative() && bg) {
    let id: string | null = null;
    void bg.addWatcher(
      { backgroundMessage: 'Registrando el borde de la parcela', backgroundTitle: 'Chacra Abierta', requestPermissions: true, stale: false, distanceFilter: 0 },
      (loc: { latitude: number; longitude: number; accuracy: number; altitude: number | null; time: number | null } | undefined, err?: { message: string }) => {
        if (err) return onError(err.message);
        if (loc) onFix({ lat: loc.latitude, lon: loc.longitude, accuracy: loc.accuracy, altitude: loc.altitude, ts: loc.time ?? Date.now() });
      },
    ).then((w: string) => { id = w; });
    return () => { if (id) void bg.removeWatcher({ id }); };
  }
  if (!('geolocation' in navigator)) { onError('no_geolocation'); return () => {}; }
  const id = navigator.geolocation.watchPosition(
    // Empfangszeit statt p.timestamp: manche Android-Geräte liefern GPS-Zeit mit Versatz
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, ts: Date.now() }),
    (e) => onError(e.code === e.PERMISSION_DENIED ? 'denied' : e.message),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

/** Bildschirm anlassen während der Aufnahme (wo unterstützt) */
export async function keepAwake(): Promise<() => void> {
  try {
    const lock = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen');
    return () => void lock?.release();
  } catch { return () => {}; }
}
