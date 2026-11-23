import { afterEach, describe, expect, it, vi } from "vitest";
import { NUDGE_DAY_KEY } from "./constants";
import { readNudgeDay, rememberNudgeDay } from "./nudgePreference";

function fakeStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  } as Storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("local nudge day preference", () => {
  it("is a no-op outside a browser", () => {
    expect(readNudgeDay()).toBeNull();
    expect(() => rememberNudgeDay("2026-01-01")).not.toThrow();
  });

  it("remembers the day the nudge was shown", () => {
    const storage = fakeStorage();
    vi.stubGlobal("window", { localStorage: storage });

    expect(readNudgeDay()).toBeNull();
    rememberNudgeDay("2026-01-01");
    expect(readNudgeDay()).toBe("2026-01-01");
    expect(storage.getItem(NUDGE_DAY_KEY)).toBe("2026-01-01");
  });

  it("ignores malformed stored values", () => {
    const storage = fakeStorage();
    storage.setItem(NUDGE_DAY_KEY, "not-a-day");
    vi.stubGlobal("window", { localStorage: storage });

    expect(readNudgeDay()).toBeNull();
  });
});
