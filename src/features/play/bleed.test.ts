import { describe, expect, it } from 'vitest'
import { detectBleed, detectSteadyBleed } from './bleed'

describe('detectBleed', () => {
  const clicks = [1.0, 1.5, 2.0, 2.5]

  it('flags attacks that follow the clicks', () => {
    expect(detectBleed(clicks, [1.04, 1.55, 2.03, 2.56])).toBe(true)
    expect(detectBleed(clicks, [1.04, 1.55, 2.03])).toBe(true)
  })

  it('ignores attacks that are too late, too early or too few', () => {
    expect(detectBleed(clicks, [1.3, 1.8, 2.3, 2.8])).toBe(false)
    expect(detectBleed(clicks, [0.95, 1.45, 1.95, 2.45])).toBe(false)
    expect(detectBleed(clicks, [1.04, 2.03])).toBe(false)
    expect(detectBleed(clicks, [])).toBe(false)
    expect(detectBleed([], [1, 2, 3])).toBe(false)
  })
})

describe('detectSteadyBleed', () => {
  // The count-in of a tune at 100 beats a minute: four clicks, 0.6 s apart.
  const clicks = [1.0, 1.6, 2.2, 2.8]
  const echo = (lag: number) => clicks.map((c) => c + lag)

  it('flags a speaker however late it is: the first attack after each click comes at one lag, up to half a second', () => {
    for (const lag of [0, 0.04, 0.2, 0.25, 0.3, 0.4, 0.5]) expect(detectSteadyBleed(clicks, echo(lag)), `${lag}`).toBe(true)
    // As measured through the detector: a frame or two apart from click to click.
    expect(detectSteadyBleed(clicks, [1.251, 1.859, 2.455, 3.052])).toBe(true)
    // Two frames flagged for one click: the first of them is the click.
    expect(detectSteadyBleed(clicks, [1.25, 1.262, 1.85, 2.45, 2.462, 3.05])).toBe(true)
  })

  it('three clicks are enough: one of the four may be lost, or have something else sound before its echo', () => {
    expect(detectSteadyBleed(clicks, [1.25, 2.45, 3.05])).toBe(true)
    expect(detectSteadyBleed(clicks, [1.25, 1.7, 1.85, 2.45, 3.05])).toBe(true)
    expect(detectSteadyBleed(clicks, [1.25, 3.05])).toBe(false)
    expect(detectSteadyBleed(clicks, [1.25, 1.85])).toBe(false)
  })

  it('a quick count-in whose echo arrives after the next click is steady all the same', () => {
    // 150 beats a minute, the speaker 0.45 s late: each echo is heard 0.05 s after the click that follows.
    const quick = [1.0, 1.4, 1.8, 2.2]
    expect(detectSteadyBleed(quick, quick.map((c) => c + 0.45))).toBe(true)
  })

  it('the limit: an echo that arrives just as the next click is played falls now before it, now after it, and may not read as steady', () => {
    // 132 beats a minute, the clicks 0.4545 s apart, the speaker as late as that give or take a frame:
    // 0.45, 0.46, 0.45, 0.46 s. The first echo is the first sound after its own click, the second lands
    // after the click that follows and is taken for that one's: lags of 0.45, 0.005 and 0.46 s.
    const beat = 60 / 132
    const quick = [0, 1, 2, 3].map((k) => 1 + k * beat)
    expect(detectSteadyBleed(quick, quick.map((c, k) => c + (k % 2 ? 0.46 : 0.45)))).toBe(false)
    // A frame or two clear of the next click, on either side, it is steady again.
    expect(detectSteadyBleed(quick, quick.map((c, k) => c + (k % 2 ? 0.43 : 0.42)))).toBe(true)
    expect(detectSteadyBleed(quick, quick.map((c, k) => c + (k % 2 ? 0.49 : 0.48)))).toBe(true)
  })

  it('someone who counts along comes in a moment ahead of each click: out of reach at the tempo of an exercise, and not at a quick one', () => {
    // At 60 beats a minute, 50 ms ahead of a click is 0.95 s after the one before: later than any echo looked for.
    const slow = [1, 2, 3, 4]
    expect(detectSteadyBleed(slow, slow.map((c) => c + 0.95))).toBe(false)
    // The limit: at 120 the same habit is 0.45 s after each click, which is where a late speaker is.
    const quick = [1, 1.5, 2, 2.5]
    expect(detectSteadyBleed(quick, quick.map((c) => c + 0.45))).toBe(true)
  })

  it('sounds that follow the clicks at different lags are a person, not a speaker', () => {
    // Claps: 0.31, 0.12, 0.44 and 0.15 s after the clicks.
    expect(detectSteadyBleed(clicks, [1.31, 1.72, 2.64, 2.95])).toBe(false)
    // Two of them agree, and a third nearly: 40 ms apart is not one lag.
    expect(detectSteadyBleed(clicks, [1.3, 1.9, 2.54, 2.95])).toBe(false)
    // Three that agree to within 30 ms are.
    expect(detectSteadyBleed(clicks, [1.3, 1.9, 2.53, 2.95])).toBe(true)
    // What comes first after a click is what is looked at: a later sound at the right lag does not make it steady.
    expect(detectSteadyBleed(clicks, [1.1, 1.3, 1.75, 1.9, 2.25, 2.5])).toBe(false)
  })

  it('later than half a second after a click is not looked for, and before the click is not after it', () => {
    expect(detectSteadyBleed(clicks, echo(0.55))).toBe(false)
    expect(detectSteadyBleed([1, 2, 3, 4], [1.7, 2.7, 3.7, 4.7])).toBe(false)
    expect(detectSteadyBleed(clicks, [])).toBe(false)
    expect(detectSteadyBleed([], [1, 2, 3])).toBe(false)
  })

  it('with fewer than three clicks no lag can be called steady', () => {
    expect(detectSteadyBleed([1.0, 1.6], [1.25, 1.85])).toBe(false)
    expect(detectSteadyBleed([1.0], [1.25])).toBe(false)
  })

  it('a singer who claps, coughs or breathes at random during the count-in is not taken for a speaker', () => {
    // One to six sounds anywhere in the count-in, two thousand times over. A breath or a cough is a
    // burst: two or three frames in a row are flagged for it.
    let seed = 12345
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    const runs = 2000
    let steady = 0
    for (let r = 0; r < runs; r++) {
      const attacks: number[] = []
      const sounds = 1 + Math.floor(random() * 6)
      for (let k = 0; k < sounds; k++) {
        const at = 0.85 + random() * 2.55
        const frames = 1 + Math.floor(random() * 3)
        for (let f = 0; f < frames; f++) attacks.push(at + f * 0.0116)
      }
      attacks.sort((a, b) => a - b)
      if (detectSteadyBleed(clicks, attacks)) steady++
    }
    // Three sounds have to follow three clicks at one lag by chance: rare, where a speaker does it every time.
    expect(steady / runs).toBeLessThan(0.01)
  })

  it('is asked beside the guitar rule, which it leaves as it was: a late echo alone is not bleed there', () => {
    expect(detectBleed(clicks, echo(0.3))).toBe(false)
    expect(detectSteadyBleed(clicks, echo(0.3))).toBe(true)
  })
})
