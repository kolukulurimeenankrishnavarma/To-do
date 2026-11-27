import type {
  NextTaskHint,
  PersonalBaseline,
  RepeatedTaskPattern,
} from "../lib/insights";
import {
  BASELINE_ACTIVE_DAYS,
  formatDurationRange,
  MIN_BASELINE_COMPLETION_DAYS,
} from "../lib/insights";

type InsightPanelProps = {
  baseline: PersonalBaseline;
  patterns: RepeatedTaskPattern[];
  nudge: string | null;
  nextTask: NextTaskHint | null;
};

function dayLabel(count: number): string {
  return count === 1 ? "day" : "days";
}

/** Private-only, rule-based recommendations. Never rendered for team work. */
export function InsightPanel({
  baseline,
  patterns,
  nudge,
  nextTask,
}: InsightPanelProps) {
  return (
    <section
      className="card insight-panel"
      id="insight-panel"
      aria-labelledby="insight-title"
    >
      <div className="card__head">
        <h2 className="card__title" id="insight-title">
          Private recommendations <span className="pill">Private</span>
        </h2>
        {baseline.ready ? (
          <span className="insight-panel__streak">Streak {baseline.dailyStreak}</span>
        ) : null}
      </div>

      {baseline.ready ? (
        <p className="insight-panel__summary">
          Based on your first {BASELINE_ACTIVE_DAYS} active days, you finish about{" "}
          <strong>{baseline.dailyStreak} tasks on a finishing day</strong>. That is
          your streak — a guide, never a limit.
        </p>
      ) : (
        <div className="insight-panel__learning">
          <p className="insight-panel__summary">
            Learning your rhythm:{" "}
            <strong>
              {baseline.dayCount} of {BASELINE_ACTIVE_DAYS}
            </strong>{" "}
            active days and {baseline.completionDays} finishing days observed.
            Recommendations unlock after your seventh active day and at least{" "}
            {MIN_BASELINE_COMPLETION_DAYS} finishing days.
          </p>
          <div
            className="insight-panel__bar"
            role="progressbar"
            aria-label="Baseline progress"
            aria-valuemin={0}
            aria-valuemax={BASELINE_ACTIVE_DAYS}
            aria-valuenow={Math.min(baseline.dayCount, BASELINE_ACTIVE_DAYS)}
          >
            <span
              style={{
                width: `${Math.min(100, (baseline.dayCount / BASELINE_ACTIVE_DAYS) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {nudge ? (
        <p className="insight-panel__nudge" id="insight-nudge" role="status">
          {nudge}
        </p>
      ) : null}

      {nextTask ? (
        <div className="insight-panel__group" id="next-task-hint">
          <h3 className="insight-panel__subtitle">Suggested next task</h3>
          <p className="insight-advice">
            <strong>{nextTask.title}</strong> — {nextTask.reason}. This is a
            hint only; your list order never changes.
          </p>
        </div>
      ) : null}

      {baseline.ready && patterns.length > 0 ? (
        <div className="insight-panel__group">
          <h3 className="insight-panel__subtitle">Repeated task deadlines</h3>
          <ul className="insight-list insight-list--deadlines">
            {patterns.map((pattern) => (
              <li className="insight-list__item" key={pattern.key}>
                <div className="insight-list__text">
                  <strong className="insight-list__title">{pattern.title}</strong>
                  <span className="insight-list__reason">
                    {pattern.count} finished · usually{" "}
                    {formatDurationRange(pattern.lowDays, pattern.highDays)}
                  </span>
                </div>
                <span className="insight-list__badge">
                  Try {pattern.recommendedDays} {dayLabel(pattern.recommendedDays)}
                </span>
              </li>
            ))}
          </ul>
          <p className="insight-panel__fineprint">
            Advisory only — Taskly never changes a deadline for you.
          </p>
        </div>
      ) : null}
    </section>
  );
}
