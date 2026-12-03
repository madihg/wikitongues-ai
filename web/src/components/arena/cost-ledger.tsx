"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { InfoTip } from "@/components/info-tip";

interface ProviderAmount {
  provider: string;
  amount: number;
  calls?: number;
  jobs?: number;
}
interface JobRow {
  id: string;
  provider: string;
  method: string;
  baseModelId: string;
  amount: number;
  status: string;
  createdAt: string;
}
interface LedgerRow {
  id: string;
  category: string;
  provider: string;
  label: string;
  amount: number;
  estimated: boolean;
  /** Already inside the inference figure; listed for audit, not summed. */
  countedInInference?: boolean;
  createdAt: string;
}
interface BurndownRow {
  provider: string;
  purchased: number;
  consumed: number;
  remainingEstimate: number;
}
interface ClaudeRollup {
  subscription: number;
  credits: number;
  cash: number;
  consumption: number;
  providers: string[];
  entries: LedgerRow[];
}
export interface CostData {
  grandTotal: number;
  cashTotal: number;
  creditsTotal?: number;
  subscriptionTotal?: number;
  claude?: ClaudeRollup;
  burndown: BurndownRow[];
  togetherTotal: number;
  inference: { total: number; calls: number; byProvider: ProviderAmount[] };
  finetune: { total: number; byProvider: ProviderAmount[]; jobs: JobRow[] };
  ledger: {
    total: number;
    cashTotal: number;
    entries: LedgerRow[];
    /** Every row in the ledger, listed below or not. */
    rowCount?: number;
    /** Older consumption rows the listing leaves out. Still in every total. */
    notListed?: number;
  };
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * What the listing says when it leaves older rows out, or null when every
 * row is listed. The totals never depend on the listing: the server sums
 * every row and only then trims what it sends for display.
 */
export function notListedNote(notListed: number | undefined): string | null {
  if (!notListed || notListed <= 0) return null;
  const rows =
    notListed === 1 ? "1 older row is" : `${notListed} older rows are`;
  return `Listed here: every receipt, and the newest of the other rows. ${rows} not listed. They are still counted in every total on this page.`;
}

/** What stands where an amount would be, while amounts are hidden. */
export const HIDDEN_AMOUNT = "$••••";

// A number the way people write money: 15, 15.00, 1,234.56.
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;

// Money written inside a sentence: $15, $1,234.56, -$2.60, $3k, USD 15,
// 15 USD, 30 dollars.
const AMOUNT_IN_TEXT = new RegExp(
  [
    String.raw`[-−]?\$\s?-?${NUMBER}(?:[kKmM]\b)?`,
    String.raw`\bUSD\s?${NUMBER}`,
    String.raw`\b${NUMBER}\s?(?:USD|US dollars?|dollars?)\b`,
  ].join("|"),
  "g",
);

/**
 * A ledger label with every amount of money in it covered.
 *
 * Labels are free text, and some of them spell amounts out ("$80.00 list
 * less a $31.25 credit"). Hiding the amount column alone would leave those
 * sums on the page, so the labels go through here while amounts are hidden.
 * Dates, receipt numbers and plan names ("10x") are left alone.
 */
export function hideAmountsInText(text: string): string {
  return text.replace(AMOUNT_IN_TEXT, (match: string, offset: number) => {
    // A minus that opens the amount is part of it: "(-$2.60". Right after a
    // word or a number the same character is a hyphen, and it stays:
    // "$15-$30".
    const isHyphen =
      /^[-−]/.test(match) && offset > 0 && /\w/.test(text[offset - 1]);
    return (isHyphen ? match[0] : "") + HIDDEN_AMOUNT;
  });
}

/** One amount of money: the figure, or its cover while amounts are hidden. */
function Amount({ value, hidden }: { value: number; hidden: boolean }) {
  if (!hidden) return <>{usd(value)}</>;
  // "relative" keeps the screen-reader text inside this span. Without it the
  // text is placed against the whole document, outside the page's own scroll
  // area, and every covered amount far down the list makes the document
  // itself taller: a second scrollbar and blank space under the page.
  return (
    <span className="relative">
      <span aria-hidden="true">{HIDDEN_AMOUNT}</span>
      <span className="sr-only">amount hidden</span>
    </span>
  );
}

/** An open eye, or an eye with a line through it. Decoration: the button's
 *  words say what it does. */
function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12c2.6-4.6 6-7 10-7s7.4 2.4 10 7c-2.6 4.6-6 7-10 7s-7.4-2.4-10-7z" />
      <circle cx="12" cy="12" r="3" />
      {crossed && <path d="M4 4l16 16" />}
    </svg>
  );
}

