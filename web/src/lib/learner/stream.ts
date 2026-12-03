/**
 * What the learner chat route sends while an answer is being written:
 * newline-delimited JSON, one event per line.
 *
 *   start  the turn was accepted: the conversation, the stored id of the
 *          learner's message, and the name of the model that answers
 *   delta  more of the answer
 *   reset  the answer so far is being rewritten (the model's first attempt
 *          broke a spelling rule): drop what was shown, more deltas follow
 *   done   the finished answer and its stored id; `error` is set when the
 *          answer stopped early, and `text` is then whatever was written
 */
export type LearnerEvent =
  | {
      type: "start";
      conversationId: string;
      userMessageId: string;
      model: string;
    }
  | { type: "delta"; text: string }
  | { type: "reset" }
  | { type: "done"; id: string | null; text: string; error: string | null };

export function encodeLearnerEvent(event: LearnerEvent): string {
  return `${JSON.stringify(event)}\n`;
}

function parseLine(line: string): LearnerEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  try {
    const e = JSON.parse(trimmed) as Record<string, unknown>;
    if (
      e.type === "start" &&
      typeof e.conversationId === "string" &&
      typeof e.userMessageId === "string" &&
      typeof e.model === "string"
    ) {
      return [e as LearnerEvent];
    }
    if (e.type === "delta" && typeof e.text === "string") {
      return [e as LearnerEvent];
    }
    if (e.type === "reset") return [{ type: "reset" }];
    if (e.type === "done" && typeof e.text === "string") {
      return [
        {
          type: "done",
          id: typeof e.id === "string" ? e.id : null,
          text: e.text,
          error: typeof e.error === "string" ? e.error : null,
        },
      ];
    }
  } catch {
    // A line that is not an event is dropped.
  }
  return [];
}

/** Feed it the chunks as they arrive; a line cut by a chunk edge is held. */
export class LearnerStreamParser {
  private buffer = "";

  push(chunk: string): LearnerEvent[] {
    this.buffer += chunk;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    return lines.flatMap(parseLine);
  }

  flush(): LearnerEvent[] {
    const rest = this.buffer;
    this.buffer = "";
    return parseLine(rest);
  }
}
