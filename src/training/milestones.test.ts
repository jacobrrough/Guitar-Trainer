import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { listMilestones, milestonesSince, recordMilestones } from './milestoneStore'
import { bandMilestone, skillMilestones, songMilestone, stepMilestone, streakMilestone, tempoMilestone, testMilestone, unlockMilestones } from './milestones'
import { BAND_THRESHOLDS, PLAIN_STAGE_NAMES } from './constants'
import { newSkillState } from './learner'
import { attemptPerformance } from './performance'
import { SKILLS } from './skills'
import type { Attempt, SkillDef, SkillState, SongItemState, TestRecord } from './types'

const NOW = new Date(2026, 10, 8, 12).getTime()
const skill: SkillDef = { ...SKILLS[0], id: 'x.skill', name: 'Test skill', startTempo: 60 }

function state(rating: number, tempoCeiling = 0): SkillState {
  return { ...newSkillState('x.skill', rating, NOW), tempoCeiling, lastPracticedAt: NOW }
}

function item(best: number | null): SongItemState {
  return { key: '3:1', songId: 3, level: 1, bestAccuracy: best, lastAt: null, ease: 2.3, intervalDays: 0, weakBars: [] }
}

describe('bandMilestone', () => {
  it('fires when the band rises', () => {
    const m = bandMilestone(skill, state(45), state(52), NOW)
    expect(m?.key).toBe('band:x.skill:2')
    expect(m?.title).toBe('Test skill: Developing')
    expect(m?.type).toBe('band')
  })
  it('fires from null state', () => {
    expect(bandMilestone(skill, null, state(25), NOW)?.key).toBe('band:x.skill:1')
  })
  it('is null when the band is unchanged or falls', () => {
    expect(bandMilestone(skill, state(52), state(60), NOW)).toBeNull()
    expect(bandMilestone(skill, state(52), state(40), NOW)).toBeNull()
  })
})

describe('tempoMilestone', () => {
  it('fires on a new multiple of 10', () => {
    const m = tempoMilestone(skill, state(50, 78), state(50, 82), NOW)
    expect(m?.key).toBe('tempo:x.skill:80')
    expect(m?.title).toBe('Test skill clean at 80 bpm')
  })
  it('ignores multiples below startTempo and unchanged multiples', () => {
    expect(tempoMilestone(skill, state(50, 40), state(50, 55), NOW)).toBeNull()
    expect(tempoMilestone(skill, state(50, 81), state(50, 89), NOW)).toBeNull()
  })
  it('combines with band in skillMilestones', () => {
    expect(skillMilestones(skill, state(45, 58), state(52, 62), NOW).map((m) => m.type)).toEqual(['band', 'tempo'])
    expect(skillMilestones(skill, state(52, 62), state(53, 63), NOW)).toEqual([])
  })
})

describe('unlockMilestones', () => {
  const a: SkillDef = { ...skill, id: 'a', name: 'A', prerequisites: [] }
  const b: SkillDef = { ...skill, id: 'b', name: 'B', prerequisites: ['a'] }
  const c: SkillDef = { ...skill, id: 'c', name: 'C', prerequisites: ['a'] }
  it('returns only newly unlocked skills with prerequisites', () => {
    const out = unlockMilestones([a, b, c], { a: 50 }, { a: 65 }, NOW)
    expect(out.map((m) => m.key)).toEqual(['unlock:b', 'unlock:c'])
  })
  it('ignores already unlocked and still locked skills', () => {
    expect(unlockMilestones([a, b], { a: 65 }, { a: 80 }, NOW)).toEqual([])
    expect(unlockMilestones([a, b], { a: 10 }, { a: 20 }, NOW)).toEqual([])
  })
  it('only says "everything it builds on is solid" when that is true', () => {
    expect(unlockMilestones([a, b], { a: 50 }, { a: 65 }, NOW)[0].detail).toMatch(/builds on is solid/)
    // B opens because a skill check rated it solid, while A under it is still shaky.
    const shown = unlockMilestones([a, b], { a: 30, b: 40 }, { a: 30, b: 66 }, NOW)
    expect(shown.map((m) => m.key)).toEqual(['unlock:b'])
    expect(shown[0].detail).not.toMatch(/solid/)
    expect(shown[0].detail).toMatch(/practice/)
  })
})

