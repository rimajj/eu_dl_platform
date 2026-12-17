// Übersetzungen. Spanisch ist Referenz; Quechua (qu) fällt auf Spanisch zurück,
// bis Übersetzungen ergänzt werden (gleiche Schlüssel in qu.json eintragen).
import es from './i18n/es.json' with { type: 'json' };
import en from './i18n/en.json' with { type: 'json' };
import de from './i18n/de.json' with { type: 'json' };
import qu from './i18n/qu.json' with { type: 'json' };

export const LOCALES = ['es', 'en', 'de', 'qu'] as const;
export type Locale = (typeof LOCALES)[number];
type Catalog = Record<string, string>;
const catalogs: Record<Locale, Catalog> = { es, en, de, qu } as Record<Locale, Catalog>;
const fallback: Record<Locale, Locale[]> = { es: ['es'], qu: ['qu', 'es'], en: ['en', 'es'], de: ['de', 'en', 'es'] };

export function registerMessages(locale: Locale, messages: Catalog): void {
  Object.assign(catalogs[locale], messages);
}

export function t(locale: Locale, key: string, params?: Record<string, string | number>): string {
  let s: string | undefined;
  for (const l of fallback[locale] ?? ['es']) { s = catalogs[l]?.[key]; if (s) break; }
  if (!s) return key;
  return params ? s.replace(/\{(\w+)\}/g, (_, k) => (params[k] != null ? String(params[k]) : `{${k}}`)) : s;
}

export function missingKeys(locale: Locale): string[] {
  return Object.keys(catalogs.es).filter((k) => !(k in catalogs[locale]));
}
