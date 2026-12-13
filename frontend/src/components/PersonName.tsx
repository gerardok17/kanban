import { displayName } from '@/lib/people'

type PersonNameProps = {
  email: string | null | undefined
  nickname?: string | null
  className?: string
}

// A person's nickname (or the start of their email), with the full email on hover.
export const PersonName = ({ email, nickname, className }: PersonNameProps) =>
  email ? (
    <span title={email} className={className}>
      {displayName(email, nickname)}
    </span>
  ) : (
    <>{displayName(email)}</>
  )
