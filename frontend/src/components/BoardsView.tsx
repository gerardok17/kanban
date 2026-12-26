'use client'

import { useCallback, useEffect, useState } from 'react'
import { KanbanBoard } from '@/components/KanbanBoard'
import { BoardSelector } from '@/components/BoardSelector'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { LabelsSelector } from '@/components/LabelsSelector'
import { SharedWithSelector } from '@/components/SharedWithSelector'
import { useTexts, type Texts } from '@/i18n'
import {
  createBoard,
  deleteBoard,
  listBoards,
  type BoardSummary,
} from '@/lib/api'
import { lastBoardId, rememberBoard, resolveBoardId } from '@/lib/boardUrl'
import type { BoardData } from '@/lib/kanban'

type BoardsViewProps = {
  onLogout?: () => void
  remote?: boolean
  // A board to open first (picked on the Profile page), ahead of the URL's.
  initialBoardId?: string | null
}

export const BoardsView = ({ onLogout, remote = false, initialBoardId = null }: BoardsViewProps) => {
  const t = useTexts()
  const [boards, setBoards] = useState<BoardSummary[]>([])
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null)
  const [cardCount, setCardCount] = useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // What failed, not its text: the message follows the user's language.
  const [error, setError] = useState<keyof Texts['boards']['errors'] | null>(null)
  // Bumped when the header's Labels selector changes a label, so the board
  // reloads its cards' chips.
  const [labelsVersion, setLabelsVersion] = useState(0)

  const handleUnauthorized = useCallback(
    (requestError: { status?: number }) => {
      if (requestError.status === 401) {
        onLogout?.()
        return true
      }
      return false
    },
    [onLogout],
  )

  useEffect(() => {
    if (!remote) {
      return
    }
    listBoards()
      .then((list) => {
        setBoards(list)
        const fromUrl = resolveBoardId(
          list,
          new URLSearchParams(window.location.search).get('board'),
          lastBoardId(),
        )
        const picked = list.some((board) => board.id === initialBoardId) ? initialBoardId : null
        setActiveBoardId((prev) => prev ?? picked ?? fromUrl)
      })
      .catch((requestError: { status?: number }) => {
        if (!handleUnauthorized(requestError)) {
          setError('load')
        }
      })
  }, [remote, handleUnauthorized, initialBoardId])

  // Reflect the active board in the URL (?board=<title>) so it is shareable and
  // survives a refresh, and remember it for the next visit without one.
  // replaceState keeps board switches out of history. Anything else in the query
  // (an unknown page, or one this user cannot open) is dropped.
  useEffect(() => {
    if (!remote || !activeBoardId) {
      return
    }
    const active = boards.find((board) => board.id === activeBoardId)
    if (!active) {
      return
    }
    window.history.replaceState(
      null,
      '',
      `?${new URLSearchParams({ board: active.title })}`,
    )
    rememberBoard(active.id)
  }, [remote, activeBoardId, boards])

  const handleBoardLoaded = useCallback((board: BoardData) => {
    setCardCount(Object.keys(board.cards).length)
  }, [])

  const handleSelect = (boardId: string) => {
    setActiveBoardId(boardId)
    setCardCount(null)
  }

  const handleCreate = async (title: string) => {
    try {
      const board = await createBoard(title)
      const list = await listBoards()
      setBoards(list)
      setActiveBoardId(board.id)
      setCardCount(null)
    } catch (requestError) {
      if (!handleUnauthorized(requestError as { status?: number })) {
        setError('create')
      }
    }
  }

  const handleConfirmDelete = async () => {
    if (!activeBoardId) {
      return
    }
    try {
      const list = await deleteBoard(activeBoardId)
      setBoards(list)
      setActiveBoardId(list[0]?.id ?? null)
      setCardCount(null)
    } catch (requestError) {
      if (!handleUnauthorized(requestError as { status?: number })) {
        setError('delete')
      }
    } finally {
      setConfirmDelete(false)
    }
  }

  // Demo mode (no backend): the in-memory board, no selector.
  if (!remote) {
    return <KanbanBoard onLogout={onLogout} remote={false} />
  }

  const activeBoard = boards.find((board) => board.id === activeBoardId)

  return (
    <>
      {/* One row on phones: the others shrink to icons and the board's name is
          cut to fit. Wraps if it still runs out of room. */}
      <div className='relative mx-auto flex max-w-[1500px] flex-wrap items-center justify-end gap-2 px-6 pt-4 sm:gap-3'>
        {activeBoard ? (
          <>
            <LabelsSelector
              key={`labels-${activeBoard.id}`}
              boardId={activeBoard.id}
              onChange={() => setLabelsVersion((version) => version + 1)}
            />
            <SharedWithSelector
              key={activeBoard.id}
              boardId={activeBoard.id}
              isOwner={activeBoard.isOwner}
            />
          </>
        ) : null}
        <BoardSelector
          boards={boards}
          activeBoardId={activeBoardId}
          onSelect={handleSelect}
          onCreate={handleCreate}
        />
        {/* Only the owner deletes a board, and only once it has no cards. */}
        {activeBoard?.isOwner && cardCount === 0 ? (
          <button
            type='button'
            onClick={() => setConfirmDelete(true)}
            className='rounded-xl border border-[var(--accent-red)] px-3 py-2 text-sm font-semibold text-[var(--accent-red)] sm:px-4 transition hover:bg-[var(--accent-red)] hover:text-white'
          >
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
              <path d='M3 6h18' />
              <path d='M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' />
              <path d='M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' />
            </svg>
            <span className='sr-only sm:not-sr-only'>{t.boards.delete}</span>
          </button>
        ) : null}
      </div>

      {error ? (
        <p
          role='alert'
          className='mx-auto max-w-[1500px] px-6 pt-3 text-sm font-semibold text-[var(--accent-red)]'
        >
          {t.boards.errors[error]}
        </p>
      ) : null}

      {activeBoardId ? (
        <KanbanBoard
          key={activeBoardId}
          boardId={activeBoardId}
          remote
          onLogout={onLogout}
          onBoardLoaded={handleBoardLoaded}
          labelsVersion={labelsVersion}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title={t.boards.deleteTitle}
        message={t.boards.deleteMessage(activeBoard?.title ?? '')}
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  )
}
