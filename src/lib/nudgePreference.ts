import { NUDGE_DAY_KEY } from "./constants";
import { safeLocalStorage } from "./storage";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Last local day the streak nudge was shown, kept only in this browser. */
export function readNudgeDay(): string | null {
  const storage = safeLocalStorage();
  if (!storage) return null;

  try {
    const value = storage.getItem(NUDGE_DAY_KEY);
    return value && DAY_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberNudgeDay(day: string): void {
  const storage = safeLocalStorage();
  if (!storage) return;

  try {
    storage.setItem(NUDGE_DAY_KEY, day);
  } catch {
    // The nudge still appears for this page even if storage is unavailable.
  }
}
