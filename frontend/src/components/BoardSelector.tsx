'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { Counter } from '@/components/Counter'
import { useTexts } from '@/i18n'
import type { BoardSummary } from '@/lib/api'

// Mirrors BOARD_TITLE_MAX_LENGTH in the API. Older, longer titles keep working.
export const BOARD_TITLE_MAX_LENGTH = 24

type BoardSelectorProps = {
  boards: BoardSummary[]
  activeBoardId: string | null
  onSelect: (boardId: string) => void
  onCreate: (title: string) => void
}

export const BoardSelector = ({
  boards,
  activeBoardId,
  onSelect,
  onCreate,
}: BoardSelectorProps) => {
  const t = useTexts()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    const onClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
        setCreating(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open])

  const active = boards.find((board) => board.id === activeBoardId)

  const submitCreate = (event: FormEvent) => {
    event.preventDefault()
    const title = newTitle.trim()
    if (!title) {
      return
    }
    onCreate(title)
    setNewTitle('')
    setCreating(false)
    setOpen(false)
  }

  return (
    // On phones it takes the width the other buttons leave, so they share a row.
    <div ref={containerRef} className='relative min-w-24 flex-1 sm:flex-none'>
      <button
        type='button'
        onClick={() => setOpen((value) => !value)}
        className='flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm font-semibold text-[var(--navy-dark)] shadow-[var(--shadow)] sm:w-auto sm:max-w-64 sm:min-w-[180px] sm:px-4 transition hover:border-[var(--primary-blue)]'
      >
        <span className='truncate' title={active?.title}>
          {active?.title ?? t.boards.select}
        </span>
        <span className='text-[var(--gray-text)]'>▾</span>
      </button>

      {open ? (
        <div className='absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-xl border border-[var(--stroke)] bg-white shadow-[var(--shadow)]'>
          <ul className='max-h-72 overflow-y-auto py-1'>
            {boards.map((board) => (
              <li key={board.id}>
                <button
                  type='button'
                  onClick={() => {
                    onSelect(board.id)
                    setOpen(false)
                  }}
                  className={`flex w-full items-center justify-between px-4 py-2 text-left text-sm transition hover:bg-[var(--surface)] ${
                    board.id === activeBoardId
                      ? 'font-semibold text-[var(--primary-blue)]'
                      : 'text-[var(--navy-dark)]'
                  }`}
                >
                  <span className='truncate'>{board.title}</span>
                  <span className='flex shrink-0 items-center gap-2'>
                    {board.isOwner ? null : (
                      <span
                        className='rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)]'
                        title={t.boards.sharedBy(
                          board.ownerNickname
                            ? `${board.ownerNickname} (${board.ownerEmail})`
                            : board.ownerEmail,
                        )}
                      >
                        {t.boards.shared}
                      </span>
                    )}
                    {board.id === activeBoardId ? <span>✓</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <div className='border-t border-[var(--stroke)] p-2'>
            {creating ? (
              <form onSubmit={submitCreate} className='flex items-center gap-2'>
                <input
                  autoFocus
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  maxLength={BOARD_TITLE_MAX_LENGTH}
                  placeholder={t.boards.name}
                  className='w-full rounded-lg border border-[var(--stroke)] px-2 py-1.5 text-sm text-[var(--navy-dark)] outline-none focus:border-[var(--primary-blue)]'
                />
                <Counter
                  length={newTitle.length}
                  max={BOARD_TITLE_MAX_LENGTH}
                />
                <button
                  type='submit'
                  className='rounded-lg bg-[var(--primary-blue)] px-3 py-1.5 text-sm font-semibold text-white transition hover:brightness-110'
                >
                  {t.common.add}
                </button>
              </form>
            ) : (
              <button
                type='button'
                onClick={() => setCreating(true)}
                className='w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-[var(--primary-blue)] transition hover:bg-[var(--surface)]'
              >
                {t.boards.create}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
