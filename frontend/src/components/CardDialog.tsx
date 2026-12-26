'use client'

import { useEffect, useEffectEvent, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { CardFiles } from '@/components/CardFiles'
import { CardMessages } from '@/components/CardMessages'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Counter } from '@/components/Counter'
import { LabelChips } from '@/components/LabelChip'
import { MarkdownContent } from '@/components/MarkdownContent'
import { PersonName } from '@/components/PersonName'
import { RichTextEditor } from '@/components/RichTextEditor'
import { TargetDateBadge } from '@/components/TargetDateBadge'
import { columnName, useLanguage, useTexts } from '@/i18n'
import { CARD_DETAILS_MAX_LENGTH, CARD_TITLE_MAX_LENGTH } from '@/lib/cardEditor'
import { formatDateTime } from '@/lib/dates'
import { isDoneColumn, type Card, type Column } from '@/lib/kanban'
import { LABEL_COLORS, labelsOf, type Label } from '@/lib/labels'
import type { AttachmentsSource } from '@/lib/attachments'
import type { MessagesSource } from '@/lib/messages'

export type CardDialogMode = 'create' | 'view' | 'edit'
// The tabs of view and edit: the card itself, its thread, or its files.
export type CardDialogTab = 'details' | 'messages' | 'files'

type CardDialogProps = {
  // Mount with a `key` per card/open so each opening starts from fresh state.
  initialMode: CardDialogMode
  card?: Card
  // The card's status is its column: the options, and where it is (or, for a
  // new card, where it goes).
  columns: Column[]
  initialColumnId: string
  // The board's labels: toggled on the card in create and edit, shown in view.
  labels: Label[]
  onSave: (
    title: string,
    details: string,
    columnId: string,
    labelIds: string[],
    targetDate: string | null,
  ) => void
  onClose: () => void
  // The card's thread, shown in view mode's Messages tab.
  messages?: MessagesSource
  initialTab?: CardDialogTab
  onMessageCountChange?: (count: number) => void
  // The card's files, shown in the Files tab of view and edit.
  attachments?: AttachmentsSource
  onAttachmentCountChange?: (count: number) => void
}

// "Created by alex @ Sept 17th 09:17." — the creator's nickname, or their email
// without its domain (the full one on hover), in local time. Nothing for a card
// not created yet.
const CreatedLine = ({ card }: { card?: Card }) => {
  const t = useTexts()
  const language = useLanguage()
  if (!card?.createdAt) {
    return null
  }
  return (
    <p className='text-xs text-[var(--gray-text)]'>
      {t.cardDialog.createdBy}{' '}
      <PersonName email={card.createdBy} nickname={card.createdByNickname} />{' '}
      @ {formatDateTime(card.createdAt, language)}.
    </p>
  )
}

