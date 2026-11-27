import type { AppState, CompletedTask, Task } from "../types";

export const DAY_MS = 86_400_000;
export const BASELINE_ACTIVE_DAYS = 7;
/** A finishing streak needs at least three days of real completions. */
export const MIN_BASELINE_COMPLETION_DAYS = 3;
/** Deadline advice needs a few samples before it is trustworthy. */
export const MIN_PATTERN_SAMPLES = 3;
/** A single previous task must be this similar before it informs advice. */
export const MIN_SIMILARITY = 0.45;

const STOPWORDS = new Set([
  "and",
  "for",
  "from",
  "into",
  "that",
  "the",
  "this",
  "task",
  "update",
  "with",
  "your",
]);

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

function significantWords(title: string): Set<string> {
  return new Set(
    titleKey(title)
      .split(" ")
      .filter((word) => word.length > 3 && !STOPWORDS.has(word)),
  );
}

/**
 * Deterministic 0–1 title similarity. A title contained in another still scores
 * highly, so "Review report" matches "Quarterly review report".
 */
export function similarityScore(a: string, b: string): number {
  const keyA = titleKey(a);
  const keyB = titleKey(b);
  if (!keyA || !keyB) return 0;
  if (keyA === keyB) return 1;

  const wordsA = significantWords(a);
  const wordsB = significantWords(b);
  if (wordsA.size === 0 || wordsB.size === 0) {
    return keyA.includes(keyB) || keyB.includes(keyA) ? 0.6 : 0;
  }

  const shared = overlapCount(wordsA, wordsB);
  if (shared === 0) return 0;
  const union = new Set([...wordsA, ...wordsB]).size;
  const containment = shared / Math.min(wordsA.size, wordsB.size);
  return Math.max(shared / union, containment * 0.7);
}

/** Work time starts at the first recorded progress entry when available. */
function taskDurationDays(item: CompletedTask): number | null {
  const firstProgress = item.progressLog.find((entry) =>
    Number.isFinite(entry.at),
  );
  const startedAt = firstProgress?.at ?? item.createdAt;
  const days = (item.completedAt - startedAt) / DAY_MS;
  return Number.isFinite(days) && days > 0 && days < 180 ? roundDays(days) : null;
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
      .map(taskDurationDays)
      .filter((days): days is number => days !== null);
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

export type SimilarTaskMatch = {
  title: string;
  completedAt: number;
  durationDays: number;
  similarity: number;
};

/** Closest single finished task, with deterministic tie-breaking. */
export function closestCompletedTask(
  title: string,
  history: CompletedTask[],
): SimilarTaskMatch | null {
  if (!titleKey(title)) return null;

  let best: SimilarTaskMatch | null = null;
  for (const item of history) {
    const similarity = similarityScore(title, item.title);
    if (similarity < MIN_SIMILARITY) continue;
    const durationDays = taskDurationDays(item);
    if (durationDays === null) continue;

    const match: SimilarTaskMatch = {
      title: cleanText(stripTaskSuffix(item.title), 200) || titleKey(item.title),
      completedAt: item.completedAt,
      durationDays,
      similarity: Math.round(similarity * 100) / 100,
    };
    if (!best) {
      best = match;
      continue;
    }
    const newer =
      match.completedAt > best.completedAt ||
      (match.completedAt === best.completedAt &&
        match.title.localeCompare(best.title) < 0);
    if (
      match.similarity > best.similarity ||
      (match.similarity === best.similarity && newer)
    ) {
      best = match;
    }
  }
  return best;
}

/** Lower-confidence advice drawn from one similar task in the private history. */
export function closestTaskDeadlineAdvice(
  title: string,
  history: CompletedTask[],
): string | null {
  const match = closestCompletedTask(title, history);
  if (!match) return null;

  const suggestedDays = Math.max(1, Math.ceil(match.durationDays) + 1);
  const confidence = match.similarity >= 0.75 ? "strong match" : "possible match";
  return `Closest past task: “${match.title}” (${confidence}) took ${formatDurationRange(
    match.durationDays,
    match.durationDays,
  )}. A deadline of about ${suggestedDays} ${dayLabel(suggestedDays)} usually works.`;
}

/** Advisory text only — never carries an id or changes task ordering. */
export type NextTaskHint = {
  title: string;
  reason: string;
};

/** Advisory next task: only open tasks with a similar finished task qualify. */
export function nextTaskHint(
  tasks: Task[],
  history: CompletedTask[],
  now: number,
): NextTaskHint | null {
  if (tasks.length === 0) return null;

  let best: { task: Task; score: number; reason: string } | null = null;

  for (const task of tasks) {
    const match = closestCompletedTask(task.title, history);
    if (!match) continue;

    const notes = [`similar to “${match.title}”`];
    let score = match.similarity * 12;

    const ageDays = (now - task.createdAt) / DAY_MS;
    if (Number.isFinite(ageDays) && ageDays > 0) {
      score += Math.min(8, ageDays / 2);
      if (ageDays > match.durationDays) {
        score += 8;
        notes.push(
          `older than its usual ${formatDurationRange(match.durationDays, match.durationDays)}`,
        );
      }
    }

    if (task.deadline !== null) {
      const daysLeft = (task.deadline - now) / DAY_MS;
      if (daysLeft < 0) {
        score += 24;
        notes.push("overdue");
      } else if (daysLeft < 1) {
        score += 18;
        notes.push("due soon");
      } else if (daysLeft < 3) {
        score += 10;
      }
    }

    if (task.progress >= 60) {
      score += 12;
      notes.push(`${task.progress}% done`);
    }

    const recencyDays = (now - match.completedAt) / DAY_MS;
    if (recencyDays >= 0 && recencyDays <= 14) {
      score += ((14 - recencyDays) / 14) * 10;
    }

    const comesFirst = (other: Task) => {
      if (!best) return true;
      const deadline = task.deadline ?? Number.MAX_SAFE_INTEGER;
      const bestDeadline = other.deadline ?? Number.MAX_SAFE_INTEGER;
      if (deadline !== bestDeadline) return deadline < bestDeadline;
      if (task.createdAt !== other.createdAt) {
        return task.createdAt < other.createdAt;
      }
      return task.id.localeCompare(other.id) < 0;
    };

    if (!best || score > best.score || (score === best.score && comesFirst(best.task))) {
      best = { task, score, reason: notes.join(" · ") };
    }
  }

  return best ? { title: best.task.title, reason: best.reason } : null;
}
