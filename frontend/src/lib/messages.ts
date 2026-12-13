import { createId } from '@/lib/kanban'

// A message in a card's thread. `author` is the author's email, null once that
// user is deleted; `mine` marks the signed-in user's own messages, the only
// ones they may edit or delete.
export type CardMessage = {
  id: string
  author: string | null
  // The author's nickname, when they set one.
  authorNickname?: string | null
  mine: boolean
  body: string
  createdAt: string
  editedAt: string | null
}

// Where a card's thread lives: the API on the integrated app, memory in the
// demo. Every call returns the card's refreshed thread, oldest first.
export type MessagesSource = {
  list: (cardId: string) => Promise<CardMessage[]>
  post: (cardId: string, body: string) => Promise<CardMessage[]>
  edit: (cardId: string, messageId: string, body: string) => Promise<CardMessage[]>
  remove: (cardId: string, messageId: string) => Promise<CardMessage[]>
}

// The demo's threads: in memory, gone on reload, like the demo board itself.
export const createDemoMessages = (): MessagesSource => {
  const threads: Record<string, CardMessage[]> = {}
  const thread = (cardId: string) => (threads[cardId] ??= [])
  const snapshot = (cardId: string) => Promise.resolve([...thread(cardId)])

  return {
    list: snapshot,
    post: (cardId, body) => {
      thread(cardId).push({
        id: createId('msg'),
        author: 'demo',
        mine: true,
        body,
        createdAt: new Date().toISOString(),
        editedAt: null,
      })
      return snapshot(cardId)
    },
    edit: (cardId, messageId, body) => {
      threads[cardId] = thread(cardId).map((message) =>
        message.id === messageId
          ? { ...message, body, editedAt: new Date().toISOString() }
          : message,
      )
      return snapshot(cardId)
    },
    remove: (cardId, messageId) => {
      threads[cardId] = thread(cardId).filter((message) => message.id !== messageId)
      return snapshot(cardId)
    },
  }
}
