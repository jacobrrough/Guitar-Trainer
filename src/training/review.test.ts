import { describe, expect, it } from 'vitest'
import { applySongAttempt, dueReviews, newSongItem, nextReview, songItemKey, startReview } from './review'
import { newSkillState } from './learner'
import { attemptPerformance } from './performance'
import type { Attempt, LearnerModel } from './types'

const DAY = 86400000
const NOW = 1_700_000_000_000

function attempt(over: Partial<Attempt> = {}): Attempt {
  return {
    perfects: 9, goods: 0, misses: 1, total: 10, timingMedianMs: 0, timingStdevMs: 10, coverage: 1, durationSec: 60,
    playedTempo: 100, targetTempo: 100, speed: 1, at: NOW, kind: 'song', difficulty: 50, performance: 0.9, accuracy: 0.9, reliable: true,
    ...over,
  }
}

describe('review scheduling', () => {
  it('starts with a 2 day interval', () => {
    expect(startReview(NOW)).toEqual({ ease: 2.3, intervalDays: 2, nextReviewAt: NOW + 2 * DAY })
  })

  it('grows intervals 2 -> 5 -> 12 on passes', () => {
    const a = nextReview({ ease: 2.3, intervalDays: 2 }, 0.9, NOW)
    expect(a.intervalDays).toBe(5)
    expect(a.ease).toBeCloseTo(2.35, 10)
    // The second review happens when it is due, five days later.
    const b = nextReview(a, 0.9, a.nextReviewAt)
    expect(b.intervalDays).toBe(12)
    expect(b.nextReviewAt).toBe(a.nextReviewAt + 12 * DAY)
  })

  it('leaves the schedule alone when a good recap comes before the review is due', () => {
    const scheduled = startReview(NOW)
    let s = scheduled
    for (let day = 1; day < 2; day++) s = nextReview(s, 0.95, NOW + day * DAY - 1000)
    expect(s).toEqual(scheduled)
    const daily = nextReview({ ease: 2.35, intervalDays: 5, nextReviewAt: NOW + 5 * DAY }, 0.75, NOW + DAY)
    expect(daily).toEqual({ ease: 2.35, intervalDays: 5, nextReviewAt: NOW + 5 * DAY })
  })

  it('a recap that goes badly still brings the review forward, also before it is due', () => {
    const r = nextReview({ ease: 2.3, intervalDays: 12, nextReviewAt: NOW + 10 * DAY }, 0.5, NOW)
    expect(r.intervalDays).toBe(1)
    expect(r.nextReviewAt).toBe(NOW + DAY)
  })

  it('caps ease at 2.8', () => {
    expect(nextReview({ ease: 2.8, intervalDays: 10 }, 1, NOW).ease).toBe(2.8)
  })

  it('holds with x1.2 on 0.7 <= p < 0.85', () => {
    const r = nextReview({ ease: 2.3, intervalDays: 10 }, 0.7, NOW)
    expect(r.intervalDays).toBe(12)
    expect(r.ease).toBe(2.3)
  })

  it('resets on p < 0.7 and lowers ease to a floor of 1.3', () => {
    const r = nextReview({ ease: 2.3, intervalDays: 12 }, 0.69, NOW)
    expect(r.intervalDays).toBe(1)
    expect(r.ease).toBeCloseTo(2.1, 10)
    expect(nextReview({ ease: 1.35, intervalDays: 3 }, 0, NOW).ease).toBe(1.3)
  })
})

describe('song items', () => {
  it('builds keys and fresh items', () => {
    expect(songItemKey(7, 3)).toBe('7:3')
    expect(newSongItem(7, 3)).toMatchObject({ key: '7:3', songId: 7, level: 3, bestAccuracy: null, lastAt: null, weakBars: [] })
  })

  it('tracks best accuracy, last time and weak bars without mutating', () => {
    const item = newSongItem(1, 1)
    const out = applySongAttempt(item, attempt({ accuracy: 0.6, perBar: [0.9, 0.5, 0.7, 0.69] }))
    expect(out.bestAccuracy).toBe(0.6)
    expect(out.weakBars).toEqual([1, 3])
    expect(out.nextReviewAt).toBeUndefined()
    expect(item.bestAccuracy).toBeNull()
    const again = applySongAttempt(out, attempt({ accuracy: 0.5 }))
    expect(again.bestAccuracy).toBe(0.6)
    expect(again.weakBars).toEqual([])
  })

  it('starts a review at accuracy >= 0.9 and speed >= 1, then advances it', () => {
    const slow = applySongAttempt(newSongItem(1, 1), attempt({ speed: 0.9 }))
    expect(slow.nextReviewAt).toBeUndefined()
    const started = applySongAttempt(newSongItem(1, 1), attempt())
    expect(started.intervalDays).toBe(2)
    expect(started.nextReviewAt).toBe(NOW + 2 * DAY)
    const next = applySongAttempt(started, attempt({ at: NOW + 2 * DAY, performance: 0.9 }))
    expect(next.intervalDays).toBe(5)
    const failed = applySongAttempt(next, attempt({ at: NOW + 7 * DAY, performance: 0.5, accuracy: 0.5 }))
    expect(failed.intervalDays).toBe(1)
  })
})

