import { HelpButton } from "@/components/help-button";
import { ANNOTATE_HEADER_SLOT } from "@/lib/annotate-url";
import { WorkFlow } from "@/components/work/work-flow";

/**
 * Annotate: the one place for all of a person's work (decided on the
 * 2026-11-24 call). Recording, checking clips, tone marks, writing and
 * comparing answers, and listening come one task at a time, mixed in the
 * runs the leads set (lib/work-flow.ts), with a filter to stick to one
 * kind. Never separate sidebar lines.
 */
export default function AnnotatePage() {
  return (
    <div>
      {/* The title, and to its right the slot a screen fills with its own
          page-level control (the Demo switch, for a researcher). What the
          page is for is said once, in the guide under the kinds of work. */}
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h1 className="text-2xl font-semibold text-text-primary">Annotate</h1>
        <div id={ANNOTATE_HEADER_SLOT} className="ml-auto" />
      </div>
      <div className="mt-4">
        <WorkFlow />
      </div>
      <HelpButton
        title="Annotate"
        description="Everything you do lives here, one task at a time. All mixes the kinds of work: a few new prompts (you write your answer, then say it), then a few earlier answers to record, then a few clips to check, and round again. Tap one kind at the top to stay on it, or All to mix again. Record: the answers you wrote earlier that have no recording yet. Read each one out loud, then a short English translation, one step at a time. Check: listen to someone else's clip and say whether it matches what they wrote. Tone marks: add the tone marks to an answer, and change nothing else. Write & compare: first write how YOU would say it, then say it out loud on the same prompt, then compare two AI attempts, pick the better one, tag why the loser lost, and fix the one you chose or tap 'Nothing to correct'. Listen: pick the voice that sounds more like a real Igala speaker. When one kind of work runs out, the page moves on to the next."
      />
    </div>
  );
}