export function CostLedger() {
  const [data, setData] = useState<CostData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/arena/costs")
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error ?? "Failed");
        return r.json();
      })
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading)
    return <div className="py-10 text-sm text-text-tertiary">Loading…</div>;
  if (error)
    return (
      <div className="rounded-md border border-danger/30 bg-danger-subtle p-4 text-sm text-danger">
        {error}
      </div>
    );
  if (!data) return null;

  return <CostLedgerBody data={data} />;
}

/**
 * The page once its numbers have arrived.
 *
 * AMOUNTS START HIDDEN, EVERY TIME THE PAGE OPENS. This page gets opened
 * with other people looking on (a shared screen, a room), and what the
 * project has spent is not theirs to read by default. So the choice to show
 * the amounts is deliberately NOT remembered: not in the address bar, not in
 * the browser's storage. A reload, or coming back to the page, hides them
 * again.
 *
 * While hidden, the amounts are not in the page at all (not blurred, not
 * painted over), so they cannot be selected, zoomed into or caught by a
 * screen recording. It is a cover for the screen and not a lock: the page is
 * for researchers only either way, the same researcher shows the amounts
 * with one press, and the data route answers as before.
 */
export function CostLedgerBody({ data }: { data: CostData }) {
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    // Leaving the page covers the amounts at once, before the browser puts
    // the page away. Some browsers keep a page whole and hand it back on
    // "Back" without opening it again: without this it would come back with
    // the amounts still showing. flushSync, because the page may be frozen
    // before a scheduled redraw gets its turn.
    const cover = () => flushSync(() => setHidden(true));
    window.addEventListener("pagehide", cover);
    return () => window.removeEventListener("pagehide", cover);
  }, []);

  return (
    <CostLedgerView
      data={data}
      hidden={hidden}
      onToggle={() => setHidden((h) => !h)}
    />
  );
}