describe('song items remember speed and recent results', () => {
  it('keeps the best full-speed result apart from results at reduced speed', () => {
    const slow = applySongAttempt(newSongItem(1, 0), attempt({ accuracy: 0.95, speed: 0.75 }))
    expect(slow).toMatchObject({ bestAccuracy: 0.95, fullSpeedBest: 0, lastAccuracy: 0.95, lastSpeed: 0.75, lowStreak: 0 })
    const full = applySongAttempt(slow, attempt({ accuracy: 0.88, speed: 1 }))
    expect(full).toMatchObject({ bestAccuracy: 0.95, fullSpeedBest: 0.88, lastAccuracy: 0.88, lastSpeed: 1 })
  })

  it('counts results under 70 % in a row and starts again after a better one', () => {
    let item = applySongAttempt(newSongItem(1, 2), attempt({ accuracy: 0.5 }))
    expect(item.lowStreak).toBe(1)
    item = applySongAttempt(item, attempt({ accuracy: 0.6 }))
    expect(item.lowStreak).toBe(2)
    item = applySongAttempt(item, attempt({ accuracy: 0.7 }))
    expect(item.lowStreak).toBe(0)
  })

  it('treats the best result of an item stored before speeds were tracked as a full-speed result', () => {
    const old = { ...newSongItem(1, 1), bestAccuracy: 0.92, lastAt: NOW - DAY }
    expect(applySongAttempt(old, attempt({ accuracy: 0.6, speed: 0.75 })).fullSpeedBest).toBe(0.92)
  })

  it('a replay before the review is due does not move the review', () => {
    const started = applySongAttempt(newSongItem(1, 1), attempt())
    const replay = applySongAttempt(started, attempt({ at: NOW + DAY }))
    expect(replay.intervalDays).toBe(2)
    expect(replay.nextReviewAt).toBe(NOW + 2 * DAY)
  })
})

describe('the first review date and the last digit of a sum', () => {
  // The Coach stores (perfects + 0.8 x goods) / notes with a run. Four fifths cannot be written exactly
  // in floating point, so a run that is exactly nine tenths can come out as 0.8999999999999999.
  const run = (perfects: number, goods: number, total: number, speed = 1): Attempt => {
    const result = { ...attempt(), perfects, goods, misses: total - perfects - goods, total, speed, playedTempo: 100 * speed }
    return { ...result, accuracy: attemptPerformance(result).acc }
  }
  const starts = (a: Attempt) => applySongAttempt(newSongItem(1, 1), a).nextReviewAt !== undefined

  it('a run that is exactly nine tenths starts the review, though its sum comes out a digit under', () => {
    // 13 clean notes, 4 only just, 1 not, of 18: 16.2 of 18. And 9 clean with 9 only just.
    expect(run(13, 4, 18).accuracy).toBeLessThan(0.9)
    expect(run(9, 9, 18).accuracy).toBeLessThan(0.9)
    expect(applySongAttempt(newSongItem(1, 1), run(13, 4, 18))).toMatchObject({ intervalDays: 2, nextReviewAt: NOW + 2 * DAY })
    expect(applySongAttempt(newSongItem(1, 1), run(9, 9, 18))).toMatchObject({ intervalDays: 2, nextReviewAt: NOW + 2 * DAY })
    // One of the notes that only just counted is missed instead: really under the mark, and no review.
    expect(starts(run(13, 3, 18))).toBe(false)
    expect(starts(run(9, 8, 18))).toBe(false)
    // Full speed is still asked for.
    expect(starts(run(13, 4, 18, 0.85))).toBe(false)
  })

  it('starts the review for every mix of perfect, good and missed notes up to 200 exactly when 10 x perfects + 8 x goods reach 9 x notes', () => {
    const off: string[] = []
    for (let total = 1; total <= 200; total++) {
      for (let goods = 0; goods <= total; goods++) {
        for (let perfects = 0; perfects + goods <= total; perfects++) {
          const inWholeNumbers = 10 * perfects + 8 * goods >= 9 * total
          if (starts(run(perfects, goods, total)) !== inWholeNumbers && off.length < 5) off.push(`${perfects}+${goods}/${total}`)
        }
      }
    }
    expect(off).toEqual([])
  })

  it('a result with no number in it starts no review, as it never did', () => {
    // The rule was always "at least nine tenths", and nothing that is no number is at least anything.
    for (const accuracy of [Number.NaN, undefined as unknown as number]) expect(starts({ ...run(18, 0, 18), accuracy })).toBe(false)
  })
})

describe('dueReviews', () => {
  it('returns due items, most overdue first', () => {
    const model: LearnerModel = {
      skills: {
        a: { ...newSkillState('a'), nextReviewAt: NOW - DAY },
        b: { ...newSkillState('b'), nextReviewAt: NOW - 3 * DAY },
        c: { ...newSkillState('c'), nextReviewAt: NOW + DAY },
        d: newSkillState('d'),
        e: { ...newSkillState('e'), nextReviewAt: NOW },
      },
      songItems: {
        '1:1': { ...newSongItem(1, 1), nextReviewAt: NOW - 2 * DAY },
        '2:1': { ...newSongItem(2, 1), nextReviewAt: NOW - 5 * DAY },
        '3:1': { ...newSongItem(3, 1), nextReviewAt: NOW + 1 },
      },
      profile: { id: 1, goals: [], dailyMinutes: 20, startedAt: 0, streak: 0, longestStreak: 0, sessionsSinceTest: 0 },
    }
    expect(dueReviews(model, NOW)).toEqual({ skillIds: ['b', 'a', 'e'], songItemKeys: ['2:1', '1:1'] })
  })
})
