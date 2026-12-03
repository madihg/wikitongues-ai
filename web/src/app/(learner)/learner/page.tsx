import { LearnerChat } from "@/components/learner/learner-chat";

/**
 * The learner's page is the chat itself: the learner talking with the latest
 * Igala model. What the project is sits in the empty conversation, above the
 * first questions, instead of on a page of its own that had to be clicked
 * through every time.
 */
export default function LearnerPage() {
  return <LearnerChat />;
}