describe('streakMilestone', () => {
  it('fires streak:7 from 6', () => {
    expect(streakMilestone(6, 7, NOW)?.key).toBe('streak:7')
  })
  it('picks the largest crossed value', () => {
    expect(streakMilestone(2, 8, NOW)?.key).toBe('streak:7')
  })
  it('is null without a crossing', () => {
    expect(streakMilestone(7, 8, NOW)).toBeNull()
    expect(streakMilestone(3, 3, NOW)).toBeNull()
  })
})

describe('songMilestone', () => {
  it('fires the first time accuracy reaches 0.9', () => {
    const m = songMilestone('Demo', item(0.8), item(0.92), NOW)
    expect(m?.key).toBe('song:3:1')
    expect(m?.title).toBe('Demo · Level 2 mastered')
    expect(songMilestone('Demo', null, item(0.9), NOW)).not.toBeNull()
  })
  it('is null when already mastered or still below', () => {
    expect(songMilestone('Demo', item(0.9), item(0.95), NOW)).toBeNull()
    expect(songMilestone('Demo', item(0.5), item(0.89), NOW)).toBeNull()
  })
})

describe('the song milestone and the last digit of a sum', () => {
  // The best accuracy of a level is the Coach's (perfects + 0.8 x goods) / notes of its best run. Four
  // fifths cannot be written exactly in floating point: a run that is exactly nine tenths can come out
  // as 0.8999999999999999.
  const best = (perfects: number, goods: number, total: number): number =>
    attemptPerformance({ perfects, goods, misses: total - perfects - goods, total, timingMedianMs: 0, timingStdevMs: 0, coverage: 1, durationSec: 30, playedTempo: 100, targetTempo: 100, speed: 1 }).acc

  it('a level whose best run is exactly nine tenths is mastered, though its sum comes out a digit under', () => {
    // 13 clean notes, 4 only just and 1 not, of 18; and 9 clean with 9 only just.
    expect(best(13, 4, 18)).toBeLessThan(0.9)
    expect(best(9, 9, 18)).toBeLessThan(0.9)
    expect(songMilestone('Demo', item(0.8), item(best(13, 4, 18)), NOW)).toMatchObject({ key: 'song:3:1', title: 'Demo · Level 2 mastered', detail: 'You reached 90% accuracy on level 2.' })
    expect(songMilestone('Demo', null, item(best(9, 9, 18)), NOW)?.key).toBe('song:3:1')
    expect(songMilestone('Hot Cross Buns', item(0.8), item(best(13, 4, 18)), NOW, 'voice')?.key).toBe('song:3:1')
    // One of the notes that only just counted is missed instead: really under the mark.
    expect(songMilestone('Demo', item(0.8), item(best(13, 3, 18)), NOW)).toBeNull()
  })

  it('a best that is no number announces nothing', () => {
    expect(songMilestone('Demo', item(0.5), item(Number.NaN), NOW)).toBeNull()
    expect(songMilestone('Demo', null, item(Number.NaN), NOW, 'voice')).toBeNull()
    // And it was not "mastered then": the first real best at nine tenths is announced.
    expect(songMilestone('Demo', item(Number.NaN), item(0.95), NOW)?.key).toBe('song:3:1')
  })

  it('and is not announced again: a best that stood at nine tenths in that way was mastered then', () => {
    expect(songMilestone('Demo', item(best(13, 4, 18)), item(0.95), NOW)).toBeNull()
    expect(songMilestone('Demo', item(best(9, 9, 18)), item(1), NOW, 'voice')).toBeNull()
  })

  it('for every mix of perfect, good and missed notes up to 200 a level is mastered exactly when 10 x perfects + 8 x goods reach 9 x notes', () => {
    const off: string[] = []
    for (let total = 1; total <= 200; total++) {
      for (let goods = 0; goods <= total; goods++) {
        for (let perfects = 0; perfects + goods <= total; perfects++) {
          const inWholeNumbers = 10 * perfects + 8 * goods >= 9 * total
          const reached = item(best(perfects, goods, total))
          // Reached from below it is announced; and a level that stood there before is not announced by a better run.
          const announced = songMilestone('Demo', item(0.5), reached, NOW) !== null
          const again = songMilestone('Demo', reached, item(1), NOW) !== null
          if ((announced !== inWholeNumbers || again === inWholeNumbers) && off.length < 5) off.push(`${perfects}+${goods}/${total}`)
        }
      }
    }
    expect(off).toEqual([])
  })
})

