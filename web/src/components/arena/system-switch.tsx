"use client";

import { SYSTEM_MODES, type SystemMode } from "@/lib/arena/system-mode";

/**
 * Side by side, our system, or the base model: one switch, the same on the
 * Chat tab and the Translate Wikipedia tab.
 *
 * The line under it says what the two are in plain words, because the names
 * in the registry ("Gemini 3.1 Pro + Igala RAG v4.5") mean nothing to someone
 * seeing the page for the first time.
 */
export function SystemSwitch({
  mode,
  onChange,
  baseName,
  systemName,
  disabled = false,
}: {
  /** null: the page shows some other set of models, so no button is lit. */
  mode: SystemMode | null;
  onChange: (mode: SystemMode) => void;
  baseName: string;
  systemName: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <div
        role="group"
        aria-label="Which model answers"
        className="inline-flex rounded-md border border-border bg-surface p-0.5"
      >
        {SYSTEM_MODES.map((m) => {
          const active = mode === m.mode;
          return (
            <button
              key={m.mode}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChange(m.mode)}
              className={`cursor-pointer rounded px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-default disabled:opacity-50 max-[899px]:min-h-11 ${
                active
                  ? "bg-accent-subtle text-accent-text"
                  : "text-text-tertiary hover:text-text-primary"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 max-w-3xl text-xs leading-relaxed text-text-tertiary">
        <span className="font-medium text-text-secondary">Base model:</span>{" "}
        {baseName}, exactly as it comes.{" "}
        <span className="font-medium text-text-secondary">Our system:</span>{" "}
        the same model, given our Igala dictionary, grammar notes and the
        community&apos;s own answers before it writes ({systemName}).
      </p>
    </div>
  );
}