// The card's own place: create it, read it in full, or edit it. View and edit
// have tabs for the card's messages and its files.
export const CardDialog = ({
  initialMode,
  card,
  columns,
  initialColumnId,
  labels,
  onSave,
  onClose,
  messages,
  initialTab = 'details',
  onMessageCountChange,
  attachments,
  onAttachmentCountChange,
}: CardDialogProps) => {
  const t = useTexts()
  const [mode, setMode] = useState<CardDialogMode>(initialMode)
  const [tab, setTab] = useState<CardDialogTab>(initialTab)
  // The thread loads on the first visit to its tab, then stays mounted (hidden
  // under Details) so switching tabs never loses an unsent message.
  const [messagesOpened, setMessagesOpened] = useState(initialTab === 'messages')
  const [messageCount, setMessageCount] = useState(card?.messageCount ?? 0)
  const [messagesDirty, setMessagesDirty] = useState(false)
  // Files load on the first visit to their tab too, and stay mounted after it.
  const [filesOpened, setFilesOpened] = useState(initialTab === 'files')
  const [attachmentCount, setAttachmentCount] = useState(card?.attachmentCount ?? 0)
  const initialTitle = card?.title ?? ''
  const initialDetails = card?.details ?? ''
  const [title, setTitle] = useState(initialTitle)
  const [details, setDetails] = useState(initialDetails)
  const [columnId, setColumnId] = useState(initialColumnId)
  const initialLabelIds = labelsOf(labels, card?.labelIds).map((label) => label.id)
  const [labelIds, setLabelIds] = useState(initialLabelIds)
  // "YYYY-MM-DD", or empty for none (what the date input holds).
  const initialTargetDate = card?.targetDate ?? ''
  const [targetDate, setTargetDate] = useState(initialTargetDate)
  // The editor normalises the Markdown it loads; compare against that, not the
  // raw stored text, or opening a card would count as a change.
  const [detailsBaseline, setDetailsBaseline] = useState<string | null>(null)
  // What a confirmed discard of unsent text goes on to do: close the dialog,
  // switch from view to edit, or save the card.
  const [pendingDiscard, setPendingDiscard] = useState<'close' | 'edit' | 'save' | null>(null)
  const discardOpen = pendingDiscard !== null

  const isEditing = mode !== 'view'
  const cardDirty =
    isEditing &&
    (title !== initialTitle ||
      columnId !== initialColumnId ||
      targetDate !== initialTargetDate ||
      labelIds.length !== initialLabelIds.length ||
      labelIds.some((labelId) => !initialLabelIds.includes(labelId)) ||
      (detailsBaseline !== null && details !== detailsBaseline))
  const isDirty = cardDirty || messagesDirty
  const canSave =
    title.trim().length > 0 &&
    title.length <= CARD_TITLE_MAX_LENGTH &&
    details.length <= CARD_DETAILS_MAX_LENGTH

  const requestClose = () => {
    if (isDirty) {
      setPendingDiscard('close')
      return
    }
    onClose()
  }

  const requestEdit = () => {
    if (messagesDirty) {
      setPendingDiscard('edit')
      return
    }
    startEditing()
  }

  // Edit opens on the card's details; the thread is a tab away.
  const startEditing = () => {
    setTab('details')
    setMode('edit')
  }

  const openTab = (next: CardDialogTab) => {
    setTab(next)
    if (next === 'messages') {
      setMessagesOpened(true)
    } else if (next === 'files') {
      setFilesOpened(true)
    }
  }

  const handleMessageCount = (count: number) => {
    setMessageCount(count)
    onMessageCountChange?.(count)
  }

  const handleAttachmentCount = (count: number) => {
    setAttachmentCount(count)
    onAttachmentCountChange?.(count)
  }

  const commitSave = () => {
    onSave(title.trim(), details.trim(), columnId, labelIds, targetDate || null)
    onClose()
  }

  const save = () => {
    if (!canSave) {
      return
    }
    // Saving closes the dialog, which would silently drop an unsent message.
    if (messagesDirty) {
      setPendingDiscard('save')
      return
    }
    commitSave()
  }

  const toggleLabel = (labelId: string) =>
    setLabelIds((ids) =>
      ids.includes(labelId) ? ids.filter((id) => id !== labelId) : [...ids, labelId],
    )

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    save()
  }

  // Listen on window, not the overlay: a click on the backdrop moves focus to
  // <body>, and Esc must still close the dialog from there.
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (discardOpen) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      requestClose()
    } else if (
      event.key === 'Enter' &&
      (event.metaKey || event.ctrlKey) &&
      isEditing &&
      // Already handled: Cmd/Ctrl+Enter in a message box sends the message.
      !event.defaultPrevented
    ) {
      event.preventDefault()
      save()
    }
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (typeof document === 'undefined') {
    return null
  }

  const heading = {
    create: t.cardDialog.newCard,
    edit: t.cardDialog.editCard,
    view: t.cardDialog.viewCard,
  }[mode]

  // Details | Messages | Files, for a card that exists (view and edit, not create).
  const tabs: CardDialogTab[] = [
    'details',
    ...(messages ? (['messages'] as const) : []),
    ...(attachments ? (['files'] as const) : []),
  ]
  const tabLabels: Record<CardDialogTab, string> = {
    details: t.cardDialog.details,
    messages: t.cardDialog.messages(messageCount),
    files: t.cardDialog.files(attachmentCount),
  }
  const tabBar =
    card && tabs.length > 1 ? (
      <div role='tablist' aria-label={t.cardDialog.sections} className='flex gap-1 border-b border-black/10'>
        {tabs.map((name) => (
          <button
            key={name}
            type='button'
            role='tab'
            aria-selected={tab === name}
            onClick={() => openTab(name)}
            className={clsx(
              '-mb-px border-b-2 px-2 py-2 text-xs font-semibold tracking-wide whitespace-nowrap uppercase transition sm:px-3',
              tab === name
                ? 'border-[var(--primary-blue)] text-[var(--primary-blue)]'
                : 'border-transparent text-[var(--gray-text)] hover:text-[var(--navy-dark)]',
            )}
          >
            {tabLabels[name]}
          </button>
        ))}
      </div>
    ) : null

  const thread =
    card && messages && messagesOpened ? (
      <div hidden={tab !== 'messages'}>
        <CardMessages
          cardId={card.id}
          source={messages}
          onCountChange={handleMessageCount}
          onDirtyChange={setMessagesDirty}
        />
      </div>
    ) : null

  const filesPanel =
    card && attachments && filesOpened ? (
      <div hidden={tab !== 'files'}>
        <CardFiles
          cardId={card.id}
          source={attachments}
          active={tab === 'files' && !discardOpen}
          onCountChange={handleAttachmentCount}
        />
      </div>
    ) : null

  return createPortal(
    // No close on backdrop click: a text selection that ends outside the panel
    // fires its click on the backdrop. Close with Esc, the X, or Cancel/Close.
    <div className='fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/25 p-4 backdrop-blur-sm'>
      {/* sm:my-auto centres the panel but, unlike items-center, lets a panel
          taller than the screen start at the top and scroll instead of being
          clipped above the viewport. */}
      <div
        role='dialog'
        aria-modal='true'
        aria-label={heading}
        className='w-full max-w-2xl rounded-xl border border-[var(--card-border-light)] bg-[var(--card-white)] p-6 shadow-[0_20px_48px_rgba(3,33,71,0.4)] backdrop-blur sm:my-auto'
      >
        <div className='flex items-center justify-between gap-3'>
          <h3 className='text-xs font-semibold uppercase tracking-[0.2em] text-[var(--gray-text)]'>
            {heading}
          </h3>
          <button
            type='button'
            onClick={requestClose}
            aria-label={t.common.closeDialog}
            className='rounded-full p-1.5 text-black/50 transition hover:bg-black/5 hover:text-black'
          >
            <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' className='h-4 w-4' aria-hidden='true'>
              <path d='M18 6 6 18M6 6l12 12' />
            </svg>
          </button>
        </div>

        {isEditing ? (
          <form onSubmit={handleSubmit} className='mt-4 space-y-4'>
            <div>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t.cardDialog.title}
                aria-label={t.cardDialog.title}
                maxLength={CARD_TITLE_MAX_LENGTH}
                autoFocus
                className='w-full rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 font-display text-base font-semibold text-[var(--primary-blue)] outline-none transition focus:border-[var(--primary-blue)]'
              />
              <div className='mt-1 flex justify-end'>
                <Counter length={title.length} max={CARD_TITLE_MAX_LENGTH} />
              </div>
            </div>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              {/* The board's labels: filled when the card has one, outlined when not. */}
              {labels.length > 0 ? (
                <div role='group' aria-label={t.labels.title} className='flex flex-wrap gap-1.5'>
                  {labels.map((label) => {
                    const applied = labelIds.includes(label.id)
                    const { hex, text } = LABEL_COLORS[label.color]
                    return (
                      <button
                        key={label.id}
                        type='button'
                        onClick={() => toggleLabel(label.id)}
                        aria-pressed={applied}
                        className='rounded-full border px-2.5 py-0.5 text-xs font-semibold transition'
                        style={
                          applied
                            ? { backgroundColor: hex, borderColor: hex, color: text }
                            : { borderColor: hex, color: 'var(--gray-text)' }
                        }
                      >
                        {label.name}
                      </button>
                    )
                  })}
                </div>
              ) : null}
              <div className='ml-auto flex flex-wrap items-center justify-end gap-2'>
                {/* Optional; a native date picker, which phones handle well. The
                    clear button matters on browsers whose picker has none. */}
                <div className='flex items-center gap-1'>
                  <input
                    type='date'
                    value={targetDate}
                    onChange={(event) => setTargetDate(event.target.value)}
                    aria-label={t.card.targetDate}
                    title={t.card.targetDate}
                    className='rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm text-[var(--navy-dark)] outline-none transition focus:border-[var(--primary-blue)]'
                  />
                  {targetDate ? (
                    <button
                      type='button'
                      onClick={() => setTargetDate('')}
                      aria-label={t.card.clearTargetDate}
                      className='rounded-full p-1.5 text-black/50 transition hover:bg-black/5 hover:text-black'
                    >
                      <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' className='h-3.5 w-3.5' aria-hidden='true'>
                        <path d='M18 6 6 18M6 6l12 12' />
                      </svg>
                    </button>
                  ) : null}
                </div>
                <select
                  value={columnId}
                  onChange={(event) => setColumnId(event.target.value)}
                  aria-label={t.cardDialog.status}
                  className='min-w-44 rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm text-[var(--navy-dark)] outline-none transition focus:border-[var(--primary-blue)]'
                >
                  {columns.map((column) => (
                    <option key={column.id} value={column.id}>
                      {columnName(t, column)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {tabBar}
            <div hidden={tab !== 'details'}>
              <RichTextEditor
                initialMarkdown={initialDetails}
                onReady={(markdown) => {
                  setDetailsBaseline(markdown)
                  setDetails(markdown)
                }}
                onChange={setDetails}
                ariaLabel={t.editor.details}
              />
              <div className='mt-1 flex justify-end gap-3'>
                <span className='mr-auto hidden text-xs text-black/40 sm:inline'>
                  {t.cardDialog.shortcuts}
                </span>
                <Counter length={details.length} max={CARD_DETAILS_MAX_LENGTH} />
              </div>
            </div>
            {thread}
            {filesPanel}
            <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2'>
              <CreatedLine card={card} />
              <div className='ml-auto flex gap-2'>
                <button
                  type='button'
                  onClick={requestClose}
                  className='rounded-full border border-[var(--stroke)] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--gray-text)] transition hover:text-[var(--navy-dark)]'
                >
                  {t.common.cancel}
                </button>
                <button
                  type='submit'
                  disabled={!canSave}
                  className='rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40'
                >
                  {mode === 'create' ? t.cardDialog.addCard : t.common.save}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className='mt-4 space-y-4'>
            <h2 className='font-display text-xl font-semibold break-words text-[var(--primary-blue)]'>
              {title}
            </h2>
            {tabBar}
            <div hidden={tab !== 'details'} className='space-y-4'>
              {/* Same footprint as the editor, so a long description scrolls
                  here instead of pushing the dialog past the screen. */}
              <div className='max-h-[50vh] min-h-[12rem] overflow-y-auto rounded-xl border border-[var(--stroke)] bg-white/60 px-3 py-2'>
                {initialDetails ? (
                  <MarkdownContent markdown={initialDetails} />
                ) : (
                  <p className='text-sm text-black/40'>{t.cardDialog.noDescription}</p>
                )}
              </div>
              {/* Labels left, target date right, like the edit row. In Done the
                  date stays but loses its color: a finished card is never late. */}
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <LabelChips labels={labelsOf(labels, card?.labelIds)} />
                {initialTargetDate ? (
                  <TargetDateBadge
                    targetDate={initialTargetDate}
                    finished={isDoneColumn(initialColumnId)}
                    className='ml-auto'
                  />
                ) : null}
              </div>
            </div>
            {thread}
            {filesPanel}
            <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2'>
              <CreatedLine card={card} />
              <div className='ml-auto flex gap-2'>
                <button
                  type='button'
                  onClick={requestClose}
                  className='rounded-full border border-[var(--stroke)] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--gray-text)] transition hover:text-[var(--navy-dark)]'
                >
                  {t.common.close}
                </button>
                <button
                  type='button'
                  onClick={requestEdit}
                  autoFocus
                  className='rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white transition hover:brightness-110'
                >
                  {t.common.edit}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={discardOpen}
        title={
          messagesDirty && (pendingDiscard !== 'close' || !cardDirty)
            ? t.cardDialog.discardMessageTitle
            : t.cardDialog.discardChangesTitle
        }
        message={
          pendingDiscard === 'save'
            ? t.cardDialog.discardOnSave
            : pendingDiscard === 'close' && cardDirty && messagesDirty
              ? t.cardDialog.discardBoth
              : messagesDirty
                ? t.cardDialog.discardMessage
                : t.cardDialog.discardChanges
        }
        confirmLabel={
          pendingDiscard === 'save' ? t.cardDialog.discardAndSave : t.cardDialog.discard
        }
        cancelLabel={t.cardDialog.keepEditing}
        onConfirm={() => {
          setPendingDiscard(null)
          if (pendingDiscard === 'edit') {
            startEditing()
          } else if (pendingDiscard === 'save') {
            commitSave()
          } else {
            onClose()
          }
        }}
        onCancel={() => setPendingDiscard(null)}
      />
    </div>,
    document.body,
  )
}