describe('testMilestone', () => {
  const attempt = {} as Attempt
  function record(passed: boolean[]): TestRecord {
    return {
      at: NOW,
      type: 'checkpoint',
      tasks: [],
      results: passed.map((p, i) => ({ taskId: `t${i}`, attempt, passed: p })),
      report: { headline: '', lines: [], ratingDeltas: {}, nextFocus: [] },
    }
  }
  it('fires when every task passed', () => {
    const m = testMilestone(record([true, true]), NOW)
    expect(m?.key).toBe('test:checkpoint:2026-11-08')
    expect(m?.title).toBe('Checkpoint test passed')
  })
  it('is null with a failure or no results', () => {
    expect(testMilestone(record([true, false]), NOW)).toBeNull()
    expect(testMilestone(record([]), NOW)).toBeNull()
  })
  it('reads for the guitar as it always did, named or not', () => {
    const m = testMilestone(record([true, true]), NOW)
    expect(m).toEqual({ at: NOW, type: 'test', title: 'Checkpoint test passed', detail: 'You passed all 2 tasks.', value: 2, key: 'test:checkpoint:2026-11-08' })
    expect(testMilestone(record([true, true]), NOW, 'guitar')).toEqual(m)
    expect(testMilestone(record([true]), NOW)?.detail).toBe('You passed all 1 tasks.')
  })
  it('tells a singer that the weekly check went well: other words, the same key, kind and count', () => {
    // The report beside it says "Check: 2 of 2 done well", so "Checkpoint test passed" would be the guitar talking.
    const sung = testMilestone(record([true, true]), NOW, 'voice')
    expect(sung).toEqual({ ...testMilestone(record([true, true]), NOW), title: 'Your weekly check went well', detail: 'You did all 2 tasks well.' })
    // A check of one task does not say "all 1 tasks".
    expect(testMilestone(record([true]), NOW, 'voice')).toMatchObject({ detail: 'You did its one task well.', value: 1 })
    for (const passed of [[true], [true, true], [true, true, true]]) {
      const m = testMilestone(record(passed), NOW, 'voice')
      expect(`${m?.title} ${m?.detail}`).not.toMatch(/\b(checkpoint|test|passed|play\w*|guitar|wrong|fail\w*)\b/i)
    }
    // When there is nothing to announce there is nothing for a singer either.
    expect(testMilestone(record([true, false]), NOW, 'voice')).toBeNull()
    expect(testMilestone(record([]), NOW, 'voice')).toBeNull()
  })
})

describe('milestoneStore', () => {
  beforeEach(async () => {
    await db.milestones.clear()
  })
  it('dedupes by key across calls', async () => {
    const m = streakMilestone(0, 3, NOW)!
    const first = await recordMilestones([m, m])
    expect(first).toHaveLength(1)
    expect(first[0].id).toBeDefined()
    const second = await recordMilestones([m, { ...m, at: NOW + 1 }, streakMilestone(3, 7, NOW + 2)!])
    expect(second.map((x) => x.key)).toEqual(['streak:7'])
    expect(await db.milestones.count()).toBe(2)
  })
  it('lists newest first and filters since', async () => {
    await recordMilestones([streakMilestone(0, 3, 100)!, streakMilestone(3, 7, 200)!])
    expect((await listMilestones()).map((m) => m.key)).toEqual(['streak:7', 'streak:3'])
    expect((await listMilestones(1)).length).toBe(1)
    expect((await milestonesSince(100)).map((m) => m.key)).toEqual(['streak:7'])
  })
})

