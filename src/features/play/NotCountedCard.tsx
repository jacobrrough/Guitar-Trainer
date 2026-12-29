import type { ReactNode } from 'react'
import { Button } from '../../components/ui'
import type { InstrumentId } from '../../training/types'
import { notCountedCopy, type RunVerdict } from './runVerdict'

/**
 * A card over the player, in the middle of the lane area. The card is centred by its own margins, not
 * by the box around it: a card taller than the box then starts at the top and can be scrolled. Centred
 * by the box (`items-center`), it sticks out equally above and below, and what is above can never be
 * scrolled to. On a phone held sideways the lane area is some 210 to 230 px high and a lesson's result
 * card 302: the first line of the result was cut in half, with no way to reach it.
 *
 * The block runner's cards are built the same way (BlockRunner.tsx). Where the card fits, it sits
 * exactly where the box used to centre it.
 */
export function PlayerOverlay({ testId, verdict, children }: { testId: string; verdict?: string; children?: ReactNode }) {
  return (
    <div className="absolute inset-0 flex overflow-y-auto bg-bg/85 p-4" data-testid={testId} data-verdict={verdict}>
      <div className="m-auto w-full max-w-md rounded-2xl border border-line bg-panel p-5 text-center shadow-xl sm:p-6">{children}</div>
    </div>
  )
}

/**
 * Shown over the player instead of a result when a run cannot count (see `runVerdict`). The words are
 * the guitar's unless the screen says the run was sung (`instrument="voice"`).
 */
export function NotCountedCard({
  verdict,
  onRetry,
  instrument = 'guitar',
  children,
}: {
  verdict: Exclude<RunVerdict, 'counted'>
  onRetry: () => void
  instrument?: InstrumentId
  children?: ReactNode
}) {
  const copy = notCountedCopy(verdict, instrument)
  return (
    <PlayerOverlay testId="no-score" verdict={verdict}>
      <h2 className="text-lg font-semibold">{copy.title}</h2>
      <p className="mt-2 text-sm text-muted">{copy.body}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={onRetry} data-testid="no-score-retry">
          Try again
        </Button>
        {children}
      </div>
    </PlayerOverlay>
  )
}
