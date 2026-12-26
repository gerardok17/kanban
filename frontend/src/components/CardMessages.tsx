'use client'

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import clsx from 'clsx'
import { Counter } from '@/components/Counter'
import { MarkdownContent } from '@/components/MarkdownContent'
import { PersonName } from '@/components/PersonName'
import { useLanguage, useTexts, type Texts } from '@/i18n'
import { CARD_MESSAGE_MAX_LENGTH } from '@/lib/cardEditor'
import { formatDateTime } from '@/lib/dates'
import type { CardMessage, MessagesSource } from '@/lib/messages'

type CardMessagesProps = {
  cardId: string
  source: MessagesSource
  // The thread's size after every load and change, to keep the board's count true.
  onCountChange: (count: number) => void
  // Whether there is unsent text: a new message or an unsaved edit.
  onDirtyChange: (dirty: boolean) => void
}

const fieldClass =
  'w-full resize-y rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm text-[var(--navy-dark)] outline-none transition focus:border-[var(--primary-blue)]'
const smallButtonClass =
  'rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)] transition hover:bg-black/5 hover:text-[var(--navy-dark)]'
const sendButtonClass =
  'rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40'

const isSubmitShortcut = (event: KeyboardEvent) =>
  event.key === 'Enter' && (event.metaKey || event.ctrlKey)

const canSend = (text: string) =>
  text.trim().length > 0 && text.length <= CARD_MESSAGE_MAX_LENGTH

