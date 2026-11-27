import { describe, expect, it } from "vitest";
import type { AppState, CompletedTask, Task } from "../types";
import {
  addLimitNudge,
  BASELINE_ACTIVE_DAYS,
  closestCompletedTask,
  closestTaskDeadlineAdvice,
  DAY_MS,
  formatDurationRange,
  localDayKey,
  MIN_BASELINE_COMPLETION_DAYS,
  MIN_PATTERN_SAMPLES,
  MIN_SIMILARITY,
  nextTaskHint,
  personalBaseline,
  recommendedDeadlineAdvice,
  repeatedTaskPatterns,
  similarityScore,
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

function completedWithLog(
  id: string,
  title: string,
  createdAt: number,
  completedAt: number,
  firstEntryAt: number,
): CompletedTask {
  return {
    ...completed(id, title, createdAt, completedAt),
    progressLog: [{ value: 5, at: firstEntryAt, note: "started", by: null }],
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
    expect(baseline.completionDays).toBe(7);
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

  it("bases the streak on finishing days, not days that only added tasks", () => {
    const tasks: Task[] = [];
    const history: CompletedTask[] = [];
    const finishingDays = new Set([0, 3, 6]);

    for (let day = 0; day < BASELINE_ACTIVE_DAYS; day += 1) {
      const createdAt = localNoon(day) - 3 * 60 * 60 * 1000;
      tasks.push(task(`open-${day}`, `Open ${day}`, { createdAt }));
      if (finishingDays.has(day)) {
        for (let index = 0; index < 3; index += 1) {
          history.push(
            completed(
              `done-${day}-${index}`,
              `Done ${day}-${index}`,
              createdAt,
              localNoon(day) + 2 * 60 * 60 * 1000,
            ),
          );
        }
      }
    }

    const baseline = personalBaseline({ tasks, history });
    expect(baseline.dayCount).toBe(7);
    expect(baseline.completionDays).toBe(3);
    expect(baseline.ready).toBe(true);
    expect(baseline.dailyStreak).toBe(3);
  });

  it("does not unlock on added-only days or too few finishing days", () => {
    const addedOnly: AppState = {
      tasks: Array.from({ length: 7 }, (_, day) =>
        task(`open-${day}`, `Open ${day}`, { createdAt: localNoon(day) }),
      ),
      history: [],
    };
    expect(personalBaseline(addedOnly).ready).toBe(false);

    const sparse = personalBaseline(baselineState(7, 1));
    expect(sparse.completionDays).toBe(7);
    expect(MIN_BASELINE_COMPLETION_DAYS).toBe(3);

    const twoFinishingDays = baselineState(7, 1);
    twoFinishingDays.history = twoFinishingDays.history.filter(
      (item) =>
        localDayKey(item.completedAt) === localDayKey(localNoon(0)) ||
        localDayKey(item.completedAt) === localDayKey(localNoon(1)),
    );
    const baseline = personalBaseline(twoFinishingDays);
    expect(baseline.completionDays).toBe(2);
    expect(baseline.ready).toBe(false);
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
    expect(patterns[0]).toMatchObject({
      count: 3,
      lowDays: 2,
      medianDays: 3,
      highDays: 4,
      recommendedDays: 4,
    });

    const advice = recommendedDeadlineAdvice("Review report #4", patterns);
    expect(advice).toContain("3 similar tasks");
    expect(advice).toContain("2–4 days");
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

  it("waits for at least three usable samples before advising", () => {
    expect(MIN_PATTERN_SAMPLES).toBe(3);
    const state: AppState = {
      tasks: [],
      history: [
        completed("a", "Review report #1", localNoon(0), localNoon(0) + 2 * DAY_MS),
        completed("b", "Review report #2", localNoon(3), localNoon(3) + 4 * DAY_MS),
      ],
    };
    expect(repeatedTaskPatterns(state)).toEqual([]);
  });

  it("formats a duration spread for the panel and advice", () => {
    expect(formatDurationRange(2, 4)).toBe("2–4 days");
    expect(formatDurationRange(0.2, 0.2)).toBe("about 0.2 days");
    expect(formatDurationRange(1, 1)).toBe("about 1 day");
  });

  it("measures duration from the first progress entry when present", () => {
    const state: AppState = {
      tasks: [],
      history: [0, 3, 6].map((offset, index) =>
        completedWithLog(
          `log-${index}`,
          "Review report",
          localNoon(0),
          localNoon(offset + 2),
          localNoon(offset),
        ),
      ),
    };

    // Created-at durations would be 2, 5, and 8 days; the log says 2 each.
    expect(repeatedTaskPatterns(state)[0]).toMatchObject({
      lowDays: 2,
      medianDays: 2,
      highDays: 2,
      recommendedDays: 3,
    });
    expect(closestCompletedTask("Review report #9", state.history)).toMatchObject({
      durationDays: 2,
    });
  });
});

describe("similar past task advice", () => {
  const history: CompletedTask[] = [
    completed("a", "Review report #1", localNoon(0), localNoon(0) + 2 * DAY_MS),
    completed("b", "Review report #2", localNoon(3), localNoon(3) + 4 * DAY_MS),
    completed("c", "Write launch plan", localNoon(4), localNoon(4) + DAY_MS),
  ];

  it("scores suffix-only titles as exact and containment as partial", () => {
    expect(similarityScore("Review report", "Review report #7")).toBe(1);
    expect(MIN_SIMILARITY).toBe(0.45);
    expect(
      similarityScore("Quarterly review report", "Review report"),
    ).toBeGreaterThanOrEqual(MIN_SIMILARITY);
    expect(similarityScore("Write launch plan", "Review report")).toBe(0);
    expect(similarityScore("", "Review report")).toBe(0);
  });

  it("picks the most similar task, breaking ties by recency then title", () => {
    expect(closestCompletedTask("Review report #9", history)).toMatchObject({
      title: "Review report",
      completedAt: localNoon(3) + 4 * DAY_MS,
      durationDays: 4,
    });

    const sameDay = [
      completed("z", "Review report Z", localNoon(1), localNoon(2)),
      completed("a", "Review report A", localNoon(1), localNoon(2)),
    ];
    expect(closestCompletedTask("Review report", sameDay)?.title).toBe(
      "Review report A",
    );
  });

  it("ignores unrelated tasks, empty titles, and unusable durations", () => {
    expect(closestCompletedTask("", history)).toBeNull();
    expect(closestCompletedTask("Write launch plan", [history[0]])).toBeNull();
    expect(
      closestCompletedTask("Review report", [
        completed("bad", "Review report", localNoon(2), localNoon(1)),
      ]),
    ).toBeNull();
  });

  it("gives advisory deadline text for strong and possible matches", () => {
    const strong = closestTaskDeadlineAdvice("Review report #9", history);
    expect(strong).toContain("Closest past task: “Review report”");
    expect(strong).toContain("strong match");
    expect(strong).toContain("about 4 days");
    expect(strong).toContain("A deadline of about 5 days");

    const possible = closestTaskDeadlineAdvice("Quarterly review report", [
      history[0],
    ]);
    expect(possible).toContain("possible match");
    expect(
      closestTaskDeadlineAdvice("Write launch plan", [history[0]]),
    ).toBeNull();
  });
});

describe("next task hint", () => {
  const history: CompletedTask[] = [
    completed("a", "Review report #1", localNoon(0), localNoon(0) + 2 * DAY_MS),
    completed("b", "Draft brief #1", localNoon(1), localNoon(1) + 3 * DAY_MS),
  ];

  it("suggests a similar open task with advisory text only", () => {
    const hint = nextTaskHint(
      [task("open", "Review report #9", { createdAt: localNoon(2) })],
      history,
      localNoon(3),
    );
    expect(hint?.title).toBe("Review report #9");
    expect(hint?.reason).toContain("similar to “Review report”");
    expect(Object.keys(hint ?? {})).toEqual(["title", "reason"]);
  });

  it("favours overdue, advanced work deterministically", () => {
    const now = localNoon(10);
    const tasks = [
      task("a", "Review report #2", {
        createdAt: now - DAY_MS,
        deadline: now + 5 * DAY_MS,
      }),
      task("b", "Draft brief #2", {
        createdAt: now - 2 * DAY_MS,
        deadline: now - DAY_MS,
        progress: 80,
      }),
    ];

    const hint = nextTaskHint(tasks, history, now);
    expect(hint?.title).toBe("Draft brief #2");
    expect(hint?.reason).toContain("overdue");
    expect(hint?.reason).toContain("80% done");
  });

  it("stays quiet when nothing open resembles finished work", () => {
    expect(
      nextTaskHint(
        [task("x", "Write launch plan", { createdAt: localNoon(2) })],
        history,
        localNoon(3),
      ),
    ).toBeNull();
    expect(nextTaskHint([], history, localNoon(3))).toBeNull();
  });
});
