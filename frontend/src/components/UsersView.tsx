'use client'

import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { UserDialog } from '@/components/UserDialog'
import {
  createUser,
  deleteUser,
  listUsers,
  updateUser,
  type User,
  type UserChanges,
  type UserValues,
} from '@/lib/api'
import { LANGUAGES } from '@/lib/languages'

// Admin-only: AppShell shows this view to admins, and the API enforces it.

const chipClass =
  'rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold text-[var(--gray-text)]'

type UsersViewProps = {
  remote?: boolean
  // The signed-in admin, who cannot remove their own admin role.
  currentEmail?: string
  // After an admin edits their own nickname, so the header shows it.
  onOwnNicknameChange?: (nickname: string | null) => void
}

export const UsersView = ({
  remote = false,
  currentEmail,
  onOwnNicknameChange,
}: UsersViewProps) => {
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(remote)
  const [error, setError] = useState('')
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
          setError('Unable to load users.')
        }
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [remote])

  const handleDelete = async (user: User) => {
    try {
      const next = await deleteUser(user.id)
      setUsers(next)
      setError('')
    } catch {
      setError('Unable to delete that user.')
    } finally {
      setUserToDelete(null)
    }
  }

  const handleCreate = async (values: UserValues) => {
    setUsers(await createUser(values))
    setError('')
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
    setError('')
    if (isSelf(user) && changes.nickname !== undefined) {
      onOwnNicknameChange?.(changes.nickname || null)
    }
  }

  const isSelf = (user: User) => (user.email ?? user.username) === currentEmail

  // The API enforces both rules too.
  const roleLockedReason = (user: User) => {
    if (user.id === users[0]?.id) {
      return 'The owner is always an admin.'
    }
    return isSelf(user) && user.role === 'admin'
      ? 'You cannot remove your own admin role.'
      : undefined
  }

  const renderActions = (user: User, index: number) => (
    <>
      <button
        type='button'
        onClick={() => setUserToEdit(user)}
        aria-label={`Edit ${user.email ?? user.username}`}
        className='mr-2 rounded-full bg-[var(--primary-blue)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90'
      >
        Edit
      </button>
      <button
        type='button'
        onClick={() => setUserToDelete(user)}
        disabled={index === 0}
        aria-label={`Delete ${user.email ?? user.username}`}
        className='rounded-full bg-[var(--accent-red)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40'
      >
        Delete
      </button>
    </>
  )

  return (
    <div className='admin-page'>
      <div className='flex items-center justify-between gap-3'>
        <h1 className='!mb-0 !border-0 !pb-0'>Users</h1>
        {remote ? (
          <button
            type='button'
            onClick={() => setShowCreate(true)}
            className='rounded-full bg-[var(--secondary-purple)] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110'
          >
            Add user
          </button>
        ) : null}
      </div>

      {error ? (
        <p role='alert' className='mt-4 text-sm font-semibold text-[var(--accent-red)]'>
          {error}
        </p>
      ) : null}

      {/* The table needs about 1000px, so smaller screens get a list. */}
      {loading ? (
        <p className='mt-4'>Loading...</p>
      ) : (
        <>
          <ul
            aria-label='Users'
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
                        {user.role === 'admin' ? 'Admin' : 'User'}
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
                        ? `Added ${new Date(user.created_at).toLocaleDateString()}`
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
                <th>ID</th>
                <th>Email</th>
                <th>Nickname</th>
                <th>Role</th>
                <th>Language</th>
                <th>Created</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user, index) => (
                <tr key={user.id}>
                  <td>{index + 1}</td>
                  <td>{user.email ?? user.username}</td>
                  <td>{user.nickname ?? ''}</td>
                  <td>
                    {user.role === 'admin' ? 'Admin' : 'User'}
                  </td>
                  <td>{LANGUAGES[user.language]}</td>
                  <td>
                    {user.created_at
                      ? new Date(user.created_at).toLocaleString()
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
        title='Delete user'
        message={
          userToDelete
            ? `"${userToDelete.email ?? userToDelete.username}" will be permanently removed, along with their boards — including boards they shared with others.`
            : ''
        }
        confirmLabel='Delete'
        cancelLabel='Cancel'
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
