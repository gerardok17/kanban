import type { BoardData } from "@/lib/kanban";
import type { Label, LabelColor } from "@/lib/labels";
import type { AttachmentsSource, CardAttachment } from "@/lib/attachments";
import type { Language } from "@/lib/languages";
import type { CardMessage, MessagesSource } from "@/lib/messages";

// `detail` carries the server's human-readable reason when it sends one (e.g.
// why a board could not be shared), so the UI can show it as-is.
export type ApiError = Error & { status?: number; detail?: string };

const request = async <T>(path: string, options?: RequestInit): Promise<T> => {
  const response = await fetch(path, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...options?.headers,
    },
  });

  if (!response.ok) {
    const error: ApiError = new Error("The server could not complete that request.");
    error.status = response.status;
    const body = await response.json().catch(() => null);
    if (typeof body?.detail === "string") {
      error.detail = body.detail;
    }
    throw error;
  }

  return response.json() as Promise<T>;
};

// The signed-in user, as the header shows them: `nickname` is null until they
// set one, `pictureUrl` until Google sends a photo at sign-in.
export type Session = {
  username: string;
  email: string | null;
  nickname: string | null;
  pictureUrl: string | null;
  role: Role | null;
  language: Language;
};

export const getSession = () => request<Session>("/api/auth/session");

export const getBoard = () => request<BoardData>("/api/board");

export const addCard = (
  columnId: string,
  title: string,
  details: string,
  labelIds: string[],
  targetDate: string | null,
) =>
  request<BoardData>("/api/board/cards", {
    method: "POST",
    body: JSON.stringify({ columnId, title, details, labelIds, targetDate }),
  });

// `columnId` is the card's status: a different column moves the card to its end.
// `labelIds` replaces the card's labels; `targetDate` replaces its target date
// (null clears it).
export const editCard = (
  cardId: string,
  title: string,
  details: string,
  columnId: string,
  labelIds: string[],
  targetDate: string | null,
) =>
  request<BoardData>(`/api/board/cards/${cardId}`, {
    method: "PATCH",
    body: JSON.stringify({ title, details, columnId, labelIds, targetDate }),
  });

export const deleteCard = (cardId: string) =>
  request<BoardData>(`/api/board/cards/${cardId}`, { method: "DELETE" });

export const moveCard = (cardId: string, columnId: string, position: number) =>
  request<BoardData>(`/api/board/cards/${cardId}/move`, {
    method: "POST",
    body: JSON.stringify({ columnId, position }),
  });

export const completeCard = (cardId: string) =>
  request<BoardData>(`/api/board/cards/${cardId}/complete`, { method: "POST" });

export type BoardSummary = {
  id: string;
  title: string;
  position: number;
  // False for a board someone else owns and shared with the signed-in user.
  isOwner: boolean;
  ownerEmail: string;
  ownerNickname: string | null;
};

// A card archived off the board via the "complete" action. Surfaced in the
// board payload for the dashboard; the board view itself ignores it.
export type CompletedCard = { id: string; title: string; completedAt: string | null };

// The API returns the board with its id/title, which BoardData itself omits,
// plus the list of completed (archived) cards.
export type Board = BoardData & {
  id: string;
  title: string;
  completed: CompletedCard[];
};

export const listBoards = () => request<BoardSummary[]>("/api/boards");

export const getBoardById = (boardId: string) =>
  request<Board>(`/api/boards/${boardId}`);

export const createBoard = (title: string) =>
  request<Board>("/api/boards", {
    method: "POST",
    body: JSON.stringify({ title }),
  });

export const deleteBoard = (boardId: string) =>
  request<BoardSummary[]>(`/api/boards/${boardId}`, { method: "DELETE" });

// Everyone who can open a board: the owner first, then the users it is shared
// with. Only the owner may share or unshare; both return the refreshed list.
export type BoardMember = {
  id: string;
  email: string;
  nickname: string | null;
  isOwner: boolean;
};

export const listBoardMembers = (boardId: string) =>
  request<BoardMember[]>(`/api/boards/${boardId}/members`);

export const shareBoard = (boardId: string, email: string) =>
  request<BoardMember[]>(`/api/boards/${boardId}/members`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });

export const unshareBoard = (boardId: string, userId: string) =>
  request<BoardMember[]>(`/api/boards/${boardId}/members/${userId}`, {
    method: "DELETE",
  });

// A board's labels, in palette order. Everyone who can open the board manages
// them; each change returns the refreshed list.

export const listLabels = (boardId: string) =>
  request<Label[]>(`/api/boards/${boardId}/labels`);

export const createLabel = (boardId: string, name: string, color: LabelColor) =>
  request<Label[]>(`/api/boards/${boardId}/labels`, {
    method: "POST",
    body: JSON.stringify({ name, color }),
  });

