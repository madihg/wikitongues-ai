/**
 * The three ways to look at the base model and our system: side by side, or
 * one of them alone. The Chat tab and the Translate Wikipedia tab share this
 * switch, so the same word means the same columns on both.
 *
 * Pure. The chat keeps its selection in the page address as a list of model
 * slugs (chat-selection.ts); these two functions translate between that list
 * and the switch.
 */

export type SystemMode = "both" | "system" | "base";

export interface SlugPair {
  base: string;
  system: string;
}

/** Order of the buttons. Side by side first: it is the comparison people come for. */
export const SYSTEM_MODES: ReadonlyArray<{ mode: SystemMode; label: string }> = [
  { mode: "both", label: "Side by side" },
  { mode: "system", label: "Our system" },
  { mode: "base", label: "Base model" },
];

/** The models a mode asks, in column order: base on the left, ours on the right. */
export function slugsForMode(mode: SystemMode, pair: SlugPair): string[] {
  if (mode === "system") return [pair.system];
  if (mode === "base") return [pair.base];
  return [pair.base, pair.system];
}

/**
 * The mode a selection is, or null when it is something else (a link that
 * names other models). Order does not matter: the two models are side by side
 * whichever is listed first.
 */
export function modeOfSlugs(
  slugs: readonly string[],
  pair: SlugPair,
): SystemMode | null {
  if (slugs.length === 1) {
    if (slugs[0] === pair.system) return "system";
    if (slugs[0] === pair.base) return "base";
    return null;
  }
  if (
    slugs.length === 2 &&
    slugs.includes(pair.base) &&
    slugs.includes(pair.system)
  ) {
    return "both";
  }
  return null;
}

/** "Base model" or "Our system" for a column, or null for any other model. */
export function roleOfSlug(slug: string, pair: SlugPair): string | null {
  if (slug === pair.system) return "Our system";
  if (slug === pair.base) return "Base model";
  return null;
}