// A card's thread, oldest first, with a composer below. Messages are Markdown,
// rendered without HTML like card descriptions. Only your own messages can be
// edited or deleted.
export const CardMessages = ({ cardId, source, onCountChange, onDirtyChange }: CardMessagesProps) => {
  const t = useTexts()
  const language = useLanguage()
  const [messages, setMessages] = useState<CardMessage[] | null>(null)
  // What failed, not its text: the message follows the user's language.
  const [error, setError] = useState<keyof Texts['messages']['errors'] | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; body: string; original: string } | null>(
    null,
  )
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const shownCount = useRef(0)

  const dirty = draft.trim().length > 0 || (editing !== null && editing.body !== editing.original)
  // Effect events, so a parent's new callback on each render never re-runs the
  // effects below (or reloads the thread).
  const reportDirty = useEffectEvent((value: boolean) => onDirtyChange(value))
  const reportCount = useEffectEvent((count: number) => onCountChange(count))
  useEffect(() => reportDirty(dirty), [dirty])
  useEffect(() => () => reportDirty(false), [])

  const apply = async (change: () => Promise<CardMessage[]>) => {
    setBusy(true)
    try {
      const thread = await change()
      setMessages(thread)
      setError(null)
      onCountChange(thread.length)
      return true
    } catch {
      setError('update')
      return false
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    source
      .list(cardId)
      .then((thread) => {
        if (active) {
          setMessages(thread)
          reportCount(thread.length)
        }
      })
      .catch(() => {
        if (active) {
          setError('load')
        }
      })
    return () => {
      active = false
    }
  }, [cardId, source])

  // Open at the newest message, and follow the thread when one is added.
  useLayoutEffect(() => {
    const count = messages?.length ?? 0
    if (count > shownCount.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
    shownCount.current = count
  }, [messages])

  // Bring the whole inline editor, its buttons included, into the thread's view.
  // (jsdom has no scrollIntoView, hence the optional call.)
  const editingId = editing?.id
  useEffect(() => {
    if (editingId) {
      editorRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [editingId])

  const send = async () => {
    if (busy || !canSend(draft)) {
      return
    }
    if (await apply(() => source.post(cardId, draft.trim()))) {
      setDraft('')
    }
  }

  const saveEdit = async () => {
    if (busy || !editing || !canSend(editing.body) || editing.body === editing.original) {
      return
    }
    if (await apply(() => source.edit(cardId, editing.id, editing.body.trim()))) {
      setEditing(null)
    }
  }

  const remove = async (messageId: string) => {
    setConfirmingDeleteId(null)
    await apply(() => source.remove(cardId, messageId))
  }

  return (
    <div className='space-y-3'>
      {/* Same footprint as the description box: a long thread scrolls inside. */}
      <ol
        ref={listRef}
        aria-label={t.messages.title}
        className='max-h-[40vh] min-h-[12rem] space-y-2 overflow-y-auto rounded-xl border border-[var(--stroke)] bg-white/60 p-2'
      >
        {messages === null && !error ? (
          <li className='px-1 py-1 text-sm text-black/40'>{t.messages.loading}</li>
        ) : null}
        {messages?.length === 0 ? (
          <li className='px-1 py-1 text-sm text-black/40'>{t.messages.empty}</li>
        ) : null}
        {messages?.map((message) => (
          <li
            key={message.id}
            className={clsx(
              'rounded-lg border px-3 py-2',
              message.mine
                ? 'border-[var(--primary-blue)]/20 bg-[var(--primary-blue)]/5'
                : 'border-black/5 bg-white/80',
            )}
          >
            <div className='flex flex-wrap items-center justify-between gap-x-2 gap-y-1'>
              <p className='text-xs text-[var(--gray-text)]'>
                <PersonName
                  email={message.author}
                  nickname={message.authorNickname}
                  className='font-semibold text-[var(--navy-dark)]'
                />{' '}
                @ {formatDateTime(message.createdAt, language)}
                {message.editedAt ? (
                  <span title={t.messages.editedOn(formatDateTime(message.editedAt, language))}>
                    {' '}
                    · {t.messages.edited}
                  </span>
                ) : null}
              </p>
              {message.mine && editing?.id !== message.id ? (
                confirmingDeleteId === message.id ? (
                  <div className='flex items-center gap-1 text-xs text-[var(--gray-text)]'>
                    {t.messages.confirmDelete}
                    <button
                      type='button'
                      onClick={() => void remove(message.id)}
                      disabled={busy}
                      className='rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--accent-red)] transition hover:bg-[var(--accent-red)]/10'
                    >
                      {t.common.delete}
                    </button>
                    <button
                      type='button'
                      onClick={() => setConfirmingDeleteId(null)}
                      className={smallButtonClass}
                    >
                      {t.common.keep}
                    </button>
                  </div>
                ) : (
                  <div className='flex items-center gap-1'>
                    <button
                      type='button'
                      onClick={() => {
                        setConfirmingDeleteId(null)
                        setEditing({ id: message.id, body: message.body, original: message.body })
                      }}
                      aria-label={t.messages.edit}
                      className={smallButtonClass}
                    >
                      {t.common.edit}
                    </button>
                    <button
                      type='button'
                      onClick={() => setConfirmingDeleteId(message.id)}
                      aria-label={t.messages.delete}
                      className={smallButtonClass}
                    >
                      {t.common.delete}
                    </button>
                  </div>
                )
              ) : null}
            </div>
            {editing?.id === message.id ? (
              <div ref={editorRef} className='mt-2'>
                <textarea
                  value={editing.body}
                  onChange={(event) => setEditing({ ...editing, body: event.target.value })}
                  onKeyDown={(event) => {
                    if (isSubmitShortcut(event)) {
                      event.preventDefault()
                      void saveEdit()
                    }
                  }}
                  aria-label={t.messages.edit}
                  rows={3}
                  maxLength={CARD_MESSAGE_MAX_LENGTH}
                  autoFocus
                  className={fieldClass}
                />
                <div className='mt-1 flex items-center justify-end gap-2'>
                  <Counter length={editing.body.length} max={CARD_MESSAGE_MAX_LENGTH} />
                  <button type='button' onClick={() => setEditing(null)} className={smallButtonClass}>
                    {t.common.cancel}
                  </button>
                  <button
                    type='button'
                    onClick={() => void saveEdit()}
                    disabled={busy || !canSend(editing.body) || editing.body === editing.original}
                    className='rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--secondary-purple)] transition hover:bg-[var(--secondary-purple)]/10 disabled:cursor-not-allowed disabled:opacity-40'
                  >
                    {t.common.save}
                  </button>
                </div>
              </div>
            ) : (
              <MarkdownContent markdown={message.body} className='mt-1 text-sm break-words' />
            )}
          </li>
        ))}
      </ol>
      {error ? (
        <p role='alert' className='text-xs font-semibold text-[var(--accent-red)]'>
          {t.messages.errors[error]}
        </p>
      ) : null}
      <div>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (isSubmitShortcut(event)) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder={t.messages.write}
          aria-label={t.messages.newMessage}
          rows={3}
          maxLength={CARD_MESSAGE_MAX_LENGTH}
          className={fieldClass}
        />
        <div className='mt-1 flex items-center justify-end gap-3'>
          <span className='mr-auto hidden text-xs text-black/40 sm:inline'>
            {t.messages.shortcuts}
          </span>
          <Counter length={draft.length} max={CARD_MESSAGE_MAX_LENGTH} />
          <button
            type='button'
            onClick={() => void send()}
            disabled={busy || !canSend(draft)}
            className={sendButtonClass}
          >
            {t.messages.send}
          </button>
        </div>
      </div>
    </div>
  )
}