export function CostLedgerView({
  data,
  hidden,
  onToggle,
}: {
  data: CostData;
  hidden: boolean;
  onToggle: () => void;
}) {
  const money = (n: number) => <Amount value={n} hidden={hidden} />;
  // Free text that may spell an amount out: see hideAmountsInText.
  const words = (text: string) => (hidden ? hideAmountsInText(text) : text);

  return (
    <div className="space-y-6">
      {/* Show or hide every amount on the page. Hidden is where it starts. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-xs text-text-tertiary">
          {hidden
            ? "Amounts are hidden."
            : "Amounts are showing. They hide again the next time this page opens."}
        </p>
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border-strong px-3 py-1.5 text-sm font-medium text-text-primary transition-colors hover:bg-surface-sunken"
        >
          <EyeIcon crossed={!hidden} />
          {hidden ? "Show amounts" : "Hide amounts"}
        </button>
      </div>

      {/* Headline totals. Cash and consumption are DIFFERENT MONIES and are
          never summed: cash is what left the card (receipts), consumption is
          the burn against those credits (billed or estimated). Adding them
          would count every dollar twice. */}
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <div className="flex items-center gap-1 text-xs text-text-tertiary">
            Cash spent
            <InfoTip width="w-72">
              Money that actually left the card: prepaid API credits, and the
              plan subscriptions the team works on. Each one is backed by a
              receipt logged in the ledger below. This is the number to give a
              funder. It is not the same money as &quot;Compute consumed&quot;
              and the two are never added.
            </InfoTip>
          </div>
          <div className="mt-1 text-2xl font-semibold text-text-primary tabular-nums">
            {money(data.cashTotal)}
          </div>
          <div className="mt-1 text-xs text-text-muted">
            {data.creditsTotal !== undefined &&
            data.subscriptionTotal !== undefined ? (
              <>
                {money(data.creditsTotal)} API credits +{" "}
                {money(data.subscriptionTotal)} subscriptions
              </>
            ) : (
              "from receipts"
            )}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <div className="flex items-center gap-1 text-xs text-text-tertiary">
            Compute consumed
            <InfoTip width="w-72">
              What the platform has burned through: fine-tune training at the
              provider&apos;s own billed price, inference estimated from token
              counts against a published-rate table. Burns down the credits in
              &quot;Cash spent&quot; - it is not additional money.
            </InfoTip>
          </div>
          <div className="mt-1 text-2xl font-semibold text-text-primary tabular-nums">
            {money(data.grandTotal)}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <div className="flex items-center gap-1 text-xs text-text-tertiary">
            Together (fine-tunes)
            <InfoTip width="w-72">
              All spend attributable to Together AI: fine-tune training runs
              plus any Together inference. Training figures here are
              Together&apos;s own billed price, not our estimate. Together
              reports it in nano-USD (billionths of a dollar), so a $4.00 run
              arrives as 4,000,000,000 and we convert on the way in.
            </InfoTip>
          </div>
          <div className="mt-1 text-2xl font-semibold text-text-primary tabular-nums">
            {money(data.togetherTotal)}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <div className="text-xs text-text-tertiary">
            Inference (estimated)
          </div>
          <div className="mt-1 text-2xl font-semibold text-text-primary tabular-nums">
            {money(data.inference.total)}
          </div>
          <div className="mt-1 text-xs text-text-muted">
            {data.inference.calls} generations
          </div>
        </div>
      </div>

      {/* What Claude has cost, in one place. The subscription is the large
          half and the easiest to miss: it never shows up in a burn-down or a
          token count, because it buys the team's own tooling rather than API
          balance. Cash and consumption stay on separate lines here for the
          same reason they do at the top - they are different money. */}
      {data.claude && (
        <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text-primary">
            What Claude has cost
            <InfoTip width="w-80">
              Every dollar this project has spent on Claude, from{" "}
              {data.claude.providers.join(" and ")}. The subscription is plan
              seats and the prepaid extra-usage top-ups that sit on them: real
              cash, but it buys no API balance, so it appears in no burn-down.
              Consumption is the measured burn of Claude models, priced from
              stored token counts. Cash and consumption are different money and
              are never added together.
            </InfoTip>
          </h2>
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <div className="text-xs text-text-tertiary">Subscription</div>
              <div className="mt-1 text-xl font-semibold text-text-primary tabular-nums">
                {money(data.claude.subscription)}
              </div>
              <div className="mt-1 text-xs text-text-muted">plan seats</div>
            </div>
            <div>
              <div className="text-xs text-text-tertiary">API credits</div>
              <div className="mt-1 text-xl font-semibold text-text-primary tabular-nums">
                {money(data.claude.credits)}
              </div>
              <div className="mt-1 text-xs text-text-muted">prepaid</div>
            </div>
            <div>
              <div className="text-xs text-text-tertiary">Cash total</div>
              <div className="mt-1 text-xl font-semibold text-text-primary tabular-nums">
                {money(data.claude.cash)}
              </div>
              <div className="mt-1 text-xs text-text-muted">off the card</div>
            </div>
            <div>
              <div className="text-xs text-text-tertiary">
                Model burn (measured)
              </div>
              <div className="mt-1 text-xl font-semibold text-text-primary tabular-nums">
                {money(data.claude.consumption)}
              </div>
              <div className="mt-1 text-xs text-text-muted">
                not added to cash
              </div>
            </div>
          </div>
          {data.claude.entries.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-text-tertiary">
                    <th className="pb-2 pr-4">Date</th>
                    <th className="pb-2 pr-4">Kind</th>
                    <th className="pb-2 pr-4">What it was</th>
                    <th className="pb-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.claude.entries.map((e) => (
                    <tr key={e.id} className="border-b border-border/50">
                      <td className="py-2 pr-4 whitespace-nowrap text-text-secondary tabular-nums">
                        {new Date(e.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-2 pr-4 whitespace-nowrap text-text-secondary">
                        {e.category === "subscription"
                          ? "subscription"
                          : "credits"}
                      </td>
                      <td className="py-2 pr-4 text-text-primary">
                        {words(e.label)}
                      </td>
                      <td className="py-2 text-right tabular-nums text-text-primary">
                        {money(e.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Credits burn-down, only for providers with a recorded purchase */}
      {data.burndown.length > 0 && (
        <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text-primary">
            Credit burn-down
            <InfoTip width="w-80">
              For providers where a credit purchase is on record: what was
              bought, what has been consumed against it, and the estimated
              remainder. Consumption is partly estimated, so the remainder is an
              estimate too. Providers without a logged purchase are not shown -
              a burn-down against unknown credits would be a made-up number.
            </InfoTip>
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-text-tertiary">
                  <th className="pb-2 pr-4">Provider</th>
                  <th className="pb-2 pr-4 text-right">Credits bought</th>
                  <th className="pb-2 pr-4 text-right">Consumed</th>
                  <th className="pb-2 text-right">Est. remaining</th>
                </tr>
              </thead>
              <tbody>
                {data.burndown.map((b) => (
                  <tr key={b.provider} className="border-b border-border/50">
                    <td className="py-2 pr-4 text-text-primary">
                      {b.provider}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-text-primary">
                      {money(b.purchased)}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-text-secondary">
                      {money(b.consumed)}
                    </td>
                    <td className="py-2 text-right tabular-nums text-text-primary">
                      {money(b.remainingEstimate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Inference by provider */}
      <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text-primary">
          Inference by provider
          <InfoTip width="w-72">
            These are <strong>estimates</strong>, not billed amounts. No
            provider returns a per-call cost, so we price the token counts we
            recorded on every generated answer against a published-rate table.
            Fine-tune training figures below are different: those are real
            billed amounts where the provider reports one.
          </InfoTip>
        </h2>
        {data.inference.byProvider.length === 0 ? (
          <p className="text-sm text-text-tertiary">No generations yet.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {data.inference.byProvider.map((p) => (
                <tr
                  key={p.provider}
                  className="border-b border-border last:border-0"
                >
                  <td className="py-2 text-text-secondary">{p.provider}</td>
                  <td className="py-2 text-right text-text-tertiary tabular-nums">
                    {p.calls} calls
                  </td>
                  <td className="py-2 text-right font-medium text-text-primary tabular-nums">
                    {money(p.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Fine-tune jobs */}
      <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold text-text-primary">
          Fine-tune runs
          <InfoTip width="w-72">
            What each training run actually cost, taken from the provider rather
            than guessed. Together reports its price in nano-USD (billionths of
            a dollar) and we convert on the way in, so a $4.00 run arrives from
            the API as 4,000,000,000. OpenAI reports no price on the job, so its
            runs are priced from the trained-token count it does report, at the
            published training rate. Rows from the{" "}
            <span className="font-mono">mock</span> provider are simulated: no
            money changed hands.
          </InfoTip>
        </h2>
        <p className="mb-3 text-xs text-text-tertiary">
          Provider-reported amounts, one row per run.
        </p>
        {data.finetune.jobs.length === 0 ? (
          <p className="text-sm text-text-tertiary">
            No fine-tune runs with recorded cost yet.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border-strong text-left text-text-secondary">
                <th className="py-2 font-medium">Base model</th>
                <th className="py-2 font-medium">Provider</th>
                <th className="py-2 font-medium">Method</th>
                <th className="py-2 text-right font-medium">Cost</th>
              </tr>
            </thead>
            <tbody>
              {data.finetune.jobs.map((j) => (
                <tr key={j.id} className="border-b border-border last:border-0">
                  <td className="py-2 font-mono text-xs text-text-secondary">
                    {j.baseModelId}
                  </td>
                  <td className="py-2 text-text-secondary">{j.provider}</td>
                  <td className="py-2 text-text-secondary">{j.method}</td>
                  <td className="py-2 text-right font-medium text-text-primary tabular-nums">
                    {money(j.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Explicit ledger */}
      {data.ledger.entries.length > 0 && (
        <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text-primary">
            Logged entries
            <InfoTip width="w-80">
              Every row written to the cost ledger, kept whole as an audit
              trail. Rows marked{" "}
              <span className="font-medium">already in inference</span> record
              generation whose answers are stored with token counts, so
              &quot;Inference (estimated)&quot; above already prices them; they
              are listed here but left out of &quot;Compute consumed&quot; so
              the same dollar is not counted twice.
            </InfoTip>
          </h2>
          <table className="w-full text-sm">
            <tbody>
              {data.ledger.entries.map((e) => (
                <tr key={e.id} className="border-b border-border last:border-0">
                  <td className="py-2 text-text-secondary">{words(e.label)}</td>
                  <td className="py-2 text-text-tertiary">{e.category}</td>
                  <td className="py-2 text-text-tertiary">
                    {e.estimated ? "estimate" : "billed"}
                  </td>
                  <td className="py-2 text-text-tertiary">
                    {e.countedInInference ? "already in inference" : ""}
                  </td>
                  <td
                    className={`py-2 text-right font-medium tabular-nums ${
                      e.countedInInference
                        ? "text-text-tertiary"
                        : "text-text-primary"
                    }`}
                  >
                    {money(e.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {notListedNote(data.ledger.notListed) && (
            <p className="mt-3 text-xs leading-relaxed text-text-tertiary">
              {notListedNote(data.ledger.notListed)}
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-text-tertiary">
            Rows marked{" "}
            <span className="font-medium">already in inference</span> are not
            added to &quot;Compute consumed&quot;: their generations are priced
            live from stored token counts, which is the single source of truth
            for generation cost. Ledger consumption counted above:{" "}
            <span className="tabular-nums">{money(data.ledger.total)}</span>.
          </p>
        </section>
      )}

      <p className="text-xs leading-relaxed text-text-tertiary">
        Which numbers are real:{" "}
        <strong>fine-tune runs are real billed amounts</strong> where the
        provider reports one. Together returns its price in nano-USD (billionths
        of a dollar) and we convert on the way in.{" "}
        <strong>Inference is an estimate</strong>, because no provider returns a
        per-call cost, so recorded token counts are priced against a
        published-rate table. Logged entries carry their own estimate-or-billed
        label. Update rates in{" "}
        <span className="font-mono">src/lib/arena/pricing.ts</span>.
      </p>
    </div>
  );
}
