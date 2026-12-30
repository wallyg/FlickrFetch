import { dbGeneration } from './database'

// One "we're leaving" flag (Vera, 3.44 rule 13; 3.47 rule 17): set at the start of a sign-out, a restore, a quit or removing the data, for the account that is
// open. While it's set nothing new starts: no queued edit, no library update, and Refresh does nothing. Its own file, so every engine can read it.
let leaving = -1
export const isLeaving = (): boolean => leaving === dbGeneration()
export const startLeaving = (): void => { leaving = dbGeneration() }
/** It didn't happen after all. */
export const stayHere = (): void => { leaving = -1 }
