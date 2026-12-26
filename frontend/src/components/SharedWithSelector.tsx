'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useTexts, type Texts } from '@/i18n'
import {
  listBoardMembers,
  shareBoard,
  unshareBoard,
  type ApiError,
  type BoardMember,
} from '@/lib/api'

type SharedWithSelectorProps = {
  // Mount with key={boardId} so switching boards starts from fresh state.
  boardId: string
  // Only the owner shares and unshares; everyone else gets a read-only list.
  isOwner: boolean
}

// What failed, or the server's own explanation.
type SharingError = keyof Texts['sharing']['errors'] | { detail: string }

// Who a board is shared with, next to the board selector.
export const SharedWithSelector = ({ boardId, isOwner }: SharedWithSelectorProps) => {
  const t = useTexts()
  const [open, setOpen] = useState(false)
  const [members, setMembers] = useState<BoardMember[]>([])
  const [sharing, setSharing] = useState(false)
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState<SharingError | null>(null)
  const [memberToRemove, setMemberToRemove] = useState<BoardMember | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listBoardMembers(boardId)
      .then(setMembers)
      .catch(() => setError('load'))
  }, [boardId])

  useEffect(() => {
    // Stay open while the remove confirmation (rendered outside) is showing.
    if (!open || memberToRemove) {
      return
    }
    const onClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
        setSharing(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open, memberToRemove])

  const sharedCount = members.filter((member) => !member.isOwner).length

  const submitShare = async (event: FormEvent) => {
    event.preventDefault()
    const target = email.trim()
    if (!target) {
      return
    }
    setSubmitting(true)
    setNotice('')
    setError(null)
    try {
      setMembers(await shareBoard(boardId, target))
      setNotice(t.sharing.shared(target))
      setEmail('')
      setSharing(false)
    } catch (requestError) {
      const { detail } = requestError as ApiError
      setError(detail ? { detail } : 'share')
    } finally {
      setSubmitting(false)
    }
  }

  const confirmRemove = async () => {
    if (!memberToRemove) {
      return
    }
    setNotice('')
    setError(null)
    try {
      setMembers(await unshareBoard(boardId, memberToRemove.id))
    } catch {
      setError('stop')
    } finally {
      setMemberToRemove(null)
    }
  }

  return (
    // On phones the panel hangs from the header row's right edge, as in
    // LabelsSelector; from sm up, from this button.
    <div ref={containerRef} className='sm:relative'>
      <button
        type='button'
        onClick={() => setOpen((value) => !value)}
        className='flex items-center gap-2 rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm font-semibold text-[var(--navy-dark)] shadow-[var(--shadow)] sm:px-4 transition hover:border-[var(--primary-blue)]'
      >
        {/* Phones show the icon; the words stay for screen readers. */}
        <svg
          viewBox='0 0 24 24'
          fill='none'
          stroke='currentColor'
          strokeWidth='2'
          strokeLinecap='round'
          strokeLinejoin='round'
          className='h-5 w-5 sm:hidden'
          aria-hidden='true'
        >
          <path d='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' />
          <circle cx='9' cy='7' r='4' />
          <path d='M22 21v-2a4 4 0 0 0-3-3.87' />
          <path d='M16 3.13a4 4 0 0 1 0 7.75' />
        </svg>
        <span className='sr-only sm:not-sr-only'>{t.sharing.title}</span>
        {sharedCount > 0 ? (
          <span className='rounded-full bg-[var(--primary-blue)] px-2 text-xs text-white'>
            {sharedCount}
          </span>
        ) : null}
        <span className='hidden text-[var(--gray-text)] sm:inline'>▾</span>
      </button>

      {open ? (
        <div className='absolute right-6 z-40 mt-2 w-72 overflow-hidden sm:right-0 rounded-xl border border-[var(--stroke)] bg-white shadow-[var(--shadow)]'>
          <ul className='max-h-72 overflow-y-auto py-1'>
            {members.map((member) => (
              <li
                key={member.id}
                className='flex items-center justify-between gap-2 px-4 py-2 text-sm text-[var(--navy-dark)]'
              >
                {/* The nickname, with the email under it; just the email until one is set. */}
                <span className='min-w-0' title={member.email}>
                  <span className='block truncate'>{member.nickname || member.email}</span>
                  {member.nickname ? (
                    <span className='block truncate text-xs text-[var(--gray-text)]'>{member.email}</span>
                  ) : null}
                </span>
                {member.isOwner ? (
                  <span className='rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)]'>
                    {t.sharing.owner}
                  </span>
                ) : isOwner ? (
                  <button
                    type='button'
                    onClick={() => setMemberToRemove(member)}
                    aria-label={t.sharing.stop(member.email)}
                    className='rounded-full p-1.5 text-black/50 transition hover:text-[var(--accent-red)]'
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
                      <path d='M3 6h18' />
                      <path d='M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' />
                      <path d='M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' />
                    </svg>
                  </button>
                ) : null}
              </li>
            ))}
          </ul>

          {notice ? (
            <p role='status' className='px-4 pb-2 text-xs font-semibold text-[var(--accent-green)]'>
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role='alert' className='px-4 pb-2 text-xs font-semibold text-[var(--accent-red)]'>
              {typeof error === 'string' ? t.sharing.errors[error] : error.detail}
            </p>
          ) : null}

          {isOwner ? (
            <div className='border-t border-[var(--stroke)] p-2'>
              {sharing ? (
                <form onSubmit={submitShare} className='flex items-center gap-2'>
                  <input
                    autoFocus
                    type='email'
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder='name@example.com'
                    aria-label={t.sharing.email}
                    className='w-full rounded-lg border border-[var(--stroke)] px-2 py-1.5 text-sm text-[var(--navy-dark)] outline-none focus:border-[var(--primary-blue)]'
                  />
                  <button
                    type='submit'
                    disabled={submitting}
                    className='rounded-lg bg-[var(--primary-blue)] px-3 py-1.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60'
                  >
                    {t.sharing.share}
                  </button>
                </form>
              ) : (
                <button
                  type='button'
                  onClick={() => {
                    setSharing(true)
                    setNotice('')
                    setError(null)
                  }}
                  className='w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-[var(--primary-blue)] transition hover:bg-[var(--surface)]'
                >
                  {t.sharing.shareWithEmail}
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={memberToRemove !== null}
        title={t.sharing.stopTitle}
        message={
          memberToRemove ? t.sharing.stopMessage(memberToRemove.email) : ''
        }
        confirmLabel={t.sharing.remove}
        cancelLabel={t.common.cancel}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setMemberToRemove(null)}
      />
    </div>
  )
}
