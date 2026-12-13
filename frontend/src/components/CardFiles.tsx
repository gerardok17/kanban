'use client'

import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { formatDateTime } from '@/lib/dates'
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENTS_PER_CARD,
  attachmentProblem,
  formatFileSize,
  isImage,
  type AttachmentsSource,
  type CardAttachment,
} from '@/lib/attachments'

type CardFilesProps = {
  cardId: string
  source: AttachmentsSource
  // Whether the Files tab is showing: only then does a paste attach files.
  active: boolean
  // The list's size after every load and change, to keep the board's count true.
  onCountChange: (count: number) => void
}

// A file on its way up, or one that was refused (with the reason).
type Upload = { key: number; name: string; progress: number; error?: string }

const smallButtonClass =
  'rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)] transition hover:bg-black/5 hover:text-[var(--navy-dark)]'

const hasFiles = (event: { dataTransfer: DataTransfer | null }) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files')

const FileIcon = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' className='h-8 w-8' aria-hidden='true'>
    <path d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z' />
    <path d='M14 2v6h6' />
  </svg>
)

// A card's files: a drop zone (drop, paste, or choose), the files as a grid of
// previews, and the uploads in flight. Images open in a viewer, PDFs in a new
// tab. Uploads run one at a time and keep going if the dialog closes.
export const CardFiles = ({ cardId, source, active, onCountChange }: CardFilesProps) => {
  const [files, setFiles] = useState<CardAttachment[] | null>(null)
  const [error, setError] = useState('')
  const [uploads, setUploads] = useState<Upload[]>([])
  const [dragging, setDragging] = useState(false)
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null)
  const [viewingId, setViewingId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const nextKey = useRef(0)

  const reportCount = useEffectEvent((count: number) => onCountChange(count))

  useEffect(() => {
    let active = true
    source
      .list(cardId)
      .then((list) => {
        if (active) {
          setFiles(list)
          reportCount(list.length)
        }
      })
      .catch(() => {
        if (active) {
          setError('Unable to load the files. Please try again.')
        }
      })
    return () => {
      active = false
    }
  }, [cardId, source])

  const received = (list: CardAttachment[]) => {
    setFiles(list)
    setError('')
    onCountChange(list.length)
  }

  const updateUpload = (key: number, change: Partial<Upload>) =>
    setUploads((prev) => prev.map((upload) => (upload.key === key ? { ...upload, ...change } : upload)))

  const addFiles = async (picked: File[]) => {
    if (picked.length === 0) {
      return
    }
    // Room left on the card, counting the uploads already on their way.
    let room =
      ATTACHMENTS_PER_CARD - (files?.length ?? 0) - uploads.filter((upload) => !upload.error).length
    const batch = picked.map((file) => {
      const problem =
        attachmentProblem(file) ?? (room > 0 ? null : `A card can have at most ${ATTACHMENTS_PER_CARD} files`)
      if (!problem) {
        room -= 1
      }
      return { file, key: nextKey.current++, problem }
    })
    setUploads((prev) => [
      ...prev,
      ...batch.map(({ file, key, problem }) => ({
        key,
        name: file.name,
        progress: 0,
        error: problem ?? undefined,
      })),
    ])
    for (const { file, key, problem } of batch) {
      if (problem) {
        continue
      }
      try {
        received(await source.upload(cardId, file, (progress) => updateUpload(key, { progress })))
        setUploads((prev) => prev.filter((upload) => upload.key !== key))
      } catch (uploadError) {
        updateUpload(key, {
          error: uploadError instanceof Error ? uploadError.message : 'Unable to upload this file.',
        })
      }
    }
  }

  // Paste a screenshot (or copied files) while the tab is showing.
  const handlePaste = useEffectEvent((event: ClipboardEvent) => {
    const pasted = Array.from(event.clipboardData?.files ?? [])
    if (pasted.length > 0) {
      event.preventDefault()
      void addFiles(pasted)
    }
  })
  useEffect(() => {
    if (!active) {
      return
    }
    const onPaste = (event: ClipboardEvent) => handlePaste(event)
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [active])

  // A file dropped just outside the zone would make the browser open it and
  // leave the board; swallow those drops while this list is mounted.
  useEffect(() => {
    const swallow = (event: globalThis.DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault()
      }
    }
    window.addEventListener('dragover', swallow)
    window.addEventListener('drop', swallow)
    return () => {
      window.removeEventListener('dragover', swallow)
      window.removeEventListener('drop', swallow)
    }
  }, [])

  const handleDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    void addFiles(Array.from(event.dataTransfer.files))
  }

  const remove = async (attachmentId: string) => {
    setConfirmingDeleteId(null)
    try {
      received(await source.remove(cardId, attachmentId))
    } catch {
      setError('Unable to delete the file. Please try again.')
    }
  }

  const count = files?.length ?? 0
  const full = count >= ATTACHMENTS_PER_CARD
  const images = (files ?? []).filter(isImage)

  return (
    <div className='space-y-3'>
      <div
        onDragOver={(event) => {
          if (hasFiles(event)) {
            event.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={clsx(
          'rounded-xl border-2 border-dashed px-4 py-4 text-center transition',
          dragging
            ? 'border-[var(--primary-blue)] bg-[var(--primary-blue)]/5'
            : 'border-[var(--stroke)] bg-white/60',
        )}
      >
        <p className='text-sm text-[var(--navy-dark)]'>
          Drop files here, paste a screenshot, or{' '}
          <button
            type='button'
            onClick={() => inputRef.current?.click()}
            disabled={full}
            className='font-semibold text-[var(--primary-blue)] underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40'
          >
            choose files
          </button>
        </p>
        <p className='mt-1 text-xs text-[var(--gray-text)]'>
          PDF, PNG, JPG, GIF, or WEBP · up to 10 MB each ·{' '}
          <span className='tabular-nums'>
            {count}/{ATTACHMENTS_PER_CARD}
          </span>{' '}
          files
        </p>
        <input
          ref={inputRef}
          type='file'
          multiple
          accept={ATTACHMENT_ACCEPT}
          aria-label='Choose files'
          className='hidden'
          onChange={(event) => {
            void addFiles(Array.from(event.target.files ?? []))
            event.target.value = ''
          }}
        />
      </div>

      {uploads.length > 0 ? (
        <ul aria-label='Uploads' className='space-y-1'>
          {uploads.map((upload) => (
            <li key={upload.key} className='rounded-lg border border-black/5 bg-white/80 px-3 py-1.5 text-xs'>
              <div className='flex items-center justify-between gap-2'>
                <span className='truncate font-semibold text-[var(--navy-dark)]' title={upload.name}>
                  {upload.name}
                </span>
                {upload.error ? (
                  <button
                    type='button'
                    onClick={() => setUploads((prev) => prev.filter((item) => item.key !== upload.key))}
                    aria-label={`Dismiss ${upload.name}`}
                    className={smallButtonClass}
                  >
                    Dismiss
                  </button>
                ) : (
                  <span className='tabular-nums text-[var(--gray-text)]'>
                    {Math.round(upload.progress * 100)}%
                  </span>
                )}
              </div>
              {upload.error ? (
                <p role='alert' className='mt-0.5 text-[var(--accent-red)]'>
                  {upload.error}
                </p>
              ) : (
                <div
                  role='progressbar'
                  aria-label={`Uploading ${upload.name}`}
                  aria-valuenow={Math.round(upload.progress * 100)}
                  className='mt-1 h-1 overflow-hidden rounded-full bg-black/10'
                >
                  <div
                    className='h-full rounded-full bg-[var(--primary-blue)] transition-[width]'
                    style={{ width: `${upload.progress * 100}%` }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      <div className='max-h-[40vh] min-h-[8rem] overflow-y-auto rounded-xl border border-[var(--stroke)] bg-white/60 p-2'>
        {files === null && !error ? <p className='px-1 py-1 text-sm text-black/40'>Loading files...</p> : null}
        {files?.length === 0 ? <p className='px-1 py-1 text-sm text-black/40'>No files yet.</p> : null}
        {files && files.length > 0 ? (
          <ul aria-label='Files' className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
            {files.map((file) => (
              <li key={file.id} className='flex flex-col overflow-hidden rounded-lg border border-black/5 bg-white/80'>
                {isImage(file) ? (
                  <button
                    type='button'
                    onClick={() => setViewingId(file.id)}
                    aria-label={`View ${file.filename}`}
                    className='h-24 w-full bg-black/5'
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- static export, served by the API */}
                    <img
                      src={source.url(cardId, file.id)}
                      alt=''
                      loading='lazy'
                      className='h-full w-full object-cover'
                    />
                  </button>
                ) : (
                  <a
                    href={source.url(cardId, file.id)}
                    target='_blank'
                    rel='noopener noreferrer'
                    aria-label={`Open ${file.filename}`}
                    className='flex h-24 w-full flex-col items-center justify-center gap-1 bg-black/5 text-[var(--primary-blue)] transition hover:bg-[var(--primary-blue)]/10'
                  >
                    <FileIcon />
                    <span className='text-[10px] font-semibold uppercase tracking-wide'>PDF</span>
                  </a>
                )}
                <div className='flex flex-1 flex-col gap-0.5 px-2 py-1.5'>
                  <p className='truncate text-xs font-semibold text-[var(--navy-dark)]' title={file.filename}>
                    {file.filename}
                  </p>
                  <p className='truncate text-[11px] text-[var(--gray-text)]'>
                    {formatFileSize(file.size)} ·{' '}
                    {file.uploader ? (
                      <span title={file.uploader}>{file.uploader.split('@')[0]}</span>
                    ) : (
                      'a deleted user'
                    )}
                  </p>
                  <p className='text-[11px] text-[var(--gray-text)]'>{formatDateTime(file.createdAt)}</p>
                  {confirmingDeleteId === file.id ? (
                    <div className='mt-auto flex items-center gap-1 pt-1 text-[11px] text-[var(--gray-text)]'>
                      Delete?
                      <button
                        type='button'
                        onClick={() => void remove(file.id)}
                        className='rounded-full px-2 py-0.5 text-xs font-semibold text-[var(--accent-red)] transition hover:bg-[var(--accent-red)]/10'
                      >
                        Delete
                      </button>
                      <button type='button' onClick={() => setConfirmingDeleteId(null)} className={smallButtonClass}>
                        Keep
                      </button>
                    </div>
                  ) : (
                    <div className='mt-auto flex items-center gap-1 pt-1'>
                      <a
                        href={source.url(cardId, file.id, true)}
                        download={file.filename}
                        aria-label={`Download ${file.filename}`}
                        className={smallButtonClass}
                      >
                        Download
                      </a>
                      {file.canDelete ? (
                        <button
                          type='button'
                          onClick={() => setConfirmingDeleteId(file.id)}
                          aria-label={`Delete ${file.filename}`}
                          className={smallButtonClass}
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {error ? (
        <p role='alert' className='text-xs font-semibold text-[var(--accent-red)]'>
          {error}
        </p>
      ) : null}

      {viewingId ? (
        <ImageViewer
          images={images}
          initialId={viewingId}
          urlFor={(id, download) => source.url(cardId, id, download)}
          onClose={() => setViewingId(null)}
        />
      ) : null}
    </div>
  )
}

type ImageViewerProps = {
  images: CardAttachment[]
  initialId: string
  urlFor: (attachmentId: string, download?: boolean) => string
  onClose: () => void
}

// A card's images at full size, over the card dialog: arrows (or the arrow
// keys) step through them; Esc or a click outside the image closes it.
const ImageViewer = ({ images, initialId, urlFor, onClose }: ImageViewerProps) => {
  const [index, setIndex] = useState(() =>
    Math.max(0, images.findIndex((image) => image.id === initialId)),
  )
  const image = images[index]
  const step = (by: number) => setIndex((current) => (current + by + images.length) % images.length)

  // Capture phase, and stop it there: Esc closes the viewer, not the card dialog.
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    } else if (event.key === 'ArrowRight' && images.length > 1) {
      step(1)
    } else if (event.key === 'ArrowLeft' && images.length > 1) {
      step(-1)
    }
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  if (!image) {
    return null
  }

  const navButtonClass =
    'rounded-full bg-white/15 p-2 text-white transition hover:bg-white/30'

  return createPortal(
    <div
      role='dialog'
      aria-modal='true'
      aria-label={image.filename}
      onClick={onClose}
      className='fixed inset-0 z-[95] flex flex-col items-center justify-center gap-3 bg-black/80 p-4'
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className='flex w-full max-w-5xl items-center justify-between gap-3 text-sm text-white'
      >
        <span className='truncate font-semibold' title={image.filename}>
          {image.filename}
          {images.length > 1 ? (
            <span className='ml-2 font-normal text-white/60 tabular-nums'>
              {index + 1}/{images.length}
            </span>
          ) : null}
        </span>
        <div className='flex shrink-0 items-center gap-2'>
          <a href={urlFor(image.id)} target='_blank' rel='noopener noreferrer' className='rounded-full px-3 py-1 text-xs font-semibold hover:bg-white/15'>
            Open in new tab
          </a>
          <a href={urlFor(image.id, true)} download={image.filename} className='rounded-full px-3 py-1 text-xs font-semibold hover:bg-white/15'>
            Download
          </a>
          <button type='button' onClick={onClose} aria-label='Close viewer' className={navButtonClass}>
            <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' className='h-4 w-4' aria-hidden='true'>
              <path d='M18 6 6 18M6 6l12 12' />
            </svg>
          </button>
        </div>
      </div>
      <div className='flex w-full max-w-5xl items-center justify-center gap-3'>
        {images.length > 1 ? (
          <button
            type='button'
            onClick={(event) => {
              event.stopPropagation()
              step(-1)
            }}
            aria-label='Previous image'
            className={navButtonClass}
          >
            <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' className='h-5 w-5' aria-hidden='true'>
              <path d='m15 18-6-6 6-6' />
            </svg>
          </button>
        ) : null}
        {/* eslint-disable-next-line @next/next/no-img-element -- static export, served by the API */}
        <img
          src={urlFor(image.id)}
          alt={image.filename}
          onClick={(event) => event.stopPropagation()}
          className='max-h-[80vh] max-w-full rounded-lg object-contain shadow-2xl'
        />
        {images.length > 1 ? (
          <button
            type='button'
            onClick={(event) => {
              event.stopPropagation()
              step(1)
            }}
            aria-label='Next image'
            className={navButtonClass}
          >
            <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' className='h-5 w-5' aria-hidden='true'>
              <path d='m9 18 6-6-6-6' />
            </svg>
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
