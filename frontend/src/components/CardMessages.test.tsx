import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CardDialog } from '@/components/CardDialog'
import { CARD_MESSAGE_MAX_LENGTH } from '@/lib/cardEditor'
import { createDemoMessages, type CardMessage, type MessagesSource } from '@/lib/messages'

const card = { id: 'card-1', title: 'Thread card', details: '', messageCount: 1 }
const board = {
  columns: [{ id: 'col-backlog', title: 'Backlog', cardIds: [] }],
  initialColumnId: 'col-backlog',
  labels: [],
  card,
  onSave: vi.fn(),
}

const message = (overrides: Partial<CardMessage>): CardMessage => ({
  id: 'msg-1',
  author: 'sam@example.com',
  mine: false,
  body: 'Hello',
  // Local 09:17 of the current year, so the text holds in any time zone.
  createdAt: new Date(new Date().getFullYear(), 8, 17, 9, 17).toISOString(),
  editedAt: null,
  ...overrides,
})

// A source that starts from the given thread and behaves like the demo store.
const sourceWith = async (thread: CardMessage[]): Promise<MessagesSource> => {
  const demo = createDemoMessages()
  for (const item of thread) {
    await demo.post(card.id, item.body)
  }
  return {
    ...demo,
    list: async (cardId) =>
      (await demo.list(cardId)).map((item, index) => ({ ...item, ...thread[index], id: item.id })),
  }
}

const openMessages = (source: MessagesSource, onClose = vi.fn(), onCount = vi.fn()) =>
  render(
    <CardDialog
      {...board}
      initialMode='view'
      initialTab='messages'
      messages={source}
      onClose={onClose}
      onMessageCountChange={onCount}
    />,
  )

