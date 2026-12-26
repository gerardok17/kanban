'use client'

import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { UserDialog } from '@/components/UserDialog'
import { useLanguage, useTexts, type Texts } from '@/i18n'
import {
  createUser,
  deleteUser,
  listUsers,
  updateUser,
  type User,
  type UserChanges,
  type UserValues,
} from '@/lib/api'
import { LANGUAGES, LOCALES } from '@/lib/languages'

// Admin-only: AppShell shows this view to admins, and the API enforces it.

const chipClass =
  'rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)]'

type UsersViewProps = {
  remote?: boolean
  // The signed-in admin, who cannot remove their own admin role.
  currentEmail?: string
  // After an admin edits their own user, so the app shows the new nickname and
  // language.
  onOwnChange?: (user: User) => void
}

export const UsersView = ({
  remote = false,
  currentEmail,
  onOwnChange,
}: UsersViewProps) => {
  const t = useTexts()
  const locale = LOCALES[useLanguage()]
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(remote)
  // What failed, not its text: the message follows the user's language.
  const [error, setError] = useState<keyof Texts['users']['errors'] | null>(null)
  const [userToDelete, setUserToDelete] = useState<User | null>(null)
  const [userToEdit, setUserToEdit] = useState<User | null>(null)
  const [showCreate, setShowCreate] = useState(false)

  useEffect(() => {
    if (!remote) {
      // `loading` already initialises to `remote` (false here), so there is
      // nothing to reset — just skip the fetch in demo mode.
      return
    }
    const controller = new AbortController()
    listUsers(controller.signal)
      .then((data) => setUsers(data))
      .catch((requestError: { name?: string }) => {
        if (requestError.name !== 'AbortError') {
          setError('load')
        }
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [remote])

  const handleDelete = async (user: User) => {
    try {
      const next = await deleteUser(user.id)
      setUsers(next)
      setError(null)
    } catch {
      setError('delete')
    } finally {
      setUserToDelete(null)
    }
  }

  const handleCreate = async (values: UserValues) => {
    setUsers(await createUser(values))
    setError(null)
  }

  // Sends only what changed, so it never undoes someone else's change to the
  // other fields.
  const handleEdit = async (
    user: User,
    { nickname, role, language }: UserValues,
  ) => {
    const changes: UserChanges = {}
    if (nickname !== (user.nickname ?? '')) {
      changes.nickname = nickname
    }
    if (role !== user.role) {
      changes.role = role
    }
    if (language !== user.language) {
      changes.language = language
    }
    const next = await updateUser(user.id, changes)
    setUsers(next)
    setError(null)
    const own = next.find(isSelf)
    if (own && own.id === user.id) {
      onOwnChange?.(own)
    }
  }

  const isSelf = (user: User) => (user.email ?? user.username) === currentEmail

  // The API enforces both rules too.
  const roleLockedReason = (user: User) => {
    if (user.id === users[0]?.id) {
      return t.users.ownerIsAdmin
    }
    return isSelf(user) && user.role === 'admin'
      ? t.users.ownAdminRole
      : undefined
  }

  const renderActions = (user: User, index: number) => (
    <>
      <button
        type='button'
        onClick={() => setUserToEdit(user)}
        aria-label={t.users.edit(user.email ?? user.username)}
        className='mr-2 rounded-full bg-[var(--primary-blue)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90'
      >
        {t.common.edit}
      </button>
      <button
        type='button'
        onClick={() => setUserToDelete(user)}
        disabled={index === 0}
        aria-label={t.users.delete(user.email ?? user.username)}
        className='rounded-full bg-[var(--accent-red)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40'
      >
        {t.common.delete}
      </button>
    </>
  )

  return (
    <div className='admin-page'>
      <div className='flex items-center justify-between gap-3'>
        <h1 className='!mb-0 !border-0 !pb-0'>{t.users.title}</h1>
        {remote ? (
          <button
            type='button'
            onClick={() => setShowCreate(true)}
            className='rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110'
          >
            {t.users.addUser}
          </button>
        ) : null}
      </div>

      {error ? (
        <p role='alert' className='mt-4 text-sm font-semibold text-[var(--accent-red)]'>
          {t.users.errors[error]}
        </p>
      ) : null}

      {/* The table needs about 1000px, so smaller screens get a list. */}
      {loading ? (
        <p className='mt-4'>{t.users.loading}</p>
      ) : (
        <>
          <ul
            aria-label={t.users.title}
            className='mt-6 divide-y divide-black/5 border-t border-black/5 lg:hidden'
          >
            {users.map((user, index) => {
              const email = user.email ?? user.username
              return (
                <li key={user.id} className='grid grid-cols-1 gap-1 py-4'>
                  <div className='flex items-start justify-between gap-3'>
                    <span className='min-w-0 font-semibold break-words'>
                      {user.nickname || email}
                    </span>
                    <span className='flex shrink-0 gap-1'>
                      <span
                        className={`${chipClass} uppercase`}
                        title={LANGUAGES[user.language]}
                      >
                        {user.language}
                      </span>
                      <span className={chipClass}>
                        {t.roles[user.role]}
                      </span>
                    </span>
                  </div>
                  {user.nickname ? (
                    <span className='text-sm break-words text-[var(--gray-text)]'>
                      {email}
                    </span>
                  ) : null}
                  <div className='mt-1 flex flex-wrap items-center justify-between gap-2'>
                    <span className='text-xs text-[var(--gray-text)]'>
                      {user.created_at
                        ? t.users.added(new Date(user.created_at).toLocaleDateString(locale))
                        : ''}
                    </span>
                    <div className='whitespace-nowrap'>
                      {renderActions(user, index)}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
          <table className='users-table mt-6 max-lg:hidden'>
            <thead>
              <tr>
                <th>{t.users.number}</th>
                <th>{t.users.email}</th>
                <th>{t.users.nickname}</th>
                <th>{t.users.role}</th>
                <th>{t.users.language}</th>
                <th>{t.users.created}</th>
                <th>{t.users.actions}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user, index) => (
                <tr key={user.id}>
                  <td>{index + 1}</td>
                  <td>{user.email ?? user.username}</td>
                  <td>{user.nickname ?? ''}</td>
                  <td>
                    {t.roles[user.role]}
                  </td>
                  <td>{LANGUAGES[user.language]}</td>
                  <td>
                    {user.created_at
                      ? new Date(user.created_at).toLocaleString(locale)
                      : ''}
                  </td>
                  <td className='whitespace-nowrap'>
                    {renderActions(user, index)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <ConfirmDialog
        open={userToDelete !== null}
        title={t.users.deleteTitle}
        message={
          userToDelete
            ? t.users.deleteMessage(userToDelete.email ?? userToDelete.username)
            : ''
        }
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        onConfirm={() => {
          if (userToDelete) {
            void handleDelete(userToDelete)
          }
        }}
        onCancel={() => setUserToDelete(null)}
      />

      {showCreate ? (
        <UserDialog
          onSave={handleCreate}
          onClose={() => setShowCreate(false)}
        />
      ) : null}

      {userToEdit ? (
        <UserDialog
          user={userToEdit}
          roleLockedReason={roleLockedReason(userToEdit)}
          onSave={(values) => handleEdit(userToEdit, values)}
          onClose={() => setUserToEdit(null)}
        />
      ) : null}
    </div>
  )
}
