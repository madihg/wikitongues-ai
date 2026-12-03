"use client";

import { useState } from "react";
import type { PairingSummary } from "@/lib/annotation-insights";
import {
  pairingKey,
  pairingLabels,
  pairingsOf,
} from "@/lib/arena/pairing-labels";

/**
 * Head to head, as a bar chart per pairing.
 *
 * It used to be every pairing at once, each as one stacked strip, oldest and
 * largest first, so the page opened on v3. Now it opens on the newest system
 * (the pairings `latestName` is in) and every other pairing is a switch above
 * the chart: press to add it, press again to take it out. Each pairing is
 * four bars on one 0 to 100% scale (share of that pairing's matchups), with
 * the count beside each, so pairings of 93 and 726 matchups can be read
 * against each other.
 *
 * Draws only: every number arrives in `pairings` from
 * computeAnnotationInsights.
 */

const pct = (n: number, total: number) =>
  total === 0 ? 0 : Math.round((n / total) * 100);

export function PairingBars({ p }: { p: PairingSummary }) {
  const { a, b, model } = pairingLabels(p);
  const rows = [
    { label: `${a} preferred`, value: p.aWins, cls: "bg-pick-a" },
    { label: `${b} preferred`, value: p.bWins, cls: "bg-pick-b" },
    { label: "Equally good", value: p.ties, cls: "bg-border-strong" },
    { label: "Both rejected", value: p.bothInadequate, cls: "bg-warning" },
  ];
  return (
    <figure
      className="rounded-md border border-border p-4"
      aria-label={`${p.aName} ${p.aWins} wins, ${p.bName} ${p.bWins} wins, ${p.ties} ties, ${p.bothInadequate} both rejected`}
    >
      <figcaption className="mb-3">
        <p className="text-sm font-medium text-text-primary">
          {a} <span className="font-normal text-text-muted">vs</span> {b}
        </p>
        <p className="mt-0.5 text-xs text-text-tertiary">
          {model ? `${model} · ` : ""}
          {p.total} blind matchups
          {!p.isCurrentPool && " · no longer being paired"}
        </p>
      </figcaption>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <div
            key={r.label}
            className="grid grid-cols-[minmax(0,11rem)_1fr_4.5rem] items-center gap-3"
          >
            <span
              className="truncate text-xs text-text-secondary"
              title={r.label}
            >
              {r.label}
            </span>
            {/* The track is the whole pairing; quarter marks give the scale. */}
            <div
              className="h-4 rounded-sm bg-surface-sunken"
              style={{
                backgroundImage:
                  "linear-gradient(to right, var(--border) 1px, transparent 1px)",
                backgroundSize: "25% 100%",
              }}
            >
              <div
                className={`h-full rounded-sm ${r.cls}`}
                style={{
                  width: `${p.total === 0 ? 0 : (r.value / p.total) * 100}%`,
                  minWidth: r.value > 0 ? 2 : 0,
                }}
              />
            </div>
            <span className="text-right font-mono text-xs tabular-nums text-text-primary">
              {r.value}
              <span className="ml-1.5 text-text-tertiary">
                {pct(r.value, p.total)}%
              </span>
            </span>
          </div>
        ))}
        <div className="grid grid-cols-[minmax(0,11rem)_1fr_4.5rem] gap-3">
          <span />
          <div className="flex justify-between text-xs text-text-muted">
            <span>0</span>
            <span>50%</span>
            <span>100%</span>
          </div>
          <span />
        </div>
      </div>
    </figure>
  );
}

export function VerdictPairings({
  pairings,
  latestName,
  minDecided,
}: {
  pairings: PairingSummary[];
  latestName: string | null;
  minDecided: number;
}) {
  // Opens on the newest system's pairings; with none to name, on the first
  // pairing the data lists (current pool first).
  const latest = pairingsOf(pairings, latestName);
  const opening = (latest.length > 0 ? latest : pairings.slice(0, 1)).map(
    pairingKey,
  );
  const [shown, setShown] = useState<string[]>(opening);
  // Newest system's pairings lead the switches, then the order given.
  const ordered = [...latest, ...pairings.filter((p) => !latest.includes(p))];
  const visible = ordered.filter((p) => shown.includes(pairingKey(p)));
  const toggle = (key: string) =>
    setShown((s) =>
      s.includes(key) ? s.filter((k) => k !== key) : [...s, key],
    );

  return (
    <section className="rounded-lg border border-border bg-surface p-6 shadow-sm">
      <h2 className="text-base font-semibold text-text-primary">
        Head to head
      </h2>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-text-tertiary">
        Two answers to the same question, the speaker not knowing which system
        wrote which. Each bar is a share of that pairing&apos;s matchups, with
        the count beside it. Opens on the newest system; press a pairing to add
        it or take it out. Pairings need at least {minDecided} decided matchups
        to appear.
      </p>
      {pairings.length === 0 ? (
        <p className="text-sm text-text-tertiary">
          No pairing has reached {minDecided} decided matchups yet.
        </p>
      ) : (
        <>
          <div
            role="group"
            aria-label="Choose which pairings to chart"
            className="mb-4 flex flex-wrap gap-1.5"
          >
            {ordered.map((p) => {
              const key = pairingKey(p);
              const on = shown.includes(key);
              const { a, b } = pairingLabels(p);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(key)}
                  title={`${p.aName} vs ${p.bName}`}
                  className={[
                    "inline-flex min-h-8 items-center gap-1.5 rounded border px-2 text-xs transition-colors",
                    on
                      ? "border-accent bg-accent text-accent-contrast"
                      : "border-border text-text-primary hover:border-border-strong",
                  ].join(" ")}
                >
                  <span className="font-medium">
                    {a} vs {b}
                  </span>
                  <span
                    className={
                      on ? "text-accent-contrast" : "text-text-tertiary"
                    }
                  >
                    {p.total}
                  </span>
                </button>
              );
            })}
          </div>
          {visible.length === 0 ? (
            <p className="text-sm text-text-tertiary">
              No pairing chosen. Press one above to chart it.
            </p>
          ) : (
            <div className="grid gap-4 xl:grid-cols-2">
              {visible.map((p) => (
                <PairingBars key={pairingKey(p)} p={p} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
