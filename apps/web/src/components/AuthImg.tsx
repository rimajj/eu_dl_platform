// Bild von der API mit Anmeldung laden (img-Tags können keinen Authorization-Header senden)
import { useEffect, useState } from 'react';
import { api } from '../api';

export function AuthImg({ path, alt }: { path: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    api<Response>(path, { raw: true }).then((r) => r.blob()).then((b) => { url = URL.createObjectURL(b); setSrc(url); }).catch(() => setSrc(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [path]);
  return src ? <img src={src} alt={alt} /> : <span className="badge grey">…</span>;
}
