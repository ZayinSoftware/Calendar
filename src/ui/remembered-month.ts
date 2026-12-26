import { isMonth, type Month } from "../shared/month.js";

/**
 * The month someone was looking at, for as long as this browser tab is open, so that coming back from
 * another module or reloading does not lose their place. The module's landing page has no address of its
 * own for a month. Nothing is kept for the month it is now, which moves on by itself.
 */
const KEY = "calendar.month";

/** Reading `sessionStorage` throws where a browser blocks site data. The place is lost, nothing else. */
export function recallMonth(): Month | undefined {
  try {
    const month = sessionStorage.getItem(KEY);
    return isMonth(month) ? month : undefined;
  } catch {
    return undefined;
  }
}

export function rememberMonth(month: Month | undefined): void {
  try {
    if (month === undefined) {
      sessionStorage.removeItem(KEY);
    } else {
      sessionStorage.setItem(KEY, month);
    }
  } catch {
    // Blocked: this visit still works.
  }
}