export const updateLabel = (
  boardId: string,
  labelId: string,
  name: string,
  color: LabelColor,
) =>
  request<Label[]>(`/api/boards/${boardId}/labels/${labelId}`, {
    method: "PATCH",
    body: JSON.stringify({ name, color }),
  });

export const deleteLabel = (boardId: string, labelId: string) =>
  request<Label[]>(`/api/boards/${boardId}/labels/${labelId}`, {
    method: "DELETE",
  });

// App-level roles: admins manage users; users only use their boards.
export type Role = "admin" | "user";

export type User = {
  id: string;
  username: string;
  email: string | null;
  nickname: string | null;
  role: Role;
  language: Language;
  created_at: string | null;
};

export const listUsers = (signal?: AbortSignal) =>
  request<User[]>("/api/users", { signal });

// User administration is admin-only. Create, update, and delete return the
// refreshed user list. Users are added by email (the Google sign-in allowlist);
// no password is stored.
export type UserValues = {
  email: string;
  nickname: string;
  role: Role;
  language: Language;
};

export const createUser = (values: UserValues) =>
  request<User[]>("/api/users", {
    method: "POST",
    body: JSON.stringify(values),
  });

// Omitted fields keep their value; an empty nickname shows the email again.
export type UserChanges = Partial<Omit<UserValues, "email">>;

export const updateUser = (userId: string, changes: UserChanges) =>
  request<User[]>(`/api/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });

export const deleteUser = (userId: string) =>
  request<User[]>(`/api/users/${userId}`, { method: "DELETE" });

// The signed-in user's profile: their email (fixed), Google photo, nickname,
// app role, language, and the boards they can open (owned first). Only the
// nickname and the language can be changed.
export type Profile = {
  email: string | null;
  nickname: string | null;
  pictureUrl: string | null;
  role: Role | null;
  language: Language;
  boards: BoardSummary[];
};

export const getProfile = () => request<Profile>("/api/profile");

// Omitted fields keep their value; an empty nickname shows the email again.
export type ProfileChanges = { nickname?: string; language?: Language };

export const updateProfile = (changes: ProfileChanges) =>
  request<Profile>("/api/profile", {
    method: "PATCH",
    body: JSON.stringify(changes),
  });

// A card's thread: everyone who can open the board posts; only a message's
// author edits or deletes it. Each call returns the refreshed thread.
const messagesPath = (cardId: string) => `/api/board/cards/${cardId}/messages`;

export const remoteMessages: MessagesSource = {
  list: (cardId) => request<CardMessage[]>(messagesPath(cardId)),
  post: (cardId, body) =>
    request<CardMessage[]>(messagesPath(cardId), {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  edit: (cardId, messageId, body) =>
    request<CardMessage[]>(`${messagesPath(cardId)}/${messageId}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    }),
  remove: (cardId, messageId) =>
    request<CardMessage[]>(`${messagesPath(cardId)}/${messageId}`, {
      method: "DELETE",
    }),
};

// A card's files: everyone who can open the board uploads; a file's uploader or
// the board's owner deletes it. Each change returns the refreshed list. Uploads
// go through XMLHttpRequest, the only browser API that reports upload progress.
const attachmentsPath = (cardId: string) => `/api/board/cards/${cardId}/attachments`;

const uploadAttachment = (cardId: string, file: File, onProgress: (fraction: number) => void) =>
  new Promise<CardAttachment[]>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", attachmentsPath(cardId));
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.response as CardAttachment[]);
        return;
      }
      // The server's reason (wrong type, too big, card full) is the message.
      const detail = typeof xhr.response?.detail === "string" ? xhr.response.detail : undefined;
      const error: ApiError = new Error(detail ?? "The server could not complete that request.");
      error.status = xhr.status;
      error.detail = detail;
      reject(error);
    };
    xhr.onerror = () => reject(new Error("The upload failed. Please try again."));
    const body = new FormData();
    body.append("file", file);
    xhr.send(body);
  });

export const remoteAttachments: AttachmentsSource = {
  list: (cardId) => request<CardAttachment[]>(attachmentsPath(cardId)),
  upload: uploadAttachment,
  remove: (cardId, attachmentId) =>
    request<CardAttachment[]>(`${attachmentsPath(cardId)}/${attachmentId}`, {
      method: "DELETE",
    }),
  url: (cardId, attachmentId, download = false) =>
    `${attachmentsPath(cardId)}/${attachmentId}${download ? "?download=true" : ""}`,
};

// SAM's avatar, served only to signed-in users (it is not in this repo).
export const samAvatarUrl = (mood: "happy") => `/api/sam/avatar/${mood}`;
