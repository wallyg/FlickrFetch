/** The album that many arrow presses reach in a list of `n`: 1 is the first, -1 the last, none is no album. */
export const steps = (presses: number, n: number): number => (!presses || !n ? -1 : (((presses > 0 ? presses - 1 : presses) % n) + n) % n)
