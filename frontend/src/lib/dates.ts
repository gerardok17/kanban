import type { Language } from '@/lib/languages'

const MONTHS: Record<Language, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
}

const ordinalRules = new Intl.PluralRules('en-US', { type: 'ordinal' })
const ORDINAL_SUFFIXES: Partial<Record<Intl.LDMLPluralRule, string>> = {
  one: 'st',
  two: 'nd',
  few: 'rd',
}

const pad = (value: number) => String(value).padStart(2, '0')

// "Sept 17th" or "17 sep", with the year only when it is not the current one:
// "Sept 17th, 2025" or "17 sep 2025". `month` counts from 0.
const formatDay = (language: Language, year: number, month: number, day: number, now: Date) => {
  const name = MONTHS[language][month]
  const isThisYear = year === now.getFullYear()
  if (language === 'es') {
    return `${day} ${name}${isThisYear ? '' : ` ${year}`}`
  }
  const suffix = ORDINAL_SUFFIXES[ordinalRules.select(day)] ?? 'th'
  return `${name} ${day}${suffix}${isThisYear ? '' : `, ${year}`}`
}

// "Sept 17th 09:17" or "17 sep 09:17", in the viewer's local time. The API sends
// timestamps with an explicit UTC offset, so the Date converts them.
export const formatDateTime = (iso: string, language: Language, now = new Date()) => {
  const date = new Date(iso)
  const day = formatDay(language, date.getFullYear(), date.getMonth(), date.getDate(), now)
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// A target date is a calendar day, "YYYY-MM-DD", with no time and no time zone.
// It is compared with the viewer's own local today, never with UTC, so a card
// due today is never shown as overdue just because UTC is already tomorrow.
export const localDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

// The parts are read from the string, not through Date(), which would take
// "YYYY-MM-DD" as UTC midnight and show the previous day west of Greenwich.
const dayParts = (day: string) => {
  const [year, month, date] = day.split('-').map(Number)
  return { year, month, date }
}

// "Dec 24th" or "24 dic", like the dates above.
export const formatTargetDate = (day: string, language: Language, now = new Date()) => {
  const { year, month, date } = dayParts(day)
  return formatDay(language, year, month - 1, date, now)
}

// overdue: the day has passed. soon: it is today or tomorrow. upcoming: later.
export type TargetDateStatus = 'overdue' | 'soon' | 'upcoming'

export const targetDateStatus = (day: string, now = new Date()): TargetDateStatus => {
  const today = localDay(now)
  const tomorrow = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  // ISO days compare correctly as strings.
  if (day < today) {
    return 'overdue'
  }
  return day <= tomorrow ? 'soon' : 'upcoming'
}
