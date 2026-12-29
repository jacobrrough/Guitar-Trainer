/**
 * Singing is released: every device has both instruments. Every door into the singing side (the
 * instrument switch, the voice routes, the voice set-up) still asks `voiceEnabled()` first, so setting
 * this back to false takes the whole side out of sight again, as it was while it was being built.
 */
export const VOICE_RELEASED = true

/**
 * Before the release a device could look at the singing side by storing '1' under this key. It no
 * longer decides that. What it still shows is the hidden check page (`voicePreviewKey`).
 */
const PREVIEW_KEY = 'gt.voice'

export function voiceEnabled(): boolean {
  if (VOICE_RELEASED) return true
  try {
    return localStorage.getItem(PREVIEW_KEY) === '1'
  } catch {
    // No storage (private mode, or no browser at all): no preview.
    return false
  }
}

/**
 * Whether this device stored the preview key, released or not. What is only ever for checking (the
 * hidden page /voice-check) asks this and not `voiceEnabled()`, so the release does not open it to everybody.
 */
export function voicePreviewKey(): boolean {
  try {
    return localStorage.getItem(PREVIEW_KEY) === '1'
  } catch {
    return false
  }
}
