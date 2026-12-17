// Rückverfolgbarkeit: Jede Charge kennt alle Parzellen, aus denen sie stammen kann.
// Prinzip: "Segregation auf Parzellenmenge" – Mischungen sind erlaubt, aber die Parzellenmenge des
// Ergebnisses ist die Vereinigung der Eingänge. Eingänge ohne Parzellenmenge (unbekannte Herkunft)
// sind verboten. Massenbilanz ohne Parzellenbezug gibt es nicht.

export interface TraceUnit {
  id: string;
  kind: 'reception' | 'process' | 'lot';
  weightKg: number;
  plotIds: string[];
}

export interface ProcessInput { unit: TraceUnit; kgUsed: number }

export class TraceError extends Error {
  constructor(public code: 'UNKNOWN_ORIGIN' | 'OVERDRAWN' | 'EMPTY' | 'MASS_GAIN', msg: string) { super(msg); }
}

/**
 * Berechnet die Parzellenmenge und prüft Mengen. `available` = noch nicht verbrauchte kg je Einheit.
 * Output-Gewicht darf nicht größer als Input sein (Trocknung/Schälung verliert Masse).
 */
export function combine(inputs: ProcessInput[], available: Map<string, number>, outputKg: number): { plotIds: string[]; inputKg: number; yieldPct: number } {
  if (!inputs.length) throw new TraceError('EMPTY', 'no inputs');
  const plots = new Set<string>();
  let inputKg = 0;
  for (const i of inputs) {
    if (!i.unit.plotIds.length) throw new TraceError('UNKNOWN_ORIGIN', `unit ${i.unit.id} has no plots`);
    const avail = available.get(i.unit.id) ?? i.unit.weightKg;
    if (i.kgUsed > avail + 1e-6) throw new TraceError('OVERDRAWN', `unit ${i.unit.id}: ${i.kgUsed} > ${avail}`);
    i.unit.plotIds.forEach((p) => plots.add(p));
    inputKg += i.kgUsed;
  }
  if (outputKg > inputKg + 1e-6) throw new TraceError('MASS_GAIN', `output ${outputKg} > input ${inputKg}`);
  return { plotIds: [...plots].sort(), inputKg, yieldPct: inputKg ? (100 * outputKg) / inputKg : 0 };
}

/** Typische Umrechnungsfaktoren als Plausibilitätsprüfung (Kaffee: Kirsche → Pergamino → Oro). */
export const CONVERSION = {
  coffee: { cherry_to_parchment: 0.2, parchment_to_green: 0.8 },
  cocoa: { wet_to_dry: 0.4 },
} as const;

/** Prüft, ob die Ausbeute eines Schritts plausibel ist (±40 % um den Faktor). */
export function plausibleYield(step: 'cherry_to_parchment' | 'parchment_to_green' | 'wet_to_dry', yieldPct: number): boolean {
  const f = step === 'wet_to_dry' ? CONVERSION.cocoa.wet_to_dry : CONVERSION.coffee[step];
  return yieldPct / 100 >= f * 0.6 && yieldPct / 100 <= Math.min(1, f * 1.4);
}
