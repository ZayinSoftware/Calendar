import { type RefObject, useEffect } from "react";

/**
 * Gives the keyboard a place to go on from when what it was on is gone: an event that was deleted, or
 * an Undo that was used. The browser would leave it nowhere, and a screen reader silent. The page's
 * first heading says where someone is.
 */
export function useKeptFocus(page: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = page.current;
    if (element === null) {
      return;
    }
    let last: EventTarget | null = null;
    const onFocus = ({ target }: FocusEvent) => {
      last = target;
    };
    // Someone who goes elsewhere has not lost their place, even when what they left closes behind them.
    const onLeaving = (event: Event) => {
      if (!(event instanceof KeyboardEvent) || event.key === "Tab") {
        last = null;
      }
    };
    const observer = new MutationObserver(() => {
      // Not when the focus has moved on by itself, as it does with the address or a dialog that closes.
      const isNowhere = document.activeElement === document.body || document.activeElement === null;
      if (!(last instanceof Node) || element.contains(last) || !isNowhere) {
        return;
      }
      last = null;
      const heading = element.querySelector<HTMLElement>("h1, h2");
      if (heading !== null) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    });
    element.addEventListener("focusin", onFocus);
    element.addEventListener("keydown", onLeaving);
    element.addEventListener("pointerdown", onLeaving);
    observer.observe(element, { childList: true, subtree: true });
    return () => {
      element.removeEventListener("focusin", onFocus);
      element.removeEventListener("keydown", onLeaving);
      element.removeEventListener("pointerdown", onLeaving);
      observer.disconnect();
    };
  }, [page]);
}
