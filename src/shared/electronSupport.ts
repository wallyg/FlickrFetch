// When the Electron that FlickrFetch is built on stops getting security fixes (#419). Electron ships a new major about every 8 weeks and patches
// only the newest three, so each major is covered for about six months. The end dates come from Electron's published schedule
// (releases.electronjs.org/schedule, read 6 Dec 2026; Electron marks them tentative). An Electron upgrade must add its major here: a test checks it.

export const ELECTRON_END_OF_SUPPORT: Record<number, string> = {
  43: '2027-01-05',
  44: '2027-03-02',
  45: '2027-04-27',
  46: '2027-06-22',
  47: '2027-08-17'
}
export const SOON_DAYS = 42   // six weeks before the end, App health starts saying so

export type SupportState = 'ok' | 'soon' | 'ended' | 'unknown'
export interface ElectronSupport { major: number; until?: Date; state: SupportState }

/** Where `version` (such as "45.4.1") stands on `today`. Dates are read as local days, not UTC. */
export function electronSupport(version: string, today: Date): ElectronSupport {
  const major = Number(String(version).split('.')[0])
  const end = ELECTRON_END_OF_SUPPORT[major]
  if (!end) return { major, state: 'unknown' }
  const [y, m, d] = end.split('-').map(Number)
  const until = new Date(y, m - 1, d)
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const daysLeft = Math.round((until.getTime() - day.getTime()) / 86_400_000)
  return { major, until, state: daysLeft <= 0 ? 'ended' : daysLeft <= SOON_DAYS ? 'soon' : 'ok' }
}

/** The line App health shows. */
export function electronSupportLine(s: ElectronSupport): string {
  const when = s.until?.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const day = s.until?.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  if (s.state === 'ok') return `Built on Electron ${s.major}. Security fixes until about ${when}.`
  if (s.state === 'soon') return `Built on Electron ${s.major}. Security fixes end about ${day}: time to upgrade.`
  if (s.state === 'ended') return `Built on Electron ${s.major}, which no longer gets security fixes. Time to upgrade.`
  return `Built on Electron ${s.major}. Its support end date is not in the app's list yet.`
}