describe('Card messages', () => {
  it('shows the thread with its authors, and only your own messages can change', async () => {
    const source = await sourceWith([
      message({ author: 'alex@example.com', body: 'From **Alex**' }),
      message({ author: null, body: 'Orphan' }),
      message({ author: 'demo', mine: true, body: 'Mine' }),
    ])
    openMessages(source)

    const list = await screen.findByRole('list', { name: 'Messages' })
    const items = await within(list).findAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('alex')).toHaveAttribute('title', 'alex@example.com')
    expect(within(items[0]).getByText('Alex').tagName).toBe('STRONG')
    expect(items[0]).toHaveTextContent('@ Sept 17th 09:17')
    expect(items[1]).toHaveTextContent('a deleted user')
    expect(within(items[0]).queryByRole('button', { name: 'Edit message' })).toBeNull()
    expect(within(items[2]).getByRole('button', { name: 'Edit message' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Messages (3)' })).toHaveAttribute('aria-selected', 'true')
  })

  it('sends with the button or Cmd/Ctrl+Enter and reports the new count', async () => {
    const onCount = vi.fn()
    openMessages(createDemoMessages(), vi.fn(), onCount)
    expect(await screen.findByText('No messages yet.')).toBeInTheDocument()

    const composer = screen.getByLabelText('New message')
    expect(composer).toHaveAttribute('maxLength', String(CARD_MESSAGE_MAX_LENGTH))
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toBeDisabled()

    await userEvent.type(composer, '  First  ')
    await userEvent.click(send)
    expect(await screen.findByText('First')).toBeInTheDocument()
    expect(composer).toHaveValue('')

    await userEvent.type(composer, 'Second')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(await screen.findByText('Second')).toBeInTheDocument()
    expect(onCount).toHaveBeenLastCalledWith(2)
    expect(screen.getByRole('tab', { name: 'Messages (2)' })).toBeInTheDocument()
  })

  it('edits and deletes your own message', async () => {
    openMessages(await sourceWith([message({ author: 'demo', mine: true, body: 'Draft' })]))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit message' }))
    const editor = screen.getByRole('textbox', { name: 'Edit message' })
    await userEvent.clear(editor)
    await userEvent.type(editor, 'Final')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Final')).toBeInTheDocument()
    expect(screen.getByText('· edited')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete message' }))
    expect(screen.getByText('Delete this message?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('No messages yet.')).toBeInTheDocument()
  })

  it('asks before an unsent message is lost, on Escape and on Edit', async () => {
    const onClose = vi.fn()
    openMessages(createDemoMessages(), onClose)
    await screen.findByText('No messages yet.')
    await userEvent.type(screen.getByLabelText('New message'), 'Half a thought')

    await userEvent.keyboard('{Escape}')
    expect(screen.getByText('Discard message?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(onClose).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Discard message?')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByLabelText('Card title')).toBeInTheDocument()

    // The thread is gone with the draft, so nothing is left to protect.
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps an unsent message while switching tabs', async () => {
    openMessages(createDemoMessages())
    await screen.findByText('No messages yet.')
    await userEvent.type(screen.getByLabelText('New message'), 'Keep me')
    await userEvent.click(screen.getByRole('tab', { name: 'Details' }))
    expect(screen.getByText('No description.')).toBeVisible()
    await userEvent.click(screen.getByRole('tab', { name: /Messages/ }))
    expect(screen.getByLabelText('New message')).toHaveValue('Keep me')
  })

  it('opens on Details by default and loads the thread only when asked', async () => {
    const source = createDemoMessages()
    const list = vi.spyOn(source, 'list')
    render(<CardDialog {...board} initialMode='view' messages={source} onClose={vi.fn()} />)
    expect(screen.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Messages (1)' })).toBeInTheDocument()
    expect(list).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('tab', { name: 'Messages (1)' }))
    expect(list).toHaveBeenCalledWith('card-1')
  })

  it('has the same tabs in edit mode, between the labels and the editor', async () => {
    const labelled = { ...board, labels: [{ id: 'l1', name: 'Bug', color: 'red' as const, cardCount: 0 }] }
    render(
      <CardDialog {...labelled} initialMode='edit' messages={createDemoMessages()} onClose={vi.fn()} />,
    )
    const labels = screen.getByRole('group', { name: 'Labels' })
    const tabs = screen.getByRole('tablist', { name: 'Card sections' })
    const editor = screen.getByLabelText('Card details')
    expect(labels.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tabs.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true')

    await userEvent.click(screen.getByRole('tab', { name: 'Messages (1)' }))
    expect(await screen.findByLabelText('New message')).toBeVisible()
    expect(editor).not.toBeVisible()
  })

  it('in edit mode, Cmd/Ctrl+Enter in the message box sends the message, not the card', async () => {
    const onSave = vi.fn()
    const onClose = vi.fn()
    render(
      <CardDialog
        {...board}
        onSave={onSave}
        initialMode='edit'
        initialTab='messages'
        messages={createDemoMessages()}
        onClose={onClose}
      />,
    )
    await userEvent.type(await screen.findByLabelText('New message'), 'From edit')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(await screen.findByText('From edit')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('asks before saving the card drops an unsent message', async () => {
    const onSave = vi.fn()
    render(
      <CardDialog
        {...board}
        onSave={onSave}
        initialMode='edit'
        initialTab='messages'
        messages={createDemoMessages()}
        onClose={vi.fn()}
      />,
    )
    await userEvent.type(await screen.findByLabelText('New message'), 'Unsent')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Your unsent message will be lost when the card is saved.')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Discard and save' }))
    expect(onSave).toHaveBeenCalledWith('Thread card', '', 'col-backlog', [], null)
  })

  it('asks before Close drops an unsent message in view mode', async () => {
    const onClose = vi.fn()
    openMessages(createDemoMessages(), onClose)
    await userEvent.type(await screen.findByLabelText('New message'), 'Wait')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('Discard message?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows an error when the thread cannot be saved', async () => {
    const source = { ...createDemoMessages(), post: vi.fn().mockRejectedValue(new Error('down')) }
    openMessages(source)
    await screen.findByText('No messages yet.')
    await userEvent.type(screen.getByLabelText('New message'), 'Lost?')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to update the messages')
    expect(screen.getByLabelText('New message')).toHaveValue('Lost?')
  })
})
