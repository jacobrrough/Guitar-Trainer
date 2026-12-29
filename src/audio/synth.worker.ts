/// <reference lib="webworker" />
import type { Chart } from '../chart/types'
// The tracks of a song to sing. Never `render.ts` of the same folder: it imports `guitar.ts`, this
// worker's own client, and the bundler refuses that ("Circular worker imports detected").
import { renderSungTracks, type SungJob } from '../songs/vocal/tracks'
import type { SampleBank } from './instrument/bank'
import { renderChartBacking, renderGuitarNote, type BackingOptions } from './synth'

/** Renders guitar audio off the main thread; see `guitar.ts`. The sample bank arrives once and stays here. */
type Request =
  | { type: 'bank'; bank: SampleBank }
  | { type: 'chart'; id: number; chart: Chart; options?: Omit<BackingOptions, 'bank'> }
  | { type: 'note'; id: number; midi: number; seconds: number; sampleRate: number }
  | { type: 'sung'; id: number; job: SungJob }

let bank: SampleBank | null = null
const post = (message: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer)

/**
 * Both tracks of a song to sing, as two WAV files. They go back as their bytes, handed over and not
 * copied, like the samples of the other answers; the page makes its files from them.
 */
async function answerSung(id: number, job: SungJob): Promise<void> {
  try {
    const tracks = renderSungTracks(job, bank)
    const [audio, guide] = await Promise.all([tracks.audio.arrayBuffer(), tracks.guide.arrayBuffer()])
    post({ id, sung: { audio, guide, type: tracks.audio.type } }, [audio, guide])
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err) })
  }
}

self.onmessage = (e: MessageEvent<Request>) => {
  const msg = e.data
  if (msg.type === 'bank') {
    bank = msg.bank
    return
  }
  if (msg.type === 'sung') {
    void answerSung(msg.id, msg.job)
    return
  }
  try {
    const samples = msg.type === 'chart' ? renderChartBacking(msg.chart, { ...msg.options, bank }) : renderGuitarNote(bank, msg.midi, msg.seconds, msg.sampleRate)
    post({ id: msg.id, samples }, [samples.buffer])
  } catch (err) {
    post({ id: msg.id, error: err instanceof Error ? err.message : String(err) })
  }
}
