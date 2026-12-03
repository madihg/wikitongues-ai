"use client";

import { useSyncExternalStore } from "react";
import {
  readViewAs,
  viewAsStore,
  writeViewAs,
  VIEW_AS_EVENT,
  type ViewAs,
} from "@/lib/view-as";

function subscribe(onChange: () => void) {
  window.addEventListener(VIEW_AS_EVENT, onChange);
  return () => window.removeEventListener(VIEW_AS_EVENT, onChange);
}

/** The view this tab is in, or null. The server render says none. */
export function useViewAs(): ViewAs | null {
  return useSyncExternalStore(
    subscribe,
    () => readViewAs(viewAsStore()),
    () => null,
  );
}

/** Enter or leave a view, and tell every subscriber on the page. */
export function setViewAs(view: ViewAs | null): void {
  writeViewAs(viewAsStore(), view);
  window.dispatchEvent(new Event(VIEW_AS_EVENT));
}
