'use client'

import { useEffect, useEffectEvent, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Counter } from '@/components/Counter'
import { useTexts, type Texts } from '@/i18n'
import type { Role, User, UserValues } from '@/lib/api'
import { LANGUAGES, type Language } from '@/lib/languages'
import { NICKNAME_MAX_LENGTH } from '@/lib/people'

type UserDialogProps = {
  // The user to edit; without one, the dialog adds a new user.
  user?: User
  // Why this user's role cannot be changed, when it cannot.
  roleLockedReason?: string
  // Resolves when the user was saved; rejects with the request error otherwise.
  onSave: (values: UserValues) => Promise<void>
  onClose: () => void
}

// Adds an email to the sign-in allowlist, or edits a user's nickname, role, and
// language (the email is their Google sign-in, so it stays fixed). Like the card
// dialog, it closes only with Esc, the X, or Cancel — never on a backdrop click.
export const UserDialog = ({
  user,
  roleLockedReason,
  onSave,
  onClose,
}: UserDialogProps) => {
  const t = useTexts()
  const heading = user ? t.users.editUser : t.users.addUser
  const [email, setEmail] = useState(user ? (user.email ?? user.username) : '')
  const [nickname, setNickname] = useState(user?.nickname ?? '')
  const [role, setRole] = useState<Role>(user?.role ?? 'user')
  const [language, setLanguage] = useState<Language>(user?.language ?? 'en')
  const [error, setError] = useState<keyof Texts['users']['errors'] | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // On window, not the overlay: a backdrop click moves focus to <body>.
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const unchanged =
    user !== undefined &&
    nickname.trim() === (user.nickname ?? '') &&
    role === user.role &&
    language === user.language

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = email.trim()
    if (!trimmed || !trimmed.includes('@')) {
      setError('email')
      return
    }
    setSubmitting(true)
    try {
      await onSave({ email: trimmed, nickname: nickname.trim(), role, language })
      onClose()
    } catch (requestError) {
      setError(
        user
          ? 'save'
          : (requestError as { status?: number }).status === 409
            ? 'duplicate'
            : 'add',
      )
      setSubmitting(false)
    }
  }

  if (typeof document === 'undefined') {
    return null
  }

  return createPortal(
    <div className='fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/15 p-4 backdrop-blur-sm'>
      <div
        role='dialog'
        aria-modal='true'
        aria-label={heading}
        className='w-full max-w-sm rounded-xl border border-[var(--card-border-light)] bg-[var(--card-white)] p-6 shadow-[0_20px_48px_rgba(3,33,71,0.4)] sm:my-auto'
      >
        <div className='flex items-center justify-between gap-3'>
          <h3 className='font-display text-lg font-semibold text-[var(--navy-dark)]'>
            {heading}
          </h3>
          <button
            type='button'
            onClick={onClose}
            aria-label={t.common.closeDialog}
            className='rounded-full p-1.5 text-black/50 transition hover:bg-black/5 hover:text-black'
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
        </div>
        {error ? (
          <p
            role='alert'
            className='mt-2 text-sm font-semibold text-[var(--accent-red)]'
          >
            {t.users.errors[error]}
          </p>
        ) : null}
        <form onSubmit={handleSubmit} className='login-form mt-4'>
          <label>
            {t.users.email}
            <input
              type='email'
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t.common.emailExample}
              autoComplete='off'
              required
              disabled={user !== undefined}
              autoFocus={user === undefined}
              className='disabled:cursor-not-allowed disabled:opacity-60'
            />
          </label>
          <label>
            {t.users.nickname}
            <input
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              maxLength={NICKNAME_MAX_LENGTH}
              placeholder={email.split('@')[0]}
              autoComplete='off'
              autoFocus={user !== undefined}
              aria-describedby='user-nickname-hint'
            />
          </label>
          <div className='-mt-2 flex items-start justify-between gap-3 text-xs text-[var(--gray-text)]'>
            <span id='user-nickname-hint'>
              {t.users.nicknameHint}
            </span>
            <Counter length={nickname.length} max={NICKNAME_MAX_LENGTH} />
          </div>
          <div className='grid grid-cols-2 gap-3'>
            <label>
              {t.users.role}
              <select
                value={role}
                onChange={(event) => setRole(event.target.value as Role)}
                disabled={roleLockedReason !== undefined}
                aria-describedby={roleLockedReason ? 'user-role-hint' : undefined}
                className='disabled:cursor-not-allowed disabled:opacity-60'
              >
                <option value='user'>{t.roles.user}</option>
                <option value='admin'>{t.roles.admin}</option>
              </select>
            </label>
            <label>
              {t.users.language}
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value as Language)}
              >
                {Object.entries(LANGUAGES).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {roleLockedReason ? (
            <p
              id='user-role-hint'
              className='-mt-2 text-xs text-[var(--gray-text)]'
            >
              {roleLockedReason}
            </p>
          ) : null}
          <div className='mt-2 flex justify-end gap-3'>
            <button
              type='button'
              onClick={onClose}
              className='rounded-full border border-[var(--stroke)] px-4 py-2 text-sm font-semibold text-black/70 transition hover:border-[var(--primary-blue)] hover:text-black'
            >
              {t.common.cancel}
            </button>
            <button
              type='submit'
              disabled={submitting || unchanged}
              className='rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60'
            >
              {user
                ? submitting
                  ? t.users.saving
                  : t.common.save
                : submitting
                  ? t.users.adding
                  : t.common.add}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
