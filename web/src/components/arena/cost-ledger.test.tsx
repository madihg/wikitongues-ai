import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CostLedgerBody,
  CostLedgerView,
  HIDDEN_AMOUNT,
  hideAmountsInText,
  notListedNote,
  type CostData,
} from "./cost-ledger";

/**
 * The cost page lists every receipt and only the newest of the other rows.
 * When it leaves rows out it has to say so, and say that the totals are whole:
 * a reader who adds up the list must not conclude the totals are wrong.
 */
describe("notListedNote", () => {
  it("says nothing when every row is listed", () => {
    expect(notListedNote(0)).toBeNull();
    // An older server that does not send the count at all.
    expect(notListedNote(undefined)).toBeNull();
    expect(notListedNote(Number.NaN)).toBeNull();
    expect(notListedNote(-3)).toBeNull();
  });

  it("counts the rows left out and says the totals still hold them", () => {
    const note = notListedNote(134);
    expect(note).toContain("134 older rows are not listed");
    expect(note).toContain("every receipt");
    expect(note).toContain("still counted in every total");
  });

  it("gets one row right", () => {
    expect(notListedNote(1)).toContain("1 older row is not listed");
  });
});

/**
 * Ledger labels are free text and some spell amounts out. While amounts are
 * hidden those have to be covered too, or the page hides a column and prints
 * the same sums one cell to the left.
 *
 * Every figure in this file is made up.
 */
describe("hideAmountsInText", () => {
  const M = HIDDEN_AMOUNT;

  it("covers every amount written with a dollar sign", () => {
    expect(
      hideAmountsInText(
        "Plan change: $80.00 list less a $31.25 credit, so $48.75 was actually paid.",
      ),
    ).toBe(
      `Plan change: ${M} list less a ${M} credit, so ${M} was actually paid.`,
    );
    expect(hideAmountsInText("$1,234.56 and $0.75 and $360 and $ 15")).toBe(
      `${M} and ${M} and ${M} and ${M}`,
    );
    expect(hideAmountsInText("about $3k, at most $1.5M")).toBe(
      `about ${M}, at most ${M}`,
    );
  });

  it("covers a negative amount whole, minus sign included", () => {
    expect(hideAmountsInText("(-$2.60 at the end of February)")).toBe(
      `(${M} at the end of February)`,
    );
    expect(hideAmountsInText("the balance read −$2.60")).toBe(
      `the balance read ${M}`,
    );
    expect(hideAmountsInText("it fell to $-3.50")).toBe(`it fell to ${M}`);
  });

  it("keeps a hyphen that only joins two things", () => {
    expect(hideAmountsInText("somewhere in $15-$30")).toBe(
      `somewhere in ${M}-${M}`,
    );
  });

  it("covers amounts written with the currency in words", () => {
    expect(hideAmountsInText("USD 15 then 30 dollars then 12.50 USD")).toBe(
      `${M} then ${M} then ${M}`,
    );
  });

  it("keeps the punctuation around an amount", () => {
    expect(hideAmountsInText("paid $40, then $15.")).toBe(
      `paid ${M}, then ${M}.`,
    );
  });

  it("leaves dates, receipt numbers and plan names alone", () => {
    const plain =
      "Plan 10x, Mar 13 to Apr 13 2025 - receipt 0000-1111-2222 (paid Mar 13, 2025). Funds the 3.1 Pro arms, v4.5.";
    expect(hideAmountsInText(plain)).toBe(plain);
    expect(hideAmountsInText("sample eval")).toBe("sample eval");
    expect(hideAmountsInText("")).toBe("");
  });

  it("leaves no digit behind a dollar sign, whatever the label", () => {
    const labels = [
      "$5",
      "x $5.00 y",
      "$12,000",
      "refund of $3.2 and $4",
      "-$7.10",
      "$15-$30",
      "$0.00",
    ];
    for (const label of labels) {
      expect(hideAmountsInText(label)).not.toMatch(/\$\s?-?\d/);
    }
  });
});

// A made-up ledger. Every amount in it is different from every other one, so
// a test can ask for each by its own figure.
const DATA: CostData = {
  grandTotal: 33.4,
  cashTotal: 512.25,
  creditsTotal: 75,
  subscriptionTotal: 437.25,
  claude: {
    subscription: 301.1,
    credits: 42,
    cash: 343.1,
    consumption: 9.15,
    providers: ["anthropic", "openrouter"],
    entries: [
      {
        id: "sub-1",
        category: "subscription",
        provider: "anthropic",
        label:
          "Plan 10x, Mar 13 to Apr 13 2025 - receipt 0000-1111-2222. Plan change: $80.00 list less a $31.25 credit, so $48.75 was actually paid.",
        amount: 48.75,
        estimated: false,
        createdAt: "2025-04-14T12:00:00.000Z",
      },
      {
        id: "cred-1",
        category: "credits",
        provider: "anthropic",
        label: "API credits, one-time purchase",
        amount: 17.5,
        estimated: false,
        createdAt: "2025-03-13T12:00:00.000Z",
      },
    ],
  },
  burndown: [
    {
      provider: "google",
      purchased: 64,
      consumed: 28.9,
      remainingEstimate: 35.1,
    },
    {
      provider: "openrouter",
      purchased: 26,
      consumed: 11.7,
      remainingEstimate: 14.3,
    },
  ],
  togetherTotal: 3.6,
  inference: {
    total: 29.8,
    calls: 1204,
    byProvider: [
      { provider: "google", amount: 22.3, calls: 900 },
      { provider: "openrouter", amount: 7.5, calls: 304 },
    ],
  },
  finetune: {
    total: 2.85,
    byProvider: [{ provider: "together", amount: 2.85, jobs: 1 }],
    jobs: [
      {
        id: "job-1",
        provider: "together",
        method: "lora",
        baseModelId: "example/base-model",
        amount: 2.85,
        status: "completed",
        createdAt: "2025-02-01T12:00:00.000Z",
      },
    ],
  },
  ledger: {
    total: 19.45,
    cashTotal: 512.25,
    rowCount: 260,
    notListed: 57,
    entries: [
      {
        id: "top-up",
        category: "credits",
        provider: "google",
        label:
          "Prepaid credits, $15.00 added Mar 3 2025. The balance had been below zero (-$2.60 at the end of February) and read $12.40 just after.",
        amount: 15,
        estimated: false,
        countedInInference: false,
        createdAt: "2025-03-03T15:44:00.000Z",
      },
      {
        id: "fill-1",
        category: "eval_generation",
        provider: "google",
        label: "queue fill slice 1",
        amount: 1.37,
        estimated: true,
        countedInInference: true,
        createdAt: "2025-02-17T12:00:00.000Z",
      },
      {
        id: "eval-1",
        category: "inference",
        provider: "openrouter",
        label: "sample eval",
        amount: 0.04,
        estimated: true,
        countedInInference: false,
        createdAt: "2025-02-02T12:00:00.000Z",
      },
    ],
  },
};

