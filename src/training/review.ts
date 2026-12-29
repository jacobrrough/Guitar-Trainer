import {
  REVIEW_FIRST_INTERVAL_DAYS,
  REVIEW_HOLD_P,
  REVIEW_MAX_EASE,
  REVIEW_MIN_EASE,
  REVIEW_PASS_P,
  REVIEW_START_EASE,
  SONG_FULL_SPEED,
  SONG_LEVEL_UP_ACCURACY,
  SONG_SLOW_DOWN_ACCURACY,
  WEAK_BAR_ACCURACY,
} from './constants'
import type { Attempt, LearnerModel, SongItemState } from './types'

const DAY_MS = 86400000

/**
 * Room for the last digit of a sum. A note that is hit and not perfect counts four fifths, and four
 * fifths cannot be written exactly in floating point: 43 such notes of 43 add up to
 * 0.7999999999999999, one digit under a pass mark of 0.8, and so do 4 clean notes, 1 such note and
 * 1 miss of 6. At nine tenths, where a song level is done, 13 clean notes, 4 such notes and 1 miss of
 * 18 come to 0.8999999999999999. A run that is really under a mark given in whole percent is under it
 * by at least one part in five hundred times its number of notes, so this decides nothing but that
 * last digit.
 */
const MARK_TOLERANCE = 1e-9

/**
 * Whether an accuracy reaches a mark, counted as the rule is written and not to the last digit of the
 * sum. Everything that holds a run to a mark with the trap in it asks here, so no two places can
 * disagree about the same run: the pass mark of a check (`meetsCriteria` in assessment.ts, and the card
 * that explains it in taskResult.ts), and nine tenths on a song level (`songLevelDone` below).
 * At the guitar's pass mark of 0.85 no mix of perfect, good and missed notes comes out a digit under
 * (every mix of up to 3000 notes was counted through), so no guitar check changes its verdict.
 *
 * Asked as "not under the mark", as the pass rule of a check always was: a result with no numbers in
 * it (nothing in the app writes one) is then read exactly as before, and not turned round by the way
 * this is put. The song rules were written the other way round, see `songLevelDone`.
 *
 * It is kept in this file, and handed on by assessment.ts, because this file imports nothing but
 * constants. The planner cannot import the checks: they build exercises, and an exercise builder
 * imports the planner.
 */
export function reachesMark(accuracy: number, mark: number): boolean {
  return !(accuracy + MARK_TOLERANCE < mark)
}

/**
 * Whether a run finishes a song level: nine tenths, through `reachesMark`. It is the one question
 * behind the plan that moves a song up, the first review date below, the level card and the loop card
 * beside it, the song milestone, and the song page for singing, so none of them holds a run to the
 * mark by itself and no two of them can disagree about a run.
 *
 * These rules were always written "at least nine tenths", where a check asks "not under its mark".
 * The two differ for an accuracy that is no number, and each keeps its own answer: such a result
 * finishes no level here, as it never moved a song up, started a review or got a level card. (Nothing
 * in the app writes one: the accuracy stored with a run is 0 when the run has no notes.)
 */
export function songLevelDone(accuracy: number): boolean {
  return accuracy >= 0 && reachesMark(accuracy, SONG_LEVEL_UP_ACCURACY)
}

export interface ReviewSchedule {
  ease: number
  intervalDays: number
  nextReviewAt: number
}

export function startReview(now: number): ReviewSchedule {
  return { ease: REVIEW_START_EASE, intervalDays: REVIEW_FIRST_INTERVAL_DAYS, nextReviewAt: now + REVIEW_FIRST_INTERVAL_DAYS * DAY_MS }
}

/**
 * SM-2-style update (docs §4.4). Pass `nextReviewAt` with the current schedule: a good recap before
 * the review is due is extra practice, so it leaves the schedule alone instead of pushing the date away.
 * A recap that goes badly still brings the review forward.
 */
export function nextReview(current: { ease: number; intervalDays: number; nextReviewAt?: number }, p: number, now: number): ReviewSchedule {
  let { ease, intervalDays } = current
  if (current.nextReviewAt !== undefined && now < current.nextReviewAt && p >= REVIEW_HOLD_P) {
    return { ease, intervalDays, nextReviewAt: current.nextReviewAt }
  }
  if (p >= REVIEW_PASS_P) {
    intervalDays = Math.max(1, Math.round(intervalDays * ease))
    ease = Math.min(REVIEW_MAX_EASE, ease + 0.05)
  } else if (p >= REVIEW_HOLD_P) {
    intervalDays = Math.max(1, Math.round(intervalDays * 1.2))
  } else {
    intervalDays = 1
    ease = Math.max(REVIEW_MIN_EASE, ease - 0.2)
  }
  return { ease, intervalDays, nextReviewAt: now + intervalDays * DAY_MS }
}

export function songItemKey(songId: number, level: number): string {
  return `${songId}:${level}`
}

export function newSongItem(songId: number, level: number): SongItemState {
  return {
    key: songItemKey(songId, level),
    songId,
    level,
    bestAccuracy: null,
    lastAt: null,
    ease: REVIEW_START_EASE,
    intervalDays: 0,
    weakBars: [],
  }
}

/** Plays in a row under the slow-down accuracy; older items only know their best result. */
export function songLowStreak(item: SongItemState): number {
  if (item.lowStreak !== undefined) return item.lowStreak
  return item.bestAccuracy !== null && item.bestAccuracy < SONG_SLOW_DOWN_ACCURACY ? 1 : 0
}

export function applySongAttempt(item: SongItemState, attempt: Attempt, now = attempt.at): SongItemState {
  const weakBars: number[] = []
  attempt.perBar?.forEach((acc, i) => {
    if (acc < WEAK_BAR_ACCURACY) weakBars.push(i)
  })
  // Items stored before speeds were tracked keep their old best as a full-speed result.
  const fullSpeedBefore = item.fullSpeedBest ?? (item.lastSpeed === undefined ? (item.bestAccuracy ?? 0) : 0)
  const next: SongItemState = {
    ...item,
    bestAccuracy: Math.max(item.bestAccuracy ?? 0, attempt.accuracy),
    lastAt: now,
    weakBars,
    fullSpeedBest: attempt.speed >= SONG_FULL_SPEED ? Math.max(fullSpeedBefore, attempt.accuracy) : fullSpeedBefore,
    lastAccuracy: attempt.accuracy,
    lastSpeed: attempt.speed,
    lowStreak: attempt.accuracy < SONG_SLOW_DOWN_ACCURACY ? songLowStreak(item) + 1 : 0,
  }
  if (item.nextReviewAt !== undefined) {
    return { ...next, ...nextReview(item, attempt.performance, now) }
  }
  // The mark at which the plan moves the song up: a level that is done goes into the review schedule.
  if (songLevelDone(attempt.accuracy) && attempt.speed >= 1) return { ...next, ...startReview(now) }
  return next
}

/** Items whose review is due, most overdue first. */
export function dueReviews(model: LearnerModel, now = Date.now()): { skillIds: string[]; songItemKeys: string[] } {
  const due = <T>(entries: [string, T][], at: (v: T) => number | undefined): string[] =>
    entries
      .map(([id, v]) => ({ id, at: at(v) }))
      .filter((e): e is { id: string; at: number } => e.at !== undefined && e.at <= now)
      .sort((a, b) => a.at - b.at)
      .map((e) => e.id)
  return {
    skillIds: due(Object.entries(model.skills), (s) => s.nextReviewAt),
    songItemKeys: due(Object.entries(model.songItems), (s) => s.nextReviewAt),
  }
}
