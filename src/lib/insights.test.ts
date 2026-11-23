import { describe, expect, it } from "vitest";
import type { AppState, CompletedTask, Task } from "../types";
import {
  addLimitNudge,
  BASELINE_ACTIVE_DAYS,
  DAY_MS,
  localDayKey,
  personalBaseline,
  recommendedDeadlineAdvice,
  repeatedTaskPatterns,
  titleKey,
} from "./insights";

function localNoon(dayOffset: number): number {
  return new Date(2026, 0, 1 + dayOffset, 12).getTime();
}

function task(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title,
    createdAt: 0,
    deadline: null,
    assigneeId: null,
    progress: 0,
    progressLog: [],
    ...overrides,
  };
}

function completed(
  id: string,
  title: string,
  createdAt: number,
  completedAt: number,
): CompletedTask {
  return {
    ...task(id, title, { createdAt }),
    progress: 100,
    completedAt,
  };
}

function baselineState(
  days: number,
  completionsPerDay: number,
  openPerDay = 0,
): AppState {
  const tasks: Task[] = [];
  const history: CompletedTask[] = [];

  for (let day = 0; day < days; day += 1) {
    const createdAt = localNoon(day) - 3 * 60 * 60 * 1000;
    const completedAt = localNoon(day) + 2 * 60 * 60 * 1000;
    for (let index = 0; index < completionsPerDay; index += 1) {
      history.push(
        completed(`h-${day}-${index}`, `Done ${index}`, createdAt, completedAt),
      );
    }
    for (let index = 0; index < openPerDay; index += 1) {
      tasks.push(task(`t-${day}-${index}`, `Open ${index}`, { createdAt }));
    }
  }

  return { tasks, history };
}

describe("local day keys and title normalization", () => {
  it("uses calendar-local day keys", () => {
    expect(localDayKey(localNoon(0))).toBe("2026-01-01");
    expect(DAY_MS).toBe(86_400_000);
    expect(BASELINE_ACTIVE_DAYS).toBe(7);
  });

  it("ignores issue-like suffixes when comparing titles", () => {
    expect(titleKey("Review report #7")).toBe("review report");
    expect(titleKey("Review report #7-2")).toBe("review report");
    expect(titleKey("Review report #7.3")).toBe("review report");
  });
});

describe("personal baseline and add nudge", () => {
  it("uses the first seven active days and computes the daily streak", () => {
    const baseline = personalBaseline(baselineState(10, 6, 4));

    expect(baseline.ready).toBe(true);
    expect(baseline.dayCount).toBe(10);
    expect(baseline.dailyStreak).toBe(6);
    expect(baseline.averageAdded).toBe(10);
  });

  it("stays inactive until seven active days exist", () => {
    const state = baselineState(6, 6, 4);
    const baseline = personalBaseline(state);
    expect(baseline.ready).toBe(false);
    expect(baseline.dailyStreak).toBe(0);
    expect(addLimitNudge(state, baseline, localNoon(8))).toBeNull();
  });

  it("nudges at the streak without blocking more tasks", () => {
    const state = baselineState(7, 6);
    const baseline = personalBaseline(state);
    const now = localNoon(8);
    expect(addLimitNudge(state, baseline, now)).toBeNull();

    const atStreak: AppState = {
      ...state,
      tasks: Array.from({ length: 6 }, (_, index) =>
        task(`new-${index}`, `New ${index}`, { createdAt: now }),
      ),
    };
    const nudge = addLimitNudge(atStreak, baseline, now);
    expect(nudge).toContain("6 tasks today");
    expect(nudge).toContain("streak is about 6");
    expect(
      addLimitNudge(
        { ...atStreak, tasks: [...atStreak.tasks, task("extra", "Extra", { createdAt: now })] },
        baseline,
        now,
      ),
    ).toContain("7 tasks today");
  });
});

describe("repeated task deadlines", () => {
  it("recommends median duration plus a one-day buffer", () => {
    const state: AppState = {
      tasks: [],
      history: [
        completed("a", "Review report #1", localNoon(0), localNoon(0) + DAY_MS),
        completed("b", "Review report #2", localNoon(3), localNoon(3) + 3 * DAY_MS),
        completed("c", "Review report #3", localNoon(8), localNoon(8) + 5 * DAY_MS),
      ],
    };

    const patterns = repeatedTaskPatterns(state);
    expect(patterns).toHaveLength(1);
    expect(patterns[0]).toMatchObject({ count: 3, medianDays: 3, recommendedDays: 4 });

    const advice = recommendedDeadlineAdvice("Review report #4", patterns);
    expect(advice).toContain("3 similar tasks");
    expect(advice).toContain("4 days");
    expect(recommendedDeadlineAdvice("Write launch plan", patterns)).toBeNull();
  });

  it("ignores single occurrences and unusable durations", () => {
    const state: AppState = {
      tasks: [],
      history: [
        completed("a", "One off", localNoon(0), localNoon(0) + DAY_MS),
        completed("b", "Bad duration", localNoon(1), localNoon(1) - DAY_MS),
      ],
    };
    expect(repeatedTaskPatterns(state)).toEqual([]);
    expect(recommendedDeadlineAdvice("One off", [])).toBeNull();
  });
});