/** Every figure the page prints as an amount, and every one a label spells. */
const ON_THE_PAGE = [
  512.25, 75, 437.25, 33.4, 3.6, 29.8, 301.1, 42, 343.1, 9.15, 48.75, 17.5, 64,
  28.9, 35.1, 26, 11.7, 14.3, 22.3, 7.5, 2.85, 15, 1.37, 0.04, 19.45,
].map((n) => n.toFixed(2));
const IN_A_LABEL = ["80.00", "31.25", "48.75", "15.00", "2.60", "12.40"];

const view = (hidden: boolean) =>
  renderToStaticMarkup(
    <CostLedgerView data={DATA} hidden={hidden} onToggle={() => {}} />,
  );

describe("the cost page with amounts hidden", () => {
  const html = view(true);

  it("prints no amount at all: not a total, not a row, not inside a label", () => {
    for (const figure of [...ON_THE_PAGE, ...IN_A_LABEL]) {
      expect(html, figure).not.toContain(figure);
    }
    // No dollar sign with a digit after it, anywhere in the page.
    expect(html).not.toMatch(/\$\s?-?\d/);
  });

  it("puts a cover where each amount was", () => {
    // One per amount the page prints, plus the six spelled inside labels.
    const covers = html.split(HIDDEN_AMOUNT).length - 1;
    expect(covers).toBe(ON_THE_PAGE.length + IN_A_LABEL.length);
    // A screen reader hears that an amount is hidden, not a row of dots.
    expect(html).toContain('<span class="sr-only">amount hidden</span>');
    expect(html).toContain(`<span aria-hidden="true">${HIDDEN_AMOUNT}</span>`);
  });

  it("keeps the screen-reader text inside the amount it stands for", () => {
    // Placed against the whole document instead, each covered amount far down
    // the list made the document taller than the page (found in a browser).
    const covered = `<span class="relative"><span aria-hidden="true">${HIDDEN_AMOUNT}</span><span class="sr-only">amount hidden</span></span>`;
    expect(html.split(covered).length - 1).toBe(ON_THE_PAGE.length);
  });

  it("says amounts are hidden and offers to show them", () => {
    expect(html).toContain("Amounts are hidden.");
    expect(html).toMatch(/<button[^>]*>.*Show amounts<\/button>/);
    expect(html).not.toContain("Hide amounts");
  });

  it("keeps everything that is not money", () => {
    // Counts, providers, kinds and the words of a label all stay.
    expect(html).toMatch(/1204(<!-- -->)? generations/);
    expect(html).toMatch(/900(<!-- -->)? calls/);
    expect(html).toContain("openrouter");
    expect(html).toContain("example/base-model");
    expect(html).toContain("already in inference");
    expect(html).toContain("receipt 0000-1111-2222");
    expect(html).toContain(
      `Plan change: ${HIDDEN_AMOUNT} list less a ${HIDDEN_AMOUNT} credit`,
    );
    expect(html).toContain("57 older rows are not listed");
  });
});

describe("the cost page with amounts showing", () => {
  const html = view(false);

  it("prints every amount, and every label word for word", () => {
    for (const figure of ON_THE_PAGE) {
      expect(html, figure).toContain(`$${figure}`);
    }
    expect(html).toContain(DATA.claude!.entries[0].label);
    expect(html).toContain(DATA.ledger.entries[0].label);
    expect(html).not.toContain(HIDDEN_AMOUNT);
    expect(html).not.toContain("amount hidden");
  });

  it("says they are showing, that it will not last, and offers to hide them", () => {
    expect(html).toContain(
      "Amounts are showing. They hide again the next time this page opens.",
    );
    expect(html).toMatch(/<button[^>]*>.*Hide amounts<\/button>/);
    expect(html).not.toContain("Show amounts");
  });
});

describe("the cost page when it opens", () => {
  it("starts with every amount hidden", () => {
    // The page as it first draws, before anyone has pressed anything.
    expect(renderToStaticMarkup(<CostLedgerBody data={DATA} />)).toBe(
      view(true),
    );
  });
});
