import type { AppState } from "../types";

export const DAY_MS = 86_400_000;
export const BASELINE_ACTIVE_DAYS = 7;
/** A finishing streak needs at least three days of real completions. */
export const MIN_BASELINE_COMPLETION_DAYS = 3;
/** Deadline advice needs a few samples before it is trustworthy. */
export const MIN_PATTERN_SAMPLES = 3;

function cleanText(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function localDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Remove issue-like suffixes such as #7, #7-2, or #7.3 before comparing. */
function stripTaskSuffix(value: string): string {
  return value.replace(/\s*#\d+(?:[.-]\d+)*\s*/g, " ");
}

export function titleKey(title: string): string {
  return cleanText(stripTaskSuffix(title), 200)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(value: string): Set<string> {
  return new Set(
    titleKey(value)
      .split(" ")
      .filter((word) => word.length > 3),
  );
}

function overlapCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const word of a) if (b.has(word)) count += 1;
  return count;
}

/** Linear-interpolated percentile; identical input always gives identical output. */
function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function median(values: number[]): number {
  return percentile(values, 0.5);
}

function roundDays(value: number): number {
  return Math.round(value * 10) / 10;
}

function dayLabel(value: number): string {
  return value === 1 ? "day" : "days";
}

function formatDays(value: number): string {
  return Number.isInteger(value) ? String(value) : String(roundDays(value));
}

/** Human-readable spread, collapsing identical bounds into one value. */
export function formatDurationRange(low: number, high: number): string {
  if (low === high) return `about ${formatDays(low)} ${dayLabel(low)}`;
  return `${formatDays(low)}–${formatDays(high)} days`;
}

export type DayActivity = {
  day: string;
  added: number;
  completed: number;
};

export type PersonalBaseline = {
  activeDays: DayActivity[];
  dayCount: number;
  /** Days in the observation window with at least one completion. */
  completionDays: number;
  ready: boolean;
  /** Average completed tasks per finishing day in the first seven active days. */
  dailyStreak: number;
  averageAdded: number;
};

/** Counts the first seven active private days as the observation window. */
export function personalBaseline(state: AppState): PersonalBaseline {
  const byDay = new Map<string, DayActivity>();

  function bucket(timestamp: number): DayActivity | null {
    if (!Number.isFinite(timestamp)) return null;
    const day = localDayKey(timestamp);
    let entry = byDay.get(day);
    if (!entry) {
      entry = { day, added: 0, completed: 0 };
      byDay.set(day, entry);
    }
    return entry;
  }

  for (const task of state.tasks) {
    const day = bucket(task.createdAt);
    if (day) day.added += 1;
  }
  for (const item of state.history) {
    const created = bucket(item.createdAt);
    if (created) created.added += 1;
    const completed = bucket(item.completedAt);
    if (completed) completed.completed += 1;
  }

  const activeDays = [...byDay.values()].sort((a, b) =>
    a.day.localeCompare(b.day),
  );
  const window = activeDays.slice(0, BASELINE_ACTIVE_DAYS);
  const completed = window.reduce((sum, day) => sum + day.completed, 0);
  const added = window.reduce((sum, day) => sum + day.added, 0);
  const completionDays = window.filter((day) => day.completed > 0).length;
  const ready =
    activeDays.length >= BASELINE_ACTIVE_DAYS &&
    completionDays >= MIN_BASELINE_COMPLETION_DAYS;

  return {
    activeDays,
    dayCount: activeDays.length,
    completionDays,
    ready,
    dailyStreak: ready ? Math.max(1, Math.round(completed / completionDays)) : 0,
    averageAdded: ready ? Math.max(1, Math.round(added / window.length)) : 0,
  };
}

export function addedOnDay(state: AppState, day: string): number {
  let count = 0;
  for (const task of state.tasks) {
    if (localDayKey(task.createdAt) === day) count += 1;
  }
  for (const item of state.history) {
    if (localDayKey(item.createdAt) === day) count += 1;
  }
  return count;
}

export function addLimitNudge(
  state: AppState,
  baseline: PersonalBaseline,
  now: number,
): string | null {
  if (!baseline.ready) return null;
  const added = addedOnDay(state, localDayKey(now));
  if (added < baseline.dailyStreak) return null;

  return `You've added ${added} tasks today. Your 7-day streak is about ${baseline.dailyStreak} finished tasks on a typical finishing day — consider finishing these before adding more.`;
}

export type RepeatedTaskPattern = {
  key: string;
  title: string;
  count: number;
  lowDays: number;
  medianDays: number;
  highDays: number;
  recommendedDays: number;
};

/** Same normalized titles completed repeatedly in the private history. */
export function repeatedTaskPatterns(state: AppState): RepeatedTaskPattern[] {
  const groups = new Map<string, typeof state.history>();

  for (const item of state.history) {
    const key = titleKey(item.title);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }

  const patterns: RepeatedTaskPattern[] = [];

  for (const [key, items] of groups) {
    if (items.length < MIN_PATTERN_SAMPLES) continue;
    const durations = items
      .map((item) => (item.completedAt - item.createdAt) / DAY_MS)
      .filter((days) => Number.isFinite(days) && days > 0 && days < 180);
    if (durations.length < MIN_PATTERN_SAMPLES) continue;

    const lowDays = roundDays(percentile(durations, 0.25));
    const medianDays = roundDays(median(durations));
    const highDays = roundDays(percentile(durations, 0.75));
    const last = items[items.length - 1];
    patterns.push({
      key,
      title: cleanText(stripTaskSuffix(last.title), 200) || key,
      count: items.length,
      lowDays,
      medianDays,
      highDays,
      recommendedDays: Math.max(1, Math.ceil(medianDays) + 1),
    });
  }

  return patterns.sort((a, b) => b.count - a.count).slice(0, 8);
}

export function patternMatchesTitle(
  pattern: RepeatedTaskPattern,
  title: string,
): boolean {
  const key = titleKey(title);
  if (!key) return false;
  if (key === pattern.key) return true;
  return overlapCount(new Set(key.split(" ")), words(pattern.title)) >= 2;
}

export function recommendedDeadlineAdvice(
  title: string,
  patterns: RepeatedTaskPattern[],
): string | null {
  if (!title.trim()) return null;
  const match = patterns.find((pattern) => patternMatchesTitle(pattern, title));
  if (!match) return null;

  const range = formatDurationRange(match.lowDays, match.highDays);
  return `Based on your ${match.count} similar tasks (usually ${range}), a deadline of about ${match.recommendedDays} ${dayLabel(
    match.recommendedDays,
  )} usually works.`;
}
