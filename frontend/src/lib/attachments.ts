import { createId } from '@/lib/kanban'

// A file attached to a card. `uploader` is the uploader's email, null once that
// user is deleted; `mine` marks the signed-in user's own uploads; `canDelete`
// the ones they may delete (their own, or any on a board they own).
export type CardAttachment = {
  id: string
  filename: string
  contentType: string
  size: number
  uploader: string | null
  // The uploader's nickname, when they set one.
  uploaderNickname?: string | null
  mine: boolean
  canDelete: boolean
  createdAt: string
}

// Where a card's files live: the API on the integrated app, memory in the demo.
// Every change returns the card's refreshed list, oldest first. `url` is where
// a file is shown (inline) or, with `download`, saved.
export type AttachmentsSource = {
  list: (cardId: string) => Promise<CardAttachment[]>
  upload: (
    cardId: string,
    file: File,
    onProgress: (fraction: number) => void,
  ) => Promise<CardAttachment[]>
  remove: (cardId: string, attachmentId: string) => Promise<CardAttachment[]>
  url: (cardId: string, attachmentId: string, download?: boolean) => string
}

// The same limits the server enforces; checked here first so a wrong file is
// refused before it is sent.
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
export const ATTACHMENTS_PER_CARD = 20
const ALLOWED: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}
// For the file picker's `accept`.
export const ATTACHMENT_ACCEPT = Object.keys(ALLOWED)
  .map((extension) => `.${extension}`)
  .join(',')

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''

// Why a file cannot be attached ("full": the card has no room left). The texts
// are in src/i18n.
export type AttachmentProblem = 'type' | 'size' | 'empty' | 'full'

// What is wrong with a file, or null when it can be attached. Pasted screenshots
// come without a useful name, so their type is enough.
export const attachmentProblem = (file: File): AttachmentProblem | null => {
  const allowed =
    Object.hasOwn(ALLOWED, extensionOf(file.name)) || Object.values(ALLOWED).includes(file.type)
  if (!allowed) {
    return 'type'
  }
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return 'size'
  }
  if (file.size === 0) {
    return 'empty'
  }
  return null
}

export const isImage = (attachment: Pick<CardAttachment, 'contentType'>) =>
  attachment.contentType.startsWith('image/')

// "820 KB", "3.4 MB".
export const formatFileSize = (bytes: number) => {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// The demo's files: in memory as object URLs, gone on reload, like the demo
// board itself.
export const createDemoAttachments = (): AttachmentsSource => {
  const lists: Record<string, CardAttachment[]> = {}
  const urls: Record<string, string> = {}
  const list = (cardId: string) => (lists[cardId] ??= [])
  const snapshot = (cardId: string) => Promise.resolve([...list(cardId)])

  return {
    list: snapshot,
    upload: (cardId, file, onProgress) => {
      // CardFiles checks the limits before uploading; this only guards the demo.
      if (attachmentProblem(file) || list(cardId).length >= ATTACHMENTS_PER_CARD) {
        return Promise.reject(new Error())
      }
      const id = createId('att')
      urls[id] = URL.createObjectURL(file)
      list(cardId).push({
        id,
        filename: file.name,
        contentType: ALLOWED[extensionOf(file.name)] ?? file.type,
        size: file.size,
        uploader: 'demo',
        mine: true,
        canDelete: true,
        createdAt: new Date().toISOString(),
      })
      onProgress(1)
      return snapshot(cardId)
    },
    remove: (cardId, attachmentId) => {
      URL.revokeObjectURL(urls[attachmentId])
      delete urls[attachmentId]
      lists[cardId] = list(cardId).filter((attachment) => attachment.id !== attachmentId)
      return snapshot(cardId)
    },
    url: (_cardId, attachmentId) => urls[attachmentId] ?? '',
  }
}
