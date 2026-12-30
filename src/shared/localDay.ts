// Dates as this Mac's own calendar has them (#634). toISOString() gives London's date: in the evening in New York that is already tomorrow, so
// "Last 7 days" ended a day late and began a day late, and a ZIP made after dinner was named for the next day.

const two = (n: number): string => String(n).padStart(2, '0')

/** The day on this Mac's calendar, as YYYY-MM-DD. */
export function localDay(when: Date | number = new Date()): string {
  const d = typeof when === 'number' ? new Date(when) : when
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export type DatePreset = 'last7' | 'last30' | 'thisYear' | 'lastYear'

/** The first and last day of a quick range. Today counts as one of the days: "Last 7 days" is today and the six before it. */
export function presetDays(preset: DatePreset, now: Date = new Date()): { min: string; max: string } {
  const back = (days: number): string => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days))   // by the calendar, so a clock change never loses a day
  const y = now.getFullYear()
  switch (preset) {
    case 'last7': return { min: back(6), max: back(0) }
    case 'last30': return { min: back(29), max: back(0) }
    case 'thisYear': return { min: `${y}-01-01`, max: back(0) }
    case 'lastYear': return { min: `${y - 1}-01-01`, max: `${y - 1}-12-31` }
  }
}
