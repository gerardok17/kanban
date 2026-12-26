'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Avatar } from '@/components/Avatar'
import { Counter } from '@/components/Counter'
import {
  getProfile,
  updateProfile,
  type Profile,
  type ProfileChanges,
} from '@/lib/api'
import { LANGUAGES, type Language } from '@/lib/languages'
import { displayName, NICKNAME_MAX_LENGTH } from '@/lib/people'

// The demo has no session: a stand-in profile, kept in memory.
const demoProfile: Profile = {
  email: 'demo@mission-board.local',
  nickname: null,
  pictureUrl: null,
  role: 'admin',
  language: 'en',
  boards: [
    {
      id: 'demo',
      title: 'Demo board',
      position: 0,
      isOwner: true,
      ownerEmail: 'demo@mission-board.local',
      ownerNickname: null,
    },
  ],
}

type ProfileViewProps = {
  remote?: boolean
  // Open one of the listed boards.
  onOpenBoard: (boardId: string) => void
  // After a save, with the new nickname and language.
  onSaved?: (profile: Profile) => void
}

const chipClass =
  'rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)]'
const fieldClass =
  'w-full rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm text-[var(--navy-dark)] outline-none transition focus:border-[var(--primary-blue)]'

// The signed-in user's own page: email (fixed), Google photo, nickname and
// language (the things to change here), and the boards they can open with their
// role on each.
export const ProfileView = ({ remote = false, onOpenBoard, onSaved }: ProfileViewProps) => {
  const [profile, setProfile] = useState<Profile | null>(remote ? null : demoProfile)
  const [nickname, setNickname] = useState('')
  const [language, setLanguage] = useState<Language>('en')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!remote) {
      return
    }
    getProfile()
      .then((loaded) => {
        setProfile(loaded)
        setNickname(loaded.nickname ?? '')
        setLanguage(loaded.language)
      })
      .catch(() => setError('Unable to load your profile.'))
  }, [remote])

  if (!profile) {
    return (
      <div className='admin-page'>
        <h1>Profile</h1>
        {error ? (
          <p role='alert' className='text-sm font-semibold text-[var(--accent-red)]'>
            {error}
          </p>
        ) : (
          <p>Loading...</p>
        )}
      </div>
    )
  }

  const trimmed = nickname.trim()
  // Only what changed is sent, so saving one field never undoes a change an
  // admin made to the other.
  const changes: ProfileChanges = {}
  if (trimmed !== (profile.nickname ?? '')) {
    changes.nickname = trimmed
  }
  if (language !== profile.language) {
    changes.language = language
  }
  const changed = Object.keys(changes).length > 0
  const canSave = changed && nickname.length <= NICKNAME_MAX_LENGTH && !saving
  const name = displayName(profile.email ?? '', profile.nickname)

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSave) {
      return
    }
    setSaving(true)
    try {
      const next = remote
        ? await updateProfile(changes)
        : { ...profile, nickname: trimmed || null, language }
      setProfile(next)
      setNickname(next.nickname ?? '')
      setLanguage(next.language)
      setError('')
      setSaved(true)
      onSaved?.(next)
    } catch {
      setError('Unable to save your profile. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className='space-y-6'>
      <section className='admin-page'>
        <h1>Profile</h1>
        <div className='flex flex-wrap items-center gap-4'>
          <Avatar name={name} pictureUrl={profile.pictureUrl} className='h-20 w-20 text-2xl' />
          <div className='min-w-0'>
            <p className='!text-xl font-display font-semibold break-words !text-[var(--navy-dark)]'>{name}</p>
            <p className='!text-sm break-all'>{profile.email}</p>
            {profile.role ? (
              <span className={`${chipClass} mt-1 inline-block`}>
                {profile.role === 'admin' ? 'Admin' : 'User'}
              </span>
            ) : null}
          </div>
        </div>
        {profile.pictureUrl ? null : (
          <p className='mt-3 !text-xs'>Your Google photo shows here once Google shares one at sign-in.</p>
        )}

        <form onSubmit={(event) => void save(event)} className='mt-6 grid max-w-md gap-4'>
          <label className='grid gap-1 text-sm font-semibold text-[var(--navy-dark)]'>
            Email
            <input value={profile.email ?? ''} readOnly disabled className={`${fieldClass} disabled:bg-black/5 disabled:text-[var(--gray-text)]`} />
            <span className='text-xs font-normal text-[var(--gray-text)]'>
              The Google account you sign in with. It cannot be changed.
            </span>
          </label>
          <label className='grid gap-1 text-sm font-semibold text-[var(--navy-dark)]'>
            Nickname
            <input
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value)
                setSaved(false)
              }}
              maxLength={NICKNAME_MAX_LENGTH}
              placeholder={profile.email?.split('@')[0] ?? ''}
              className={fieldClass}
            />
            <span className='flex items-start justify-between gap-3 text-xs font-normal text-[var(--gray-text)]'>
              <span>Shown instead of your email across Mission Board. Leave it empty to show your email.</span>
              <Counter length={nickname.length} max={NICKNAME_MAX_LENGTH} />
            </span>
          </label>
          <label className='grid gap-1 text-sm font-semibold text-[var(--navy-dark)]'>
            Language
            <select
              value={language}
              onChange={(event) => {
                setLanguage(event.target.value as Language)
                setSaved(false)
              }}
              className={fieldClass}
            >
              {Object.entries(LANGUAGES).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <span className='text-xs font-normal text-[var(--gray-text)]'>
              The language Mission Board uses for you.
            </span>
          </label>
          <div className='flex items-center gap-3'>
            <button
              type='submit'
              disabled={!canSave}
              className='rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40'
            >
              Save
            </button>
            {saved ? <span role='status' className='text-xs font-semibold text-[var(--accent-green)]'>Saved.</span> : null}
            {error ? (
              <span role='alert' className='text-xs font-semibold text-[var(--accent-red)]'>
                {error}
              </span>
            ) : null}
          </div>
        </form>
      </section>

      <section className='admin-page'>
        <h1>Your boards</h1>
        <table className='users-table'>
          <thead>
            <tr>
              <th>Board</th>
              <th>Role</th>
              <th>Owner</th>
            </tr>
          </thead>
          <tbody>
            {profile.boards.map((board) => (
              <tr key={board.id}>
                <td>
                  <button
                    type='button'
                    onClick={() => onOpenBoard(board.id)}
                    className='text-left font-semibold text-[var(--primary-blue)] underline-offset-2 hover:underline'
                  >
                    {board.title}
                  </button>
                </td>
                <td>
                  <span className={chipClass}>{board.isOwner ? 'Owner' : 'Member'}</span>
                </td>
                <td className='text-sm'>
                  {board.isOwner ? (
                    'You'
                  ) : (
                    <span title={board.ownerEmail}>{displayName(board.ownerEmail, board.ownerNickname)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
