import type { BoardSummary } from "@/lib/api";

// Resolve a `?board=` URL value to a concrete board id.
//
// A numeric value is a zero-based index into the board list (`0` = first).
// Anything else is matched against the board title, case-insensitively, so a
// url-decoded title such as "Nava Benefits" finds its board. An empty value,
// an out-of-range index, or an unknown title all fall back to the last visited
// board, or to the first one when that is gone or no longer shared.
// Returns null only when there are no boards.
export const resolveBoardId = (
  boards: BoardSummary[],
  raw: string | null,
  lastId: string | null = null,
): string | null => {
  if (boards.length === 0) {
    return null;
  }

  const fallback = boards.find((board) => board.id === lastId) ?? boards[0];
  const value = (raw ?? "").trim();
  if (value === "") {
    return fallback.id;
  }

  if (/^\d+$/.test(value)) {
    const board = boards[Number(value)];
    return (board ?? fallback).id;
  }

  const target = value.toLowerCase();
  const match = boards.find(
    (board) => board.title.trim().toLowerCase() === target,
  );
  return (match ?? fallback).id;
};

// The last visited board, per browser. The id, not the title, so renaming the
// board keeps it.
const LAST_BOARD_KEY = "mission-board-last-board";

export const lastBoardId = () => window.localStorage.getItem(LAST_BOARD_KEY);

export const rememberBoard = (boardId: string) =>
  window.localStorage.setItem(LAST_BOARD_KEY, boardId);
