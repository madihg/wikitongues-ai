/**
 * One quiet line for the day the best model's account cannot answer and
 * another model stands in for it (see lib/arena/provider-refusal.ts).
 *
 * It says what a reader needs and no more: which model is answering, that
 * the better-measured one is away, and that nothing needs doing. Why the
 * account is refusing is for the server log, not for a visitor.
 */
export function StandInNotice({
  preferredName,
  activeName,
}: {
  /** The base model of the best-measured pair, which is not answering. */
  preferredName: string;
  /** The base model that is answering instead. */
  activeName: string;
}) {
  return (
    <p
      role="status"
      className="rounded border border-border bg-surface-sunken px-3 py-2 text-sm text-text-secondary"
    >
      Today {activeName} is answering. Our best-measured system runs on{" "}
      {preferredName}, which is unavailable right now. This page goes back to
      it by itself.
    </p>
  );
}
