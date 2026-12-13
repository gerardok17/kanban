'use client'

import { useState } from 'react'
import clsx from 'clsx'
import { initials } from '@/lib/people'

type AvatarProps = {
  // The name the initials come from when there is no photo.
  name: string
  pictureUrl?: string | null
  // Tailwind size classes, e.g. 'h-8 w-8 text-xs'.
  className?: string
}

// The Google profile photo, or the person's initials when there is none (or it
// fails to load). No referrer goes to Google with the request.
export const Avatar = ({ name, pictureUrl, className }: AvatarProps) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  if (pictureUrl && failedUrl !== pictureUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- static export, external photo
      <img
        src={pictureUrl}
        alt=''
        referrerPolicy='no-referrer'
        onError={() => setFailedUrl(pictureUrl)}
        className={clsx('shrink-0 rounded-full object-cover', className)}
      />
    )
  }
  return (
    <span
      aria-hidden='true'
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--primary-blue)] font-semibold text-white',
        className,
      )}
    >
      {initials(name)}
    </span>
  )
}
