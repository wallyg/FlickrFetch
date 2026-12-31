import { getDb } from './database'
import { releaseChecks } from './checkTime'
import { onUpdateEnd, type AfterUpdate } from './tagIndex'
import { inSteps, type Steps } from './steps'
import { freshSpelling } from './titleSpelling'
import { freshTagChecks } from './tagAudit'
import { freshPrivate } from './photoHealth'
import { freshFit } from './albumFit'
import { freshAlbumNames } from './albumNames'
import { lookSlowly } from './healthPlan'
import { longEditGoing } from './longEdit'
import { logError, logLine } from './logSafe'

// After every library update, Health Check's lists are worked out again a few milliseconds at a time (#746, 3.43): the window froze for several seconds after
// each save before. The lists on screen stay as they were until every new answer is ready, then all of them change together. Only what someone has looked
// at since FlickrFetch opened is kept fresh; the rest is worked out when it is first asked for. A new update, sign-out, a restore or titles being
// fixed stop it, and the update after that starts it again.

let job: { stop: boolean } | null = null

export const freshChecks: AfterUpdate = {
  starting: () => { if (job) job.stop = true },
  due: (db, { times, onlyWords }, done, getWindow) => {
    if (job) job.stop = true
    const mine = job = { stop: false }, began = Date.now()
    const gone = (): boolean => mine.stop || getDb() !== db
    const work = function* (): Steps<(() => void)[]> {
      const ready: (() => void)[] = []
      for (const part of [freshSpelling(db, times.last_scan_at), freshTagChecks(db, times, onlyWords), freshPrivate(db, times), freshFit(db, times), freshAlbumNames(db, times)]) { const put = yield* part; if (put) ready.push(put); yield }
      return ready
    }
    const swap = (ready: (() => void)[]): void => { releaseChecks(); done(); for (const put of ready) put() }
    void (async () => {
      let ready: { value: (() => void)[] } | null
      try { ready = await inSteps(work(), () => gone() || longEditGoing('titles')) } catch (err) {
        if (gone()) return
        logError('Health Check could not be brought up to date in steps', err)
        ready = { value: [] }   // each list is then worked out when it is asked for
      }
      if (!ready || gone()) return
      swap(ready.value)
      if (ready.value.length) {
        try { await lookSlowly(gone) } catch (err) { logError('Failed to note fixed findings', err) }
        logLine(`Health Check brought up to date in ${((Date.now() - began) / 1000).toFixed(1)}s${onlyWords ? ', only titles and descriptions changed' : ''}`)
      }
      if (!gone()) getWindow()?.webContents.send('checks:ready')
    })()
  }
}
export const registerFreshChecks = (): void => onUpdateEnd(freshChecks)
