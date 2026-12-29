import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChartNote } from '../../chart/types'
import { HighwayRenderer, isSparse, judgementColor, laneIndex, laneLabel, pillLabel, type HighwayState } from './Highway'
import { GUITAR_LABELS, judgementFlash } from './playerLabels'

const STD = [40, 45, 50, 55, 59, 64]
const note = (time: number, chordId = time): ChartNote =>
  ({ id: time * 100, time, duration: 0.2, string: 0, fret: 0, midi: 40, chordId }) as ChartNote

describe('highway helpers', () => {
  it('maps lanes by handedness', () => {
    expect(laneIndex(0, 6, 'right')).toBe(5)
    expect(laneIndex(5, 6, 'right')).toBe(0)
    expect(laneIndex(0, 6, 'left')).toBe(0)
    expect(laneIndex(5, 6, 'left')).toBe(5)
  })
  it('labels lanes', () => {
    expect(laneLabel(0, STD)).toBe('6 E')
    expect(laneLabel(1, STD)).toBe('5 A')
    expect(laneLabel(5, STD)).toBe('1 E')
  })
  it('labels pills', () => {
    const n = { fret: 3, midi: 43, tech: undefined }
    expect(pillLabel(n, { showNoteNames: false })).toBe('3')
    expect(pillLabel(n, { showNoteNames: true })).toBe('G')
    expect(pillLabel({ ...n, tech: { dead: true } }, { showNoteNames: false })).toBe('X')
  })
  it('detects sparse charts', () => {
    expect(isSparse([note(0), note(0.5), note(1), note(1.5)], 0, 10)).toBe(true)
    expect(isSparse([note(0), note(0.25), note(0.5)], 0, 10)).toBe(false)
    expect(isSparse([note(0, 1), { ...note(0, 1), string: 1 }, note(0.5)], 0, 10)).toBe(true)
  })
})

/**
 * The word that flashes by the hit line. Its colour used to be chosen by comparing the word itself
 * ('Perfect!', 'Good'), so a reworded label turned every word red without a test noticing.
 */
describe('highway: the word for a note that was just judged', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is coloured by what the note was: green for perfect, yellow for good, red for a miss', () => {
    expect(judgementColor('perfect')).toBe('#86efac')
    expect(judgementColor('good')).toBe('#fde68a')
    expect(judgementColor('miss')).toBe('#fca5a5')
  })

  /** A 2D context that takes any call, and remembers each written text with the colour it was written in. */
  function drawnWords(lastJudgement: HighwayState['lastJudgement']): Array<{ text: string; color: unknown }> {
    vi.stubGlobal('window', { devicePixelRatio: 1 })
    const words: Array<{ text: string; color: unknown }> = []
    const state: Record<string, unknown> = {}
    const ctx = new Proxy(state, {
      get(target, prop) {
        if (typeof prop !== 'string') return undefined
        if (prop in target) return target[prop]
        if (prop === 'createLinearGradient') return () => ({ addColorStop() {} })
        if (prop === 'fillText') return (text: string) => words.push({ text, color: target.fillStyle })
        return () => {}
      },
      set(target, prop, value) {
        if (typeof prop === 'string') target[prop] = value
        return true
      },
    })
    const canvas = { width: 0, height: 0, getContext: () => ctx, getBoundingClientRect: () => ({ width: 800, height: 420 }) } as unknown as HTMLCanvasElement
    const renderer = new HighwayRenderer(canvas)
    renderer.resize()
    renderer.draw({
      songTime: 2,
      duration: 10,
      notes: [],
      statusOf: () => undefined,
      beats: [],
      tuning: STD,
      capo: 0,
      detectedMidi: null,
      detectedMatches: false,
      hud: { score: 0, streak: 0, maxStreak: 0, multiplier: 1, perfects: 0, goods: 0, misses: 0, total: 0, judged: 0, accuracy: 0 },
      lastJudgement,
      visibleSeconds: 3,
      showNoteNames: false,
      paused: false,
    })
    return words
  }

  it('a guitarist sees the three words in the colours they have always had', () => {
    for (const [kind, text, color] of [['perfect', 'Perfect!', '#86efac'], ['good', 'Good', '#fde68a'], ['miss', 'Miss', '#fca5a5']] as const) {
      const flash = judgementFlash(GUITAR_LABELS, kind, 1.9)
      expect(flash).toEqual({ kind, text, at: 1.9 })
      expect(drawnWords(flash)).toContainEqual({ text, color })
    }
  })

  it('a word keeps its colour when it is worded differently', () => {
    expect(drawnWords({ kind: 'perfect', text: 'Spot on!', at: 1.9 })).toContainEqual({ text: 'Spot on!', color: '#86efac' })
    expect(drawnWords({ kind: 'good', text: 'Close', at: 1.9 })).toContainEqual({ text: 'Close', color: '#fde68a' })
    // And the other way round: the word of one kind, handed over as another, takes that kind's colour.
    expect(drawnWords({ kind: 'miss', text: 'Perfect!', at: 1.9 })).toContainEqual({ text: 'Perfect!', color: '#fca5a5' })
  })

  it('is gone after 0.6 s', () => {
    expect(drawnWords({ kind: 'perfect', text: 'Perfect!', at: 1.3 }).map((w) => w.text)).not.toContain('Perfect!')
  })
})
