import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CardDialog } from '@/components/CardDialog'
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_CARD,
  createDemoAttachments,
  type AttachmentsSource,
  type CardAttachment,
} from '@/lib/attachments'

const card = { id: 'card-1', title: 'Files card', details: '', attachmentCount: 0 }
const board = {
  columns: [{ id: 'col-backlog', title: 'Backlog', cardIds: [] }],
  initialColumnId: 'col-backlog',
  labels: [],
  card,
  onSave: vi.fn(),
}

const png = (name = 'shot.png') => new File(['png'], name, { type: 'image/png' })
const pdf = (name = 'spec.pdf') => new File(['pdf'], name, { type: 'application/pdf' })

const attachment = (overrides: Partial<CardAttachment>): CardAttachment => ({
  id: 'att-1',
  filename: 'diagram.png',
  contentType: 'image/png',
  size: 2048,
  uploader: 'alex@example.com',
  mine: false,
  canDelete: false,
  // Local 09:17 of the current year, so the text holds in any time zone.
  createdAt: new Date(new Date().getFullYear(), 8, 17, 9, 17).toISOString(),
  ...overrides,
})

// A source that starts from the given files and then behaves like the demo store.
const sourceWith = (initial: CardAttachment[]): AttachmentsSource => {
  const demo = createDemoAttachments()
  let extra: CardAttachment[] = initial
  return {
    ...demo,
    list: async (cardId) => [...extra, ...(await demo.list(cardId))],
    upload: async (cardId, file, onProgress) => [...extra, ...(await demo.upload(cardId, file, onProgress))],
    remove: async (cardId, attachmentId) => {
      extra = extra.filter((item) => item.id !== attachmentId)
      return [...extra, ...(await demo.remove(cardId, attachmentId))]
    },
    url: (cardId, attachmentId, download) => `/files/${attachmentId}${download ? '?download' : ''}`,
  }
}

const openFiles = (source: AttachmentsSource, onClose = vi.fn(), onCount = vi.fn()) =>
  render(
    <CardDialog
      {...board}
      initialMode='view'
      initialTab='files'
      attachments={source}
      onClose={onClose}
      onAttachmentCountChange={onCount}
    />,
  )

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:file')
  URL.revokeObjectURL = vi.fn()
})

describe('Card files', () => {
  it('lists the files with who uploaded them, and offers Delete only where allowed', async () => {
    openFiles(
      sourceWith([
        attachment({ id: 'att-1', filename: 'diagram.png' }),
        attachment({ id: 'att-2', filename: 'spec.pdf', contentType: 'application/pdf', size: 3 * 1024 * 1024, uploader: null, canDelete: true }),
      ]),
    )

    const files = await screen.findByRole('list', { name: 'Files' })
    const [image, document] = within(files).getAllByRole('listitem')
    expect(within(image).getByText('diagram.png')).toBeInTheDocument()
    expect(within(image).getByText(/2 KB/)).toHaveTextContent('2 KB · alex')
    expect(within(image).queryByRole('button', { name: /^Delete/ })).toBeNull()
    expect(within(image).getByRole('link', { name: 'Download diagram.png' })).toHaveAttribute(
      'href',
      '/files/att-1?download',
    )
    // A PDF opens in a new tab rather than the image viewer.
    expect(within(document).getByRole('link', { name: 'Open spec.pdf' })).toHaveAttribute('target', '_blank')
    expect(within(document).getByText(/3.0 MB/)).toHaveTextContent('3.0 MB · a deleted user')
    expect(screen.getByRole('tab', { name: 'Files (2)' })).toHaveAttribute('aria-selected', 'true')
  })

  it('uploads chosen files, and refuses the wrong type or a file over 10 MB', async () => {
    const onCount = vi.fn()
    openFiles(sourceWith([]), vi.fn(), onCount)
    await screen.findByText('No files yet.')

    const tooBig = png('huge.png')
    Object.defineProperty(tooBig, 'size', { value: ATTACHMENT_MAX_BYTES + 1 })
    const svg = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })
    await userEvent.upload(screen.getByLabelText('Choose files'), [png(), pdf(), tooBig, svg], {
      applyAccept: false,
    })

    const files = await screen.findByRole('list', { name: 'Files' })
    await waitFor(() => expect(within(files).getAllByRole('listitem')).toHaveLength(2))
    expect(screen.getByRole('tab', { name: 'Files (2)' })).toBeInTheDocument()
    expect(onCount).toHaveBeenLastCalledWith(2)
    expect(screen.getByText(/2\/20/)).toBeInTheDocument()

    const uploads = screen.getByRole('list', { name: 'Uploads' })
    expect(within(uploads).getByText('Files can be at most 10 MB')).toBeInTheDocument()
    expect(
      within(uploads).getByText('Only PDF, PNG, JPG, GIF, or WEBP files can be attached'),
    ).toBeInTheDocument()
    await userEvent.click(within(uploads).getByRole('button', { name: 'Dismiss logo.svg' }))
    await userEvent.click(within(uploads).getByRole('button', { name: 'Dismiss huge.png' }))
    expect(screen.queryByRole('list', { name: 'Uploads' })).toBeNull()
  })

  it('stops at 20 files a card', async () => {
    openFiles(
      sourceWith(
        Array.from({ length: ATTACHMENTS_PER_CARD - 1 }, (_, index) =>
          attachment({ id: `att-${index}`, filename: `file-${index}.png` }),
        ),
      ),
    )
    await screen.findByRole('list', { name: 'Files' })

    await userEvent.upload(screen.getByLabelText('Choose files'), [png('last.png'), png('extra.png')])

    expect(await screen.findByText('A card can have at most 20 files')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'choose files' })).toBeDisabled())
    expect(within(screen.getByRole('list', { name: 'Files' })).getByText('last.png')).toBeInTheDocument()
  })

  it('attaches a pasted screenshot and a dropped file', async () => {
    openFiles(sourceWith([]))
    await screen.findByText('No files yet.')

    // Each name shows in the uploads first, then in the files once it is up.
    const uploaded = async (name: string) =>
      within(await screen.findByRole('list', { name: 'Files' })).findByText(name)

    fireEvent.paste(window, { clipboardData: { files: [png('image.png')] } })
    expect(await uploaded('image.png')).toBeInTheDocument()

    fireEvent.drop(screen.getByText(/Drop files here/), {
      dataTransfer: { files: [pdf('dropped.pdf')], types: ['Files'] },
    })
    expect(await uploaded('dropped.pdf')).toBeInTheDocument()
  })

  it('deletes a file after asking', async () => {
    openFiles(sourceWith([attachment({ id: 'att-1', filename: 'mine.png', mine: true, canDelete: true })]))

    await userEvent.click(await screen.findByRole('button', { name: 'Delete mine.png' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete mine.png' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('No files yet.')).toBeInTheDocument()
  })

  it('shows images in a viewer that Esc closes without closing the card', async () => {
    const onClose = vi.fn()
    openFiles(
      sourceWith([
        attachment({ id: 'att-1', filename: 'one.png' }),
        attachment({ id: 'att-2', filename: 'two.png' }),
      ]),
      onClose,
    )

    await userEvent.click(await screen.findByRole('button', { name: 'View one.png' }))
    const viewer = screen.getByRole('dialog', { name: 'one.png' })
    expect(within(viewer).getByRole('img', { name: 'one.png' })).toHaveAttribute('src', '/files/att-1')

    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('dialog', { name: 'two.png' })).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'two.png' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Card details' })).toBeInTheDocument()
  })
})
