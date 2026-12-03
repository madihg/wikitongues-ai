import { methodVersion, type PairingSummary } from "@/lib/annotation-insights";

/**
 * What the two sides of a pairing are called on the Verdict page. The
 * registered names all open with the same words ("Gemini 3.1 Pro + Igala RAG
 * v4.5" against "Gemini 3.1 Pro"), so the pairing read as one name twice.
 * Here a method arm is its version ("v4.5 (ours)"), a model with nothing
 * added is "Plain ...", and the model both run on is said once. Same reading
 * of the names as the Benchmark chart and the Compare picker.
 */
function side(name: string, taught: boolean) {
  const v = methodVersion(name);
  if (v) {
    const model = name.replace(/\s*\+\s*(?:Igala\s+)?RAG.*$/i, "").trim();
    return { short: `v${v.join(".")} (ours)`, model };
  }
  return taught
    ? { short: name, model: name }
    : { short: `Plain ${name}`, model: name };
}

export function pairingLabels(p: PairingSummary): {
  a: string;
  b: string;
  /** The model both sides run on, when it is the same one. */
  model: string | null;
} {
  const a = side(p.aName, p.aTaught);
  const b = side(p.bName, p.bTaught);
  if (a.model === b.model) return { a: a.short, b: b.short, model: a.model };
  // Different models: a bare "v4.1 (ours)" would not say which one.
  const full = (s: typeof a, name: string) =>
    methodVersion(name) ? `${s.short} on ${s.model}` : s.short;
  return { a: full(a, p.aName), b: full(b, p.bName), model: null };
}

export const pairingKey = (p: PairingSummary) => `${p.aName}::${p.bName}`;

/**
 * The pairings the newest system is in, the one against a plain model first
 * (that is the claim the project makes), then by volume.
 */
export function pairingsOf(
  pairings: PairingSummary[],
  name: string | null,
): PairingSummary[] {
  if (name === null) return [];
  const plainSide = (p: PairingSummary) =>
    p.aName === name ? !p.bTaught : !p.aTaught;
  return pairings
    .filter((p) => p.aName === name || p.bName === name)
    .sort(
      (x, y) =>
        Number(plainSide(y)) - Number(plainSide(x)) || y.total - x.total,
    );
}
