// Weekly snapshot boundary and raw-data trimming.
// The board week runs from Monday 00:00 to Sunday 24:00 in UTC+8; the weekly
// snapshot is anchored to Sunday 23:59:59 Beijing time.
export const WEEKLY_TZ_OFFSET_HOURS = 8;

const DAY_MS = 24 * 60 * 60 * 1000;
const SECOND_MS = 1000;

// Return the Sunday 23:59:59 boundary for the weekly cycle containing `now`.
// A delayed GitHub run after Beijing midnight still belongs to the Sunday that
// just ended, so the formula deliberately uses the Beijing calendar date.
export function weeklyCutoff(nowInput = Date.now(), tzOffsetHours = WEEKLY_TZ_OFFSET_HOURS) {
  const now = nowInput instanceof Date ? nowInput.getTime() : typeof nowInput === 'number' ? nowInput : Date.parse(nowInput);
  if (!Number.isFinite(now)) throw new TypeError('Invalid weekly cutoff time');

  const offsetMs = tzOffsetHours * 60 * 60 * 1000;
  const shiftedDay = Math.floor((now + offsetMs) / DAY_MS);
  // 1970-01-01 is Thursday; Monday is zero in the engine's week convention.
  const weekday = (shiftedDay + 3) % 7;
  const daysSinceSunday = (weekday + 1) % 7;
  const sundayStart = (shiftedDay - daysSinceSunday) * DAY_MS;
  return sundayStart + DAY_MS - SECOND_MS - offsetMs;
}

export function resolveSnapshotCutoff({ weekly = false, cutoff = null, now = Date.now(), tzOffsetHours = WEEKLY_TZ_OFFSET_HOURS } = {}) {
  if (cutoff !== null && cutoff !== undefined && cutoff !== '') {
    const parsed = typeof cutoff === 'number' ? cutoff : Date.parse(cutoff);
    if (!Number.isFinite(parsed)) throw new TypeError(`Invalid SNAPSHOT_CUTOFF: ${cutoff}`);
    return parsed;
  }
  return weekly ? weeklyCutoff(now, tzOffsetHours) : null;
}

const timeOf = (value) => (value ? Date.parse(value) : null);

// Clip nested threads to the cutoff and recompute their visible counts.
function clipThread(thread, timeKey, cutoff) {
  if (!thread) return thread;
  const originalNodes = thread.nodes || [];
  const nodes = originalNodes.filter((node) => {
    const time = timeOf(node[timeKey]);
    return time === null || time <= cutoff;
  });
  // totalCount is only used by the engine to detect a truncated nested query.
  // A complete thread can be recounted after clipping; a truncated thread keeps
  // its source total so the data-quality warning is not hidden.
  const totalCount = thread.totalCount > originalNodes.length ? thread.totalCount : nodes.length;
  return { ...thread, nodes, totalCount };
}

// Trim fetched GitHub records before scoring. Scoring already checks `now`,
// but display fields such as lastAt and organization totals are derived from
// raw activity, so a strict as-of snapshot must remove later events first.
// The cached fetch result is intentionally not modified by this function.
export function trimDataAsOf(data, cutoff) {
  const keepTime = (value) => {
    const time = timeOf(value);
    return time === null || time <= cutoff;
  };

  return {
    ...data,
    repos: data.repos.map((repo) => ({
      ...repo,
      direct: (repo.direct || []).filter((commit) => keepTime(commit.committedAt)),
      prs: repo.prs
        .filter((pr) => keepTime(pr.createdAt))
        .map((pr) => {
          const mergedAt = pr.mergedAt && timeOf(pr.mergedAt) <= cutoff ? pr.mergedAt : null;
          const closedAt = pr.closedAt && timeOf(pr.closedAt) <= cutoff ? pr.closedAt : null;
          const reviews = clipThread(pr.reviews, 'submittedAt', cutoff);
          const comments = clipThread(pr.comments, 'createdAt', cutoff);
          const { closedBy: rawClosedBy, ...prWithoutClosedBy } = pr;
          const closedBy = closedAt && rawClosedBy ? { closedBy: rawClosedBy } : {};
          return {
            ...prWithoutClosedBy,
            state: mergedAt ? 'MERGED' : closedAt ? 'CLOSED' : 'OPEN',
            mergedAt,
            closedAt,
            ...closedBy,
            reviews,
            comments,
          };
        }),
      issues: repo.issues
        .filter((issue) => keepTime(issue.createdAt))
        .map((issue) => {
          const closedAt = issue.closedAt && timeOf(issue.closedAt) <= cutoff ? issue.closedAt : null;
          const comments = clipThread(issue.comments, 'createdAt', cutoff);
          return {
            ...issue,
            state: closedAt ? issue.state : 'OPEN',
            closedAt,
            // A closure after the cutoff had not happened yet in the snapshot.
            stateReason: closedAt ? issue.stateReason : null,
            comments,
          };
        }),
    })),
  };
}
