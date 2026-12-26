import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardView } from '@/components/DashboardView'
import { KanbanBoard } from '@/components/KanbanBoard'
import { ProfileView } from '@/components/ProfileView'
import { SamAssistant } from '@/components/SamAssistant'
import { UsersView } from '@/components/UsersView'
import { columnName, LanguageProvider, serverReason, TEXTS } from '@/i18n'

// Every text as [path, text]; functions are called with sample values.
const flatten = (value: unknown, path = ''): [string, string][] => {
  if (typeof value === 'string') {
    return [[path, value]]
  }
  if (typeof value === 'function') {
    return [[path, String(value('X', 2))]]
  }
  return Object.entries(value as object).flatMap(([key, child]) =>
    flatten(child, path ? `${path}.${key}` : key),
  )
}

describe('texts', () => {
  // TypeScript already requires the same keys in both languages; this catches a
  // text that was copied and never translated.
  it('are all translated', () => {
    const spanish = new Map(flatten(TEXTS.es))
    const same = flatten(TEXTS.en).filter(([path, text]) => spanish.get(path) === text)
    expect(same.map(([path]) => path)).toEqual(['columns.backlog', 'roles.admin'])
  })

  it('explain only the server reasons the app knows', () => {
    expect(serverReason({ code: 'share_own_board' })).toBe('share_own_board')
    expect(serverReason({ code: 'something_new' })).toBeUndefined()
    expect(serverReason(new Error('offline'))).toBeUndefined()
  })

  it('count one or many', () => {
    expect([0, 1, 2].map(TEXTS.en.board.cardCount)).toEqual(['0 cards', '1 card', '2 cards'])
    expect([0, 1, 2].map(TEXTS.es.board.cardCount)).toEqual(['0 tarjetas', '1 tarjeta', '2 tarjetas'])
    expect(TEXTS.es.labels.deleteMessage('Bug', 1)).toBe('"Bug" se quitará de 1 tarjeta y se eliminará.')
  })

  it('name the fixed columns by id, and keep an unknown one as it is', () => {
    expect(columnName(TEXTS.es, { id: 'board-7-col-discovery', title: 'To Do' })).toBe('Por hacer')
    expect(columnName(TEXTS.es, { id: 'col-done', title: 'Done' })).toBe('Hecho')
    expect(columnName(TEXTS.es, { id: 'other', title: 'Mine' })).toBe('Mine')
  })
})

describe('the board in Spanish', () => {
  it('translates the columns and the card dialog, never what people write', async () => {
    render(
      <LanguageProvider language='es'>
        <KanbanBoard />
      </LanguageProvider>,
    )
    const names = screen.getAllByRole('heading', { level: 2 }).map((name) => name.textContent)
    expect(names).toEqual(['Idea', 'Por hacer', 'En progreso', 'Hecho'])

    await userEvent.click(screen.getByRole('button', { name: 'Editar Align roadmap themes' }))
    const dialog = screen.getByRole('dialog', { name: 'Editar tarjeta' })
    expect(within(dialog).getByLabelText('Título de la tarjeta')).toHaveValue('Align roadmap themes')
    expect(within(dialog).getByLabelText('Estado')).toHaveTextContent('IdeaPor hacerEn progresoHecho')
    expect(within(dialog).getByRole('button', { name: 'Guardar' })).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('tab', { name: 'Archivos (0)' }))
    await userEvent.upload(
      within(dialog).getByLabelText('Elegir archivos'),
      new File(['x'], 'notes.txt', { type: 'text/plain' }),
      { applyAccept: false },
    )
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Solo se pueden adjuntar archivos')
  })
})

describe('the other pages in Spanish', () => {
  it('translates Statistics, Users, Profile, and SAM', async () => {
    render(
      <LanguageProvider language='es'>
        <DashboardView />
        <UsersView />
        <ProfileView onOpenBoard={vi.fn()} />
        <SamAssistant remote={false} />
      </LanguageProvider>,
    )
    const titles = screen.getAllByRole('heading', { level: 1 }).map((title) => title.textContent)
    expect(titles).toEqual(['Estadísticas', 'Usuarios', 'Perfil', 'Tus tableros'])
    expect(screen.getAllByText('Por hacer').length).toBeGreaterThan(0)
    expect(screen.getByLabelText(/^Idioma/)).toHaveValue('en')
    await userEvent.click(screen.getByRole('button', { name: 'Abrir SAM' }))
    expect(screen.getByRole('dialog', { name: 'SAM' })).toHaveTextContent('Tu asistente de misiones')
  })
})
