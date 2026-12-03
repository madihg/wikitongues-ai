import { isResearcher } from "@/lib/personas";

/**
 * "View as": a researcher looking at the app the way another kind of account
 * has it. Opened from More.
 *
 * Annotator view changes what the researcher is SHOWN, not who they are: the
 * sidebar becomes the one an annotator has (the work links, no Research
 * group), on the same pages an annotator opens. The session, the account and
 * every server gate stay the researcher's own, so nothing here can widen or
 * narrow what an account may do, and anything submitted in this view is
 * saved as the researcher's own work. The sidebar says so while the view is
 * on, with the way back.
 *
 * The learner's page needs no such switch: it is one page that any signed-in
 * account can open (/learner), with its own link back.
 *
 * The choice lives in this browser tab's session storage: it survives a
 * reload and ends with the tab.
 */

export const VIEW_AS_KEY = "wt-view-as";
export type ViewAs = "annotator";

/** Fired on this window when the view changes, for the hook's subscribers. */
export const VIEW_AS_EVENT = "wt-view-as-change";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;

export function viewAsStore(): Store {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readViewAs(store: Store): ViewAs | null {
  try {
    return store?.getItem(VIEW_AS_KEY) === "annotator" ? "annotator" : null;
  } catch {
    return null;
  }
}

export function writeViewAs(store: Store, view: ViewAs | null): void {
  try {
    if (view) store?.setItem(VIEW_AS_KEY, view);
    else store?.removeItem(VIEW_AS_KEY);
  } catch {
    // Storage blocked: the view simply does not stick.
  }
}

/**
 * The role and email the sidebar builds its links from. Only a researcher
 * can be in a view; for anyone else the stored value is ignored, so an
 * annotator's sidebar cannot be changed by it in either direction.
 */
export function sidebarIdentity(
  role: string | null | undefined,
  email: string | null | undefined,
  view: ViewAs | null,
): { role: string | null | undefined; email: string | null | undefined; viewing: ViewAs | null } {
  if (view === "annotator" && isResearcher(role, email)) {
    // No email: the owner's pass-by-email must not bring the research
    // links back into a view that is meant to leave them out.
    return { role: "ANNOTATOR", email: null, viewing: "annotator" };
  }
  return { role, email, viewing: null };
}
