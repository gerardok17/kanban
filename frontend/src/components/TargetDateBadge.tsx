'use client'

import clsx from 'clsx'
import { useLanguage, useTexts } from '@/i18n'
import { formatTargetDate, targetDateStatus, type TargetDateStatus } from '@/lib/dates'

type TargetDateBadgeProps = {
  // "YYYY-MM-DD".
  targetDate: string
  // A finished card is never late: show the date without its status color.
  finished?: boolean
  className?: string
}

const STATUS_STYLES: Record<TargetDateStatus, string> = {
  overdue: 'border-[var(--accent-red)] bg-[var(--accent-red)] text-white',
  soon: 'border-[var(--accent-yellow)] bg-[var(--accent-yellow)] text-[#032147]',
  upcoming: 'border-black/10 text-[var(--gray-text)]',
}

// A card's target date: red once it has passed, yellow today and tomorrow,
// plain before that. Outlined with a calendar, so it never reads as a label.
export const TargetDateBadge = ({ targetDate, finished = false, className }: TargetDateBadgeProps) => {
  const t = useTexts()
  const status = finished ? 'upcoming' : targetDateStatus(targetDate)
  const label = formatTargetDate(targetDate, useLanguage())
  const word = { overdue: t.card.overdue, soon: t.card.dueSoon, upcoming: '' }[status]
  return (
    <span
      className={clsx(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-xs font-semibold whitespace-nowrap',
        STATUS_STYLES[status],
        className,
      )}
      title={`${t.card.targetDate}: ${label}${word ? ` (${word})` : ''}`}
      data-status={status}
    >
      <svg
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth='2'
        strokeLinecap='round'
        strokeLinejoin='round'
        className='h-3.5 w-3.5'
        aria-hidden='true'
      >
        <rect x='3' y='4' width='18' height='18' rx='2' />
        <path d='M16 2v4M8 2v4M3 10h18' />
      </svg>
      {/* Screen readers hear "Target date Dec 24th, overdue"; the color alone says nothing to them. */}
      <span className='sr-only'>{t.card.targetDate} </span>
      {label}
      {word ? <span className='sr-only'>, {word}</span> : null}
    </span>
  )
}
