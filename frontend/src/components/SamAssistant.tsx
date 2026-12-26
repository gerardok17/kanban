'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import clsx from 'clsx'
import { useTexts } from '@/i18n'
import { samAvatarUrl } from '@/lib/api'

// Local demo mode has no backend to ask for the avatar, so it looks in a
// folder that is ignored by git and Docker (never in the repo or the
// production build). Without the file there, the generic icon shows.
export const DEV_SAM_AVATAR_URL = '/dev-sam-avatar/sam-happy-1024.webp'

// How long SAM "types" before its message shows.
const TYPING_MS = 900

type SamFaceProps = { remote: boolean; className?: string }

// SAM's face in a circle: the head and scarf of the full-body avatar, cropped
// in percentages so the crop holds at any size. The avatar is not in this
// public repo: the backend serves it to signed-in users, and local demo mode
// reads it from the ignored dev folder. Any failure to load it shows a
// generic icon instead.
const SamFace = ({ remote, className }: SamFaceProps) => {
  const [failed, setFailed] = useState(false)
  return (
    <span
      className={clsx(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--navy-dark)]',
        className,
      )}
    >
      {!failed ? (
        // A plain <img>: the app is a static export, and this image comes from
        // an authenticated API route, not from the build.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={remote ? samAvatarUrl('happy') : DEV_SAM_AVATAR_URL}
          alt=''
          onError={() => setFailed(true)}
          className='absolute top-[8%] left-[-35%] w-[170%] max-w-none'
          data-testid='sam-avatar'
        />
      ) : (
        <svg
          viewBox='0 0 24 24'
          fill='none'
          stroke='var(--accent-yellow)'
          strokeWidth='2'
          strokeLinecap='round'
          strokeLinejoin='round'
          className='h-[55%] w-[55%]'
          aria-hidden='true'
          data-testid='sam-generic-icon'
        >
          <rect x='4' y='7' width='16' height='12' rx='4' />
          <path d='M12 3v4M9 12h.01M15 12h.01M9.5 15.5h5' />
        </svg>
      )}
    </span>
  )
}

type SamAssistantProps = { remote: boolean }

// SAM's corner of the app: a floating button on every signed-in page that opens
// a small chat panel. The assistant itself is not built yet, so SAM says so.
export const SamAssistant = ({ remote }: SamAssistantProps) => {
  const t = useTexts()
  const [open, setOpen] = useState(false)
  const [typing, setTyping] = useState(true)

  const toggle = () => {
    if (!open) {
      // Skip the typing dots for people who asked for less motion.
      const reduceMotion =
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      setTyping(!reduceMotion)
    }
    setOpen((value) => !value)
  }

  useEffect(() => {
    if (!open || !typing) {
      return
    }
    const timer = window.setTimeout(() => setTyping(false), TYPING_MS)
    return () => window.clearTimeout(timer)
  }, [open, typing])

  // Esc closes the panel. Card dialogs sit above it and handle their own Esc,
  // so the panel stays put while one is open.
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key === 'Escape' &&
      open &&
      !document.querySelector('[aria-modal="true"]')
    ) {
      setOpen(false)
    }
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    // Above the banner and its menu (z-50/60), below every dialog (z-90+).
    <div className='pointer-events-none fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[70] flex flex-col items-end gap-3 sm:right-6 sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))]'>
      {open ? (
        <section
          role='dialog'
          aria-label='SAM'
          className='pointer-events-auto w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-[var(--card-border-light)] bg-[var(--sam-avatar-bg)] text-white shadow-[0_12px_32px_rgba(0,0,0,0.28)] backdrop-blur-xs'
        >
          <header className='flex items-center gap-3 border-b border-white/10 px-4 py-3'>
            <SamFace remote={remote} className='h-9 w-9' />
            <div className='min-w-0 flex-1'>
              <p className='font-display text-sm font-semibold'>SAM</p>
              <p className='text-xs text-white/60'>{t.sam.role}</p>
            </div>
            <button
              type='button'
              onClick={() => setOpen(false)}
              aria-label={t.sam.close}
              className='rounded-full p-1.5 text-white/60 transition hover:bg-white/10 hover:text-white'
            >
              <svg
                viewBox='0 0 24 24'
                fill='none'
                stroke='currentColor'
                strokeWidth='2'
                strokeLinecap='round'
                className='h-4 w-4'
                aria-hidden='true'
              >
                <path d='M18 6 6 18M6 6l12 12' />
              </svg>
            </button>
          </header>
          <div
            className='flex min-h-28 items-start gap-2 px-4 py-4'
            aria-live='polite'
          >
            {typing ? (
              <div
                className='flex items-center gap-1 rounded-2xl rounded-tl-sm bg-white/10 px-3 py-3'
                role='status'
                aria-label={t.sam.typing}
              >
                {[0, 150, 300].map((delay) => (
                  <span
                    key={delay}
                    className='h-1.5 w-1.5 animate-bounce rounded-full bg-white/70'
                    style={{ animationDelay: `${delay}ms` }}
                  />
                ))}
              </div>
            ) : (
              <p className='rounded-2xl rounded-tl-sm bg-white/10 px-3 py-2 text-sm leading-relaxed'>
                {t.sam.comingSoon}
              </p>
            )}
          </div>
          {/* Where the chat will be; disabled until SAM can answer. */}
          <div className='flex items-center gap-2 border-t border-white/10 px-3 py-3'>
            <input
              type='text'
              disabled
              placeholder={t.sam.ask}
              aria-label={t.sam.message}
              className='min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/40 disabled:cursor-not-allowed'
            />
            <button
              type='button'
              disabled
              aria-label={t.messages.send}
              className='rounded-full bg-[var(--accent-yellow)] p-2 text-[#032147] disabled:cursor-not-allowed disabled:opacity-40'
            >
              <svg
                viewBox='0 0 24 24'
                fill='none'
                stroke='currentColor'
                strokeWidth='2'
                strokeLinecap='round'
                strokeLinejoin='round'
                className='h-4 w-4'
                aria-hidden='true'
              >
                <path d='M22 2 11 13M22 2l-7 20-4-9-9-4Z' />
              </svg>
            </button>
          </div>
        </section>
      ) : null}
      <button
        type='button'
        onClick={toggle}
        aria-label={open ? t.sam.close : t.sam.open}
        aria-expanded={open}
        className='pointer-events-auto rounded-full border border-[var(--card-border-light)] bg-[var(--sam-avatar-bg)] shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur transition hover:scale-105 hover:border-[var(--accent-yellow)] focus-visible:border-[var(--accent-yellow)] focus-visible:outline-none'
      >
        <SamFace remote={remote} className='h-15 w-15 sm:h-15 sm:w-15' />
      </button>
    </div>
  )
}
