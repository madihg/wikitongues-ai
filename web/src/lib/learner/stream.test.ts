import { describe, it, expect } from "vitest";
import {
  encodeLearnerEvent,
  LearnerStreamParser,
  type LearnerEvent,
} from "./stream";

const events: LearnerEvent[] = [
  { type: "start", conversationId: "c1", userMessageId: "m1", model: "M" },
  { type: "delta", text: "ab" },
  { type: "reset" },
  { type: "delta", text: "cd\nef" },
  { type: "done", id: "m2", text: "cd\nef", error: null },
];

describe("the learner chat stream", () => {
  it("round-trips every event, whatever the chunk edges are", () => {
    const wire = events.map(encodeLearnerEvent).join("");
    for (const size of [1, 3, 7, 1000]) {
      const parser = new LearnerStreamParser();
      const out: LearnerEvent[] = [];
      for (let i = 0; i < wire.length; i += size) {
        out.push(...parser.push(wire.slice(i, i + size)));
      }
      out.push(...parser.flush());
      expect(out, `chunks of ${size}`).toEqual(events);
    }
  });

  it("drops lines that are not events and keeps the rest", () => {
    const parser = new LearnerStreamParser();
    const out = parser.push(
      'nonsense\n{"type":"other"}\n{"type":"delta"}\n{"type":"delta","text":"x"}\n',
    );
    expect(out).toEqual([{ type: "delta", text: "x" }]);
  });

  it("reads a last line that has no newline", () => {
    const parser = new LearnerStreamParser();
    expect(parser.push('{"type":"done","text":"a","error":"cut"}')).toEqual([]);
    expect(parser.flush()).toEqual([
      { type: "done", id: null, text: "a", error: "cut" },
    ]);
  });
});