describe('guitar: every milestone reads as it did before singing', () => {
  it('the same record, word for word, for each kind', () => {
    expect(bandMilestone(skill, state(45), state(52), NOW)).toEqual({
      at: NOW,
      type: 'band',
      skillId: 'x.skill',
      title: 'Test skill: Developing',
      detail: 'Your Test skill rating reached 52, now developing.',
      value: 2,
      key: 'band:x.skill:2',
    })
    expect(tempoMilestone(skill, state(50, 78), state(50, 82), NOW)).toEqual({
      at: NOW,
      type: 'tempo',
      skillId: 'x.skill',
      title: 'Test skill clean at 80 bpm',
      detail: 'You played Test skill cleanly at 80 bpm.',
      value: 80,
      key: 'tempo:x.skill:80',
    })
    expect(songMilestone('Demo', item(0.8), item(0.92), NOW)).toEqual({
      at: NOW,
      type: 'song',
      songId: 3,
      title: 'Demo · Level 2 mastered',
      detail: 'You reached 92% accuracy on level 2.',
      value: 1,
      key: 'song:3:1',
    })
    expect(streakMilestone(6, 7, NOW)).toEqual({ at: NOW, type: 'streak', title: '7-day streak', detail: 'You have practised 7 days in a row.', value: 7, key: 'streak:7' })
    const b: SkillDef = { ...skill, id: 'b', name: 'B', prerequisites: ['a'] }
    expect(unlockMilestones([{ ...skill, id: 'a', name: 'A' }, b], { a: 50 }, { a: 65 }, NOW)).toEqual([
      { at: NOW, type: 'unlock', skillId: 'b', title: 'B unlocked', detail: 'Everything B builds on is solid now, so it can appear in your practice.', key: 'unlock:b' },
    ])
    // Naming the guitar changes nothing, and no record carries a field it did not carry.
    expect(bandMilestone(skill, state(45), state(52), NOW, 'guitar')).toEqual(bandMilestone(skill, state(45), state(52), NOW))
    expect(tempoMilestone(skill, state(50, 78), state(50, 82), NOW, 'guitar')).toEqual(tempoMilestone(skill, state(50, 78), state(50, 82), NOW))
    expect(songMilestone('Demo', item(0.8), item(0.92), NOW, 'guitar')).toEqual(songMilestone('Demo', item(0.8), item(0.92), NOW))
    expect(skillMilestones(skill, state(45, 58), state(52, 62), NOW, 'guitar')).toEqual(skillMilestones(skill, state(45, 58), state(52, 62), NOW))
  })
})

describe('step milestones (skills that climb a ladder of steps at one tempo)', () => {
  // A stand-in for "Hold a note steady": one tempo, three steps.
  const hold: SkillDef = {
    ...skill,
    id: 'voice.pitch.hold',
    name: 'Hold a note steady',
    refTempo: 60,
    startTempo: 60,
    targetTempo: 60,
    minTempo: 60,
    steps: ['4 beats', '6 beats', '8 beats'].map((label, i) => ({ label, params: {}, bonus: 8 * i })),
  }
  const on = (step: number | undefined, rating = 50, tempoCeiling = 60): SkillState => ({ ...state(rating, tempoCeiling), skillId: hold.id, ...(step === undefined ? {} : { step }) })

  it('a step reached is a milestone named after the step, stored once under a key of its own', () => {
    const m = stepMilestone(hold, on(0), on(1), NOW)
    expect(m).toMatchObject({ at: NOW, type: 'tempo', skillId: 'voice.pitch.hold', title: 'Hold a note steady: 6 beats', value: 1, key: 'step:voice.pitch.hold:1' })
    expect(m?.detail).toContain('6 beats')
    // From a state that has no step yet, and from no state at all.
    expect(stepMilestone(hold, on(undefined), on(2), NOW)?.key).toBe('step:voice.pitch.hold:2')
    expect(stepMilestone(hold, null, on(1), NOW)?.title).toBe('Hold a note steady: 6 beats')
  })

  it('is null when the step stays, falls, or was never set, and for a skill without steps', () => {
    expect(stepMilestone(hold, on(1), on(1), NOW)).toBeNull()
    expect(stepMilestone(hold, on(2), on(1), NOW)).toBeNull()
    expect(stepMilestone(hold, null, on(undefined), NOW)).toBeNull()
    expect(stepMilestone(hold, on(undefined), on(0), NOW)).toBeNull()
    expect(stepMilestone(skill, state(50), { ...state(50), step: 1 }, NOW)).toBeNull()
    // A step stored past the end of the ladder names the last step, not nothing.
    expect(stepMilestone(hold, on(1), on(7), NOW)).toMatchObject({ title: 'Hold a note steady: 8 beats', value: 2, key: 'step:voice.pitch.hold:2' })
  })

  it('a step skill gets no "clean at N bpm" milestone, whatever its tempo ceiling does', () => {
    expect(tempoMilestone(hold, on(0, 50, 0), on(0, 50, 60), NOW)).toBeNull()
    expect(tempoMilestone(hold, on(0, 50, 0), on(0, 50, 60), NOW, 'voice')).toBeNull()
    expect(skillMilestones(hold, on(0, 45, 0), on(1, 52, 60), NOW).map((m) => m.key)).toEqual(['band:voice.pitch.hold:2', 'step:voice.pitch.hold:1'])
    // The same change on a skill with a tempo to gain still says so.
    expect(skillMilestones(skill, state(45, 0), state(52, 60), NOW).map((m) => m.key)).toEqual(['band:x.skill:2', 'tempo:x.skill:60'])
  })
})

