// Unterschrift mit Finger/Stift; Ergebnis als PNG-Blob (bleibt offline in IndexedDB bis zum Upload).
import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';

export function SignaturePad({ onChange }: { onChange: (blob: Blob | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [empty, setEmpty] = useState(true);
  useEffect(() => {
    const c = ref.current!; const ctx = c.getContext('2d')!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio; c.height = c.clientHeight * ratio; ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = '#111';
    let drawing = false;
    const pos = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
    const down = (e: PointerEvent) => { drawing = true; try { c.setPointerCapture(e.pointerId); } catch { /* synthetisch */ } const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); };
    const move = (e: PointerEvent) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); };
    const up = () => { if (!drawing) return; drawing = false; setEmpty(false); c.toBlob((b) => onChange(b), 'image/png'); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up);
    return () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setEmpty(true); onChange(null); };
  return (
    <div>
      <canvas ref={ref} className="sig" aria-label={tr('sign_here')} data-testid="signature" />
      <div className="row"><small>{empty ? tr('sign_here') : '✓'}</small><button type="button" className="link" onClick={clear}>{tr('clear')}</button></div>
    </div>
  );
}
