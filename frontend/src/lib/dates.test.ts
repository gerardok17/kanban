import { formatDateTime, formatTargetDate, localDay, targetDateStatus } from '@/lib/dates'

// Built from local parts, so the expectations hold in any time zone.
const local = (year: number, month: number, day: number, hours = 9, minutes = 17) =>
  new Date(year, month, day, hours, minutes).toISOString()
const now = new Date(2026, 8, 27, 12, 0)

describe('formatDateTime', () => {
  it('writes a short month, an ordinal day, and a 24-hour time', () => {
    expect(formatDateTime(local(2026, 8, 17), 'en', now)).toBe('Sept 17th 09:17')
    expect(formatDateTime(local(2026, 0, 5, 23, 5), 'en', now)).toBe('Jan 5th 23:05')
  })

  it('adds the year only when it is not the current one', () => {
    expect(formatDateTime(local(2025, 11, 31, 22, 40), 'en', now)).toBe('Dec 31st, 2025 22:40')
  })

  it('puts the day first in Spanish', () => {
    expect(formatDateTime(local(2026, 8, 17), 'es', now)).toBe('17 sep 09:17')
    expect(formatDateTime(local(2025, 11, 31, 22, 40), 'es', now)).toBe('31 dic 2025 22:40')
    expect(formatTargetDate('2027-01-29', 'es', now)).toBe('29 ene 2027')
  })

  it('uses the right ordinal suffix', () => {
    const suffixes = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map((day) =>
      formatDateTime(local(2026, 9, day), 'en', now).split(' ')[1],
    )
    expect(suffixes).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st',
    ])
  })
})

describe('target dates', () => {
  const evening = new Date(2026, 11, 20, 23, 30)

  it('reads the local day, whatever UTC says', () => {
    expect(localDay(evening)).toBe('2026-12-20')
    expect(localDay(new Date(2027, 0, 5, 0, 10))).toBe('2027-01-05')
  })

  it('writes the day like the created line, without a time', () => {
    expect(formatTargetDate('2026-12-24', 'en', evening)).toBe('Dec 24th')
    expect(formatTargetDate('2026-09-01', 'en', evening)).toBe('Sept 1st')
    expect(formatTargetDate('2027-01-29', 'en', evening)).toBe('Jan 29th, 2027')
  })

  it('is overdue once the day has passed, soon today and tomorrow', () => {
    expect(targetDateStatus('2026-12-19', evening)).toBe('overdue')
    expect(targetDateStatus('2026-12-20', evening)).toBe('soon')
    expect(targetDateStatus('2026-12-21', evening)).toBe('soon')
    expect(targetDateStatus('2026-12-22', evening)).toBe('upcoming')
  })

  it('crosses months and years', () => {
    const newYearsEve = new Date(2026, 11, 31, 12, 0)
    expect(targetDateStatus('2027-01-01', newYearsEve)).toBe('soon')
    expect(targetDateStatus('2027-01-02', newYearsEve)).toBe('upcoming')
    expect(targetDateStatus('2026-11-30', newYearsEve)).toBe('overdue')
  })
})
