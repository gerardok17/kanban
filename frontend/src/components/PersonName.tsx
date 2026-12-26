'use client'

import { useTexts } from '@/i18n'
import { displayName } from '@/lib/people'

type PersonNameProps = {
  // Null once that user is deleted.
  email: string | null | undefined
  nickname?: string | null
  className?: string
}

// A person's nickname (or the start of their email), with the full email on hover.
export const PersonName = ({ email, nickname, className }: PersonNameProps) => {
  const t = useTexts()
  return email ? (
    <span title={email} className={className}>
      {displayName(email, nickname)}
    </span>
  ) : (
    <>{t.common.deletedUser}</>
  )
}