describe('milestones in the words of a singer', () => {
  const steps: SkillDef = { ...skill, id: 'voice.pitch.steps', name: 'Step up and down', startTempo: 60, targetTempo: 88, minTempo: 54 }
  const hold: SkillDef = { ...skill, id: 'voice.pitch.hold', name: 'Hold a note steady', startTempo: 60, targetTempo: 60, steps: ['4 beats', '6 beats'].map((label, i) => ({ label, params: {}, bonus: 8 * i })) }
  const sung = [
    bandMilestone(steps, state(45), state(52), NOW, 'voice'),
    bandMilestone(hold, state(70), state(91), NOW, 'voice'),
    tempoMilestone(steps, state(50, 68), state(50, 72), NOW, 'voice'),
    stepMilestone(hold, { ...state(50), step: 0 }, { ...state(50), step: 1 }, NOW),
    songMilestone('Hot Cross Buns', item(0.8), item(0.92), NOW, 'voice'),
    ...skillMilestones(steps, state(45, 58), state(52, 62), NOW, 'voice'),
    ...skillMilestones(hold, { ...state(45), step: 0 }, { ...state(52), step: 1 }, NOW, 'voice'),
  ]

  it('nothing is "played", nothing is a rating, a percentage or a tempo in numbers, and no level of a song is called by a number', () => {
    expect(sung.every((m) => m !== null)).toBe(true)
    expect(sung).toHaveLength(9)
    for (const m of sung) {
      const text = `${m!.title} ${m!.detail}`
      expect(text).not.toMatch(/\b(play|played|playing|guitar|strings?|rating|accuracy|wrong|failed|louder|bpm|faster|level \d)\b|%/i)
    }
  })

  it('a quicker tempo is told without its number: "clean, and a little quicker", and the first clean tempo as "sung cleanly"', () => {
    // It used to read "Step up and down clean at 70 bpm": a number the singing side keeps off every other screen.
    expect(tempoMilestone(steps, state(50, 68), state(50, 72), NOW, 'voice')).toMatchObject({ title: 'Step up and down: clean, and a little quicker', detail: 'You sang Step up and down cleanly, a little quicker than before.', value: 70, key: 'tempo:voice.pitch.steps:70' })
    // The first one has no "before" to be quicker than.
    expect(tempoMilestone(steps, null, state(50, 60), NOW, 'voice')).toMatchObject({ title: 'Step up and down: sung cleanly', detail: 'You sang Step up and down cleanly.', value: 60 })
    expect(tempoMilestone(steps, state(50, 48), state(50, 63), NOW, 'voice')?.title).toBe('Step up and down: sung cleanly')
    // The guitar's reads as it always did.
    expect(tempoMilestone(steps, state(50, 68), state(50, 72), NOW)).toMatchObject({ title: 'Step up and down clean at 70 bpm', detail: 'You played Step up and down cleanly at 70 bpm.' })
  })

  it('names a stage the way the skill map names it in plain words: one table for both', () => {
    // The map says New, Learning, Solid, Strong, Mastered. A milestone used to say "Developing" where the
    // map said "Solid", and "Solid" one stage later, where the map said "Strong".
    expect(PLAIN_STAGE_NAMES).toEqual({ new: 'New', learning: 'Learning', developing: 'Solid', solid: 'Strong', mastered: 'Mastered' })
    const reached = (from: number, to: number) => bandMilestone(steps, state(from), state(to), NOW, 'voice')
    expect(reached(10, 25)).toMatchObject({ title: 'Step up and down: Learning', detail: 'You have moved up to learning in Step up and down.', value: 1 })
    expect(reached(45, 52)).toMatchObject({ title: 'Step up and down: Solid', detail: 'You have moved up to solid in Step up and down.', value: 2 })
    expect(reached(70, 76)).toMatchObject({ title: 'Step up and down: Strong', detail: 'You have moved up to strong in Step up and down.', value: 3 })
    expect(reached(85, 91)).toMatchObject({ title: 'Step up and down: Mastered', detail: 'You have moved up to mastered in Step up and down.', value: 4 })
    // Every stage a milestone can name is in the table, under the name of its band.
    for (const { band } of BAND_THRESHOLDS) expect(PLAIN_STAGE_NAMES[band], band).toMatch(/^[A-Z][a-z]+$/)
    // The guitar's milestone keeps the names it has always had.
    expect(bandMilestone(steps, state(45), state(52), NOW)).toMatchObject({ title: 'Step up and down: Developing' })
    expect(bandMilestone(steps, state(70), state(76), NOW)).toMatchObject({ title: 'Step up and down: Solid' })
  })

  it('does not call what a skill builds on "solid": for a singer that word is the name of an earlier stage', () => {
    // A skill opens when everything under it is rated 60, which the skill map shows a singer as "Strong".
    // "Everything … builds on is solid now" named the stage before it, the one the map calls "Solid".
    const match: SkillDef = { ...skill, id: 'voice.pitch.match', name: 'Match a note', tier: 0 }
    const holding: SkillDef = { ...hold, prerequisites: ['voice.pitch.match'] }
    const opened = unlockMilestones([match, holding], { 'voice.pitch.match': 50 }, { 'voice.pitch.match': 65 }, NOW, {}, 'voice')
    expect(opened).toEqual([
      { at: NOW, type: 'unlock', skillId: 'voice.pitch.hold', title: 'Hold a note steady unlocked', detail: 'Everything Hold a note steady builds on is in place now, so it can appear in your practice.', key: 'unlock:voice.pitch.hold' },
    ])
    const names = Object.values(PLAIN_STAGE_NAMES).map((name) => name.toLowerCase())
    for (const word of opened[0].detail.toLowerCase().split(/\W+/)) expect(names, word).not.toContain(word)
    // A skill that opened because it was rated by itself has no such sentence, for either instrument.
    const shown = unlockMilestones([match, holding], { 'voice.pitch.match': 30, 'voice.pitch.hold': 40 }, { 'voice.pitch.match': 30, 'voice.pitch.hold': 66 }, NOW, {}, 'voice')
    expect(shown[0].detail).toBe('You are ready for Hold a note steady, so it can appear in your practice.')
    // The guitar's sentence is the one it always was, with or without the instrument named.
    for (const guitar of [unlockMilestones([match, holding], { 'voice.pitch.match': 50 }, { 'voice.pitch.match': 65 }, NOW), unlockMilestones([match, holding], { 'voice.pitch.match': 50 }, { 'voice.pitch.match': 65 }, NOW, {}, 'guitar')]) {
      expect(guitar[0].detail).toBe('Everything Hold a note steady builds on is solid now, so it can appear in your practice.')
      expect({ ...guitar[0], detail: '' }).toEqual({ ...opened[0], detail: '' })
    }
  })

  it('names a level of a song the way the song page and the block title do', () => {
    // The stored level 1 is "Echo two lines". It used to be "Hot Cross Buns · Level 2 mastered".
    expect(songMilestone('Hot Cross Buns', item(0.8), item(0.92), NOW, 'voice')).toMatchObject({ title: 'Hot Cross Buns: "Echo two lines" done well', detail: 'You sang nearly every note of "Echo two lines" in tune.', key: 'song:3:1', value: 1 })
    expect(songMilestone('Hot Cross Buns', { ...item(0.8), level: 2 }, { ...item(0.92), level: 2 }, NOW, 'voice')?.title).toBe('Hot Cross Buns: "Whole tune" done well')
    // A level that is no level of a song to sing keeps its number, never "undefined".
    expect(songMilestone('Hot Cross Buns', { ...item(0.8), level: 9 }, { ...item(0.92), level: 9 }, NOW, 'voice')?.title).toBe('Hot Cross Buns: level 10 done well')
    expect(songMilestone('Hot Cross Buns', item(0.8), item(0.92), NOW)).toMatchObject({ title: 'Hot Cross Buns · Level 2 mastered' })
  })

  it('only the words change: keys, kinds and values are those of the guitar record, and nothing else is added', () => {
    const pairs = [
      [bandMilestone(steps, state(45), state(52), NOW, 'voice'), bandMilestone(steps, state(45), state(52), NOW)],
      [tempoMilestone(steps, state(50, 68), state(50, 72), NOW, 'voice'), tempoMilestone(steps, state(50, 68), state(50, 72), NOW)],
      [songMilestone('Hot Cross Buns', item(0.8), item(0.92), NOW, 'voice'), songMilestone('Hot Cross Buns', item(0.8), item(0.92), NOW)],
    ]
    for (const [voice, guitar] of pairs) {
      expect({ ...voice, title: '', detail: '' }).toEqual({ ...guitar, title: '', detail: '' })
      expect(voice!.detail).not.toBe(guitar!.detail)
    }
  })
})
