/**
 * Speaker-bleed detection. During the count-in the app plays clicks at known
 * AudioContext times; if the microphone reports attacks right after most of
 * them, it is hearing the device's own speaker, and the run would score itself.
 */
export const BLEED_MAX_LAG_SEC = 0.15
export const BLEED_MIN_HITS = 3
/**
 * A speaker need not be the phone's own. A wireless one is a quarter of a second behind, more than
 * `BLEED_MAX_LAG_SEC`, and its lag is not known. What it has that a person does not is that the lag
 * is the same after every click: up to this late ...
 */
export const BLEED_STEADY_MAX_LAG_SEC = 0.5
/**
 * ... the lags after three clicks lying no further apart than this. A click's attack is flagged a
 * frame or two after it arrives (12 ms a frame at 44.1 kHz), so one speaker's lags are that far apart
 * and no more; three sounds a person happens to make after three clicks seldom are.
 */
export const BLEED_STEADY_SPREAD_SEC = 0.03

/** True when at least `minHits` clicks are followed within `maxLag` seconds by a microphone attack. */
export function detectBleed(clickTimes: number[], attackTimes: number[], maxLag = BLEED_MAX_LAG_SEC, minHits = BLEED_MIN_HITS): boolean {
  if (clickTimes.length === 0) return false
  let hits = 0
  for (const c of clickTimes) {
    if (attackTimes.some((a) => a >= c && a - c <= maxLag)) hits++
  }
  return hits >= Math.min(minHits, clickTimes.length)
}

/**
 * The same proof without knowing how late the speaker is: true when the first attack after each of
 * at least `minHits` clicks (and before the next click) comes at one lag, to within `spread`, no
 * later than `maxLag`. An echo later than the next click is then the first attack after that one,
 * at a lag that is steady as well.
 *
 * Two things it cannot tell, both at a quick count-in (from about 110 beats a minute), where a beat
 * is little or no longer than `maxLag`. An echo that arrives just as the next click is played falls
 * now before that click and now after it, and may not read as steady. And a person who counts along
 * comes in a moment ahead of each click, which there is one steady lag after the click before: a
 * speaker, to this. At the tempo of most of what is sung (60 to 96) neither can happen.
 *
 * Not part of `detectBleed`: the guitar side takes an attack that is late for the player's own
 * stroke, as it always has. A sung run asks both (see `VoiceTracker.ownSoundHeard`). Fewer than
 * three clicks are never enough here, whatever `minHits` says: one lag is not a steady one.
 */
export function detectSteadyBleed(
  clickTimes: number[],
  attackTimes: number[],
  spread = BLEED_STEADY_SPREAD_SEC,
  maxLag = BLEED_STEADY_MAX_LAG_SEC,
  minHits = BLEED_MIN_HITS,
): boolean {
  const need = Math.max(3, minHits)
  const clicks = [...clickTimes].sort((a, b) => a - b)
  const lags: number[] = []
  clicks.forEach((c, i) => {
    const next = clicks[i + 1] ?? Number.POSITIVE_INFINITY
    let first = Number.POSITIVE_INFINITY
    for (const a of attackTimes) if (a >= c && a < next && a < first) first = a
    if (first - c <= maxLag) lags.push(first - c)
  })
  lags.sort((a, b) => a - b)
  // Rounding must not part two lags that are `spread` apart as written.
  for (let i = 0; i + need <= lags.length; i++) if (lags[i + need - 1] - lags[i] <= spread + 1e-9) return true
  return false
}
