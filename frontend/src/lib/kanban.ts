import type { Label } from "@/lib/labels";

export type Card = {
  id: string;
  title: string;
  details: string;
  // Set by the server (demo cards have neither): the creator's email, null once
  // that user is deleted, and when the card was created.
  createdBy?: string | null;
  // The creator's nickname, when they set one.
  createdByNickname?: string | null;
  createdAt?: string;
  labelIds?: string[];
  // The day the card should be done by, "YYYY-MM-DD"; null or absent for none.
  targetDate?: string | null;
  // How many messages the card's thread has.
  messageCount?: number;
  // How many files are attached to the card.
  attachmentCount?: number;
};

export type Column = {
  id: string;
  title: string;
  cardIds: string[];
};

export type BoardData = {
  columns: Column[];
  cards: Record<string, Card>;
  // The board's labels (the demo board has none).
  labels?: Label[];
};

export const initialData: BoardData = {
  columns: [
    { id: "col-backlog", title: "Idea", cardIds: ["card-1", "card-2"] },
    { id: "col-discovery", title: "To Do", cardIds: ["card-3"] },
    {
      id: "col-progress",
      title: "In Progress",
      cardIds: ["card-4", "card-5"],
    },
    { id: "col-review", title: "Review", cardIds: ["card-6"] },
    { id: "col-done", title: "Done", cardIds: ["card-7", "card-8"] },
  ],
  cards: {
    "card-1": {
      id: "card-1",
      title: "Align roadmap themes",
      details: "Draft quarterly themes with impact statements and metrics.",
    },
    "card-2": {
      id: "card-2",
      title: "Gather customer signals",
      details: "Review support tags, sales notes, and churn feedback.",
    },
    "card-3": {
      id: "card-3",
      title: "Prototype analytics view",
      details: "Sketch initial dashboard layout and key drill-downs.",
    },
    "card-4": {
      id: "card-4",
      title: "Refine status language",
      details: "Standardize column labels and tone across the board.",
    },
    "card-5": {
      id: "card-5",
      title: "Design card layout",
      details: "Add hierarchy and spacing for scanning dense lists.",
    },
    "card-6": {
      id: "card-6",
      title: "QA micro-interactions",
      details: "Verify hover, focus, and loading states.",
    },
    "card-7": {
      id: "card-7",
      title: "Ship marketing page",
      details: "Final copy approved and asset pack delivered.",
    },
    "card-8": {
      id: "card-8",
      title: "Close onboarding sprint",
      details: "Document release notes and share internally.",
    },
  },
};

// Columns kept in the database but hidden from the UI, so they can be brought
// back later without data loss. Matched by id suffix because new boards seed
// their columns as `<boardId>-col-review` while the original starter board
// uses the bare `col-review`.
const HIDDEN_COLUMN_SUFFIXES = ["col-review"];

export const isHiddenColumn = (columnId: string) =>
  HIDDEN_COLUMN_SUFFIXES.some(
    (suffix) => columnId === suffix || columnId.endsWith(`-${suffix}`)
  );

export const visibleColumns = (columns: Column[]) =>
  columns.filter((column) => !isHiddenColumn(column.id));

// The "Done" column, matched by id suffix (like isHiddenColumn), never by its
// name. New boards seed `<boardId>-col-done`;
// the original starter board uses the bare `col-done`.
export const isDoneColumn = (columnId: string) =>
  columnId === "col-done" || columnId.endsWith("-col-done");

const COLUMN_KEYS = ["backlog", "discovery", "progress", "review", "done"] as const;

export type ColumnKey = (typeof COLUMN_KEYS)[number];

// Which of the fixed columns this is, by id suffix, to show its name in the
// user's language. Undefined for an id the app does not know.
export const columnKey = (columnId: string): ColumnKey | undefined =>
  COLUMN_KEYS.find((key) => columnId === `col-${key}` || columnId.endsWith(`-col-${key}`));

const isColumnId = (columns: Column[], id: string) =>
  columns.some((column) => column.id === id);

export const findColumnId = (columns: Column[], id: string) => {
  if (isColumnId(columns, id)) {
    return id;
  }
  return columns.find((column) => column.cardIds.includes(id))?.id;
};

export const moveCard = (
  columns: Column[],
  activeId: string,
  overId: string
): Column[] => {
  const activeColumnId = findColumnId(columns, activeId);
  const overColumnId = findColumnId(columns, overId);

  if (!activeColumnId || !overColumnId) {
    return columns;
  }

  const activeColumn = columns.find((column) => column.id === activeColumnId);
  const overColumn = columns.find((column) => column.id === overColumnId);

  if (!activeColumn || !overColumn) {
    return columns;
  }

  const isOverColumn = isColumnId(columns, overId);

  if (activeColumnId === overColumnId) {
    if (isOverColumn) {
      const nextCardIds = activeColumn.cardIds.filter(
        (cardId) => cardId !== activeId
      );
      nextCardIds.push(activeId);
      return columns.map((column) =>
        column.id === activeColumnId
          ? { ...column, cardIds: nextCardIds }
          : column
      );
    }

    const oldIndex = activeColumn.cardIds.indexOf(activeId);
    const newIndex = activeColumn.cardIds.indexOf(overId);

    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) {
      return columns;
    }

    const nextCardIds = [...activeColumn.cardIds];
    nextCardIds.splice(oldIndex, 1);
    nextCardIds.splice(newIndex, 0, activeId);

    return columns.map((column) =>
      column.id === activeColumnId
        ? { ...column, cardIds: nextCardIds }
        : column
    );
  }

  const activeIndex = activeColumn.cardIds.indexOf(activeId);
  if (activeIndex === -1) {
    return columns;
  }

  const nextActiveCardIds = [...activeColumn.cardIds];
  nextActiveCardIds.splice(activeIndex, 1);

  const nextOverCardIds = [...overColumn.cardIds];
  if (isOverColumn) {
    nextOverCardIds.push(activeId);
  } else {
    const overIndex = overColumn.cardIds.indexOf(overId);
    const insertIndex = overIndex === -1 ? nextOverCardIds.length : overIndex;
    nextOverCardIds.splice(insertIndex, 0, activeId);
  }

  return columns.map((column) => {
    if (column.id === activeColumnId) {
      return { ...column, cardIds: nextActiveCardIds };
    }
    if (column.id === overColumnId) {
      return { ...column, cardIds: nextOverCardIds };
    }
    return column;
  });
};

export const createId = (prefix: string) => {
  const randomPart = Math.random().toString(36).slice(2, 8);
  const timePart = Date.now().toString(36);
  return `${prefix}-${randomPart}${timePart}`;
};
