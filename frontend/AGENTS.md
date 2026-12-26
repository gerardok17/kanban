# Frontend guidance

## Purpose

This directory contains the existing Next.js Kanban Studio frontend. It is currently a frontend-only demo with board state held in React memory.

## Stack

- Next.js `16.1.6` with the App Router
- React `19.2.3` and TypeScript
- Tailwind CSS `4`
- `@dnd-kit/core` and `@dnd-kit/sortable` for drag and drop
- Vitest, Testing Library, and jsdom for unit/component tests

## Structure

- `src/app/page.tsx` is the app entry point and renders `KanbanBoard`.
- `src/app/layout.tsx` loads the Manrope body font, Space Grotesk display font, metadata, and global CSS.
- `src/app/globals.css` defines the project color variables and base styles.
- `src/components/KanbanBoard.tsx` owns the in-memory board state, drag handlers, and card creation/deletion.
- `src/components/KanbanColumn.tsx` renders a droppable column, its sortable cards, and the "Add a card" button.
- `src/components/KanbanCard.tsx` renders a sortable card: title, a 5-line Markdown preview, its labels, and view / edit / delete actions. Its footer shows the card's target date (`src/components/TargetDateBadge.tsx`) left of the actions: red once the day has passed, yellow today and tomorrow, plain before that. Cards in the Done column hide it there (Complete takes that spot); the date stays stored.
- `src/components/KanbanCardPreview.tsx` renders the drag overlay.
- `src/components/CardDialog.tsx` is the card dialog (create / view / edit), opened by `KanbanBoard`; it closes only with Esc, the X, or Cancel/Close. View and edit show who created the card and when, in local time (`src/lib/dates.ts`). Create and edit have a Status select: the card's column, from the board's visible columns; a new status moves the card to the end of that column. Create and edit toggle the board's labels on the card (filled when applied); view shows the card's labels read-only. Create and edit have an optional Target date (a native date input, with a clear button) left of Status; view shows it right of the labels, without its color in Done. Target dates are `YYYY-MM-DD` days compared with the viewer's local today, never UTC (`src/lib/dates.ts`). View and edit have two tabs, Details and Messages (n) (in edit, between the labels row and the editor); the thread loads on the first visit to its tab and then stays mounted, so switching tabs keeps an unsent message. Esc, Close, Edit, or Save with an unsent message asks first ("Discard message?"); Cmd/Ctrl+Enter in a message box sends the message, never saves the card.
- `src/components/CardMessages.tsx` is a card's thread: oldest first, opening at the newest, with a composer below (Cmd/Ctrl+Enter sends, 2000 characters). Messages are Markdown rendered by `MarkdownContent`; only your own (`mine`) show Edit (inline) and Delete (inline confirmation). It talks to a `MessagesSource` (`src/lib/messages.ts`): `remoteMessages` from `src/lib/api.ts` on the integrated app, `createDemoMessages()` in memory for the demo. `KanbanCard` shows a message count button, when the card has messages, that opens the dialog on the Messages tab.
- `src/components/CardFiles.tsx` is the dialog's third tab, Files (n): a drop zone (drop, paste a screenshot while the tab shows, or choose files), the card's files as a grid (image thumbnails open in a viewer with arrow-key stepping, where Esc closes only the viewer; PDFs open in a new tab), and per-file upload progress or refusal reasons. Uploads run one at a time and keep going if the dialog closes. PDF, PNG, JPG, GIF, or WEBP, at most 10 MB each and 20 per card (checked here first, enforced by the server). Delete shows for your own files, or every file on a board you own. It talks to an `AttachmentsSource` (`src/lib/attachments.ts`): `remoteAttachments` from `src/lib/api.ts` (uploads via XMLHttpRequest for progress), or `createDemoAttachments()` in memory for the demo. `KanbanCard` shows a file count button that opens the Files tab.
- `src/components/Counter.tsx` is the `length/max` counter under limited fields.
- `src/components/RichTextEditor.tsx` is the Tiptap description editor; `src/lib/cardEditor.ts` holds its extensions and the card field limits.
- Texts live in `src/i18n`: `en.ts` defines the keys and `es.ts` must match them (a missing key fails the build). Components read them with `useTexts()`; `AppShell` provides the signed-in user's language and updates it when it is saved on Profile or Users. Never write a visible text or `aria-label` in a component, and keep a key in state for errors, not the text. Columns are named by id (`columnName`). What people write is never translated. Dates take the language too (`src/lib/dates.ts`, `useLanguage()`). Server refusals worth explaining come with a `code`, translated under `server` (`serverReason`); anything else gets the component's own message. The sign-in page uses this browser's last language, or the browser's own.
- Every page has a URL (`src/lib/pageUrl.ts`): `/?users`, `/?profile`, `/?statistics` (the logo's page), and `/?board=<title or index>`. `AppShell` reads it, pushes a history entry per page (board switches replace the entry instead), and sends anything unknown, or Users for a non-admin, to the boards. Without a valid `?board=`, `BoardsView` opens the last visited board (its id in this browser's `localStorage`), then the first. `AuthGate` keeps the requested page in `sessionStorage` during the Google sign-in, which always returns to `/`.
- `src/components/ProfileView.tsx` is the signed-in user's page, opened from Profile in the account menu (between Users and Log out): Google photo (or initials), email (read-only), nickname (32 characters; empty shows the email again), language (Save is enabled only when one of the two changed, and sends only that), app role, and the boards they can open with Owner / Member, each opening that board (`BoardsView`'s `initialBoardId`). The demo shows a stand-in profile kept in memory. `src/components/Avatar.tsx` draws a photo or initials (the header's account button shows it once the session loads); `src/lib/people.ts` and `src/components/PersonName.tsx` name people everywhere: the nickname, or the email before its @, with the full email on hover.
- `src/components/UsersView.tsx` is the admin-only user administration page (add, edit, delete; roles show as text), a table from 1024px up and a list below; `src/components/UserDialog.tsx` adds an allowlisted email with an optional nickname, its role, and its language, or edits those (the email is fixed; the role is locked for the owner and for your own admin role). An edit sends only the changed fields. `AppShell` shows Users only to admins.
- `src/components/SharedWithSelector.tsx` sits left of `BoardSelector`: who a board is shared with (owner first), with share/unshare for the owner and a read-only list for everyone else. `BoardSelector` tags boards shared with you, and new board names take at most 24 characters. On phones these controls share one row: the others show icons (their words stay for screen readers) and the board's name is cut to the space left.
- `src/components/SamAssistant.tsx` is SAM's corner: a floating button at the bottom right of every signed-in page (mounted by `AppShell`, above the banner, below dialogs) that opens a small chat panel in the banner's glass style. SAM types for a moment, then says it is coming soon; the message box is disabled until the assistant exists. Signed-in users see SAM's avatar from `samAvatarUrl` in `src/lib/api.ts` (the image is not in this repo). The local demo reads it from `public/dev-sam-avatar/sam-happy-1024.webp`, a folder ignored by both `.gitignore` and `.dockerignore` (anything else in `public/` is published by the static export); copy the file there by hand. Without it, and on any failed load, a generic icon shows. Closes with its X, Esc, or the button.
- `src/components/LabelsSelector.tsx` sits left of `SharedWithSelector`: the board's labels, which every member can add, edit, and delete. Each color is used once per board. `src/lib/labels.ts` holds the palette (key, hex, and legible text color) and `src/components/LabelChip.tsx` draws labels. After a label change, `BoardsView` bumps `labelsVersion` so `KanbanBoard` reloads the board without its loading screen.
- `src/components/MarkdownContent.tsx` renders card descriptions. Descriptions are stored as Markdown, never HTML, and rendered without raw HTML.
- `src/lib/kanban.ts` defines `Card`, `Column`, and `BoardData`, provides `initialData`, and contains the pure `moveCard`, `createId`, and `visibleColumns`/`isHiddenColumn` helpers.
- `src/lib/api.ts` contains the same-origin API client for authenticated board reads and mutations.
- `src/**/*.test.{ts,tsx}` contains Vitest tests; `src/test/setup.ts` configures Testing Library matchers.

## Commands

Run these from `frontend/`:

- `npm run dev` starts the Next.js development server.
- `npm run build` creates a production build.
- `npm run lint` runs ESLint.
- `npm run test:unit` runs Vitest tests.

## Current behavior

- `/` displays the sign-in form until the MVP credentials are accepted, then displays the Kanban board. The board data carries five columns; the `Review` column is hidden from the UI (see `visibleColumns` in `src/lib/kanban.ts`), so four are shown.
- The board starts from `initialData` on every page load and is not persisted.
- Column names are fixed (Idea, To Do, In Progress, Done). The API sends them by column id, so Statistics adds up each column across boards.
- Cards can be added and removed.
- Cards can be reordered within a column or moved between columns with drag and drop.
- There is no database yet.
- The Part 4 client gate stores a signed-in marker in `localStorage` for the frontend-only development server. The backend exposes HTTP-only session endpoints for the integrated application and future protected API routes.
- On the integrated port `8000`, `AuthGate` creates and clears the backend session, and `KanbanBoard` loads and persists board changes through `src/lib/api.ts`. On port `3000`, the existing local-state demo remains available.

## Conventions for planned work

- Preserve the current behavior and visual design unless a plan step requires a change.
- Keep pure board transformations in `src/lib/kanban.ts` and keep network concerns out of presentational components.
- Prefer integration tests for frontend/backend and user workflows; retain focused unit tests for pure helpers.
- The frontend development server uses port `3000`. The Dockerized FastAPI application will use port `8000`.
