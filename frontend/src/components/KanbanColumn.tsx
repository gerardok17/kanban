import clsx from "clsx";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { Card, Column } from "@/lib/kanban";
import { labelsOf, type Label } from "@/lib/labels";
import { KanbanCard } from "@/components/KanbanCard";

type KanbanColumnProps = {
  column: Column;
  cards: Card[];
  // The board's labels, to show the ones each card carries.
  labels: Label[];
  onRename: (columnId: string, title: string) => void;
  // Open the card dialog: to create a card in this column, or to view/edit one.
  onAddCard: (columnId: string) => void;
  onViewCard: (cardId: string) => void;
  onViewMessages: (cardId: string) => void;
  onViewFiles: (cardId: string) => void;
  onEditCard: (cardId: string) => void;
  onDeleteCard: (columnId: string, cardId: string) => void;
  // The Done column: its cards are finished, so they hide their target dates.
  isDone?: boolean;
  // When true, this is the Done column and its cards can be completed.
  canComplete?: boolean;
  onCompleteCard?: (cardId: string) => void;
};

export const KanbanColumn = ({
  column,
  cards,
  labels,
  onRename,
  onAddCard,
  onViewCard,
  onViewMessages,
  onViewFiles,
  onEditCard,
  onDeleteCard,
  isDone = false,
  canComplete = false,
  onCompleteCard,
}: KanbanColumnProps) => {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });

  const commitTitle = (value: string) => {
    const nextTitle = value.trim();
    if (nextTitle && nextTitle !== column.title) {
      onRename(column.id, nextTitle);
    }
  };

  return (
    <section
      className={clsx(
        "flex min-h-[520px] flex-col rounded-xl border border-white/60 bg-white/55 p-2 shadow-[var(--shadow)] backdrop-blur-sm transition",
        isOver && "ring-2 ring-[var(--accent-yellow)]"
      )}
      data-testid={`column-${column.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="w-full">
          <div className="flex items-center gap-3">
            <div className="h-2 w-10 rounded-full bg-[var(--accent-yellow)]" />
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--gray-text)]">
              {cards.length} cards
            </span>
          </div>
          <input
            key={column.title}
            defaultValue={column.title}
            onBlur={(event) => commitTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            className="mt-3 w-full bg-transparent font-display text-lg font-semibold text-[var(--navy-dark)] outline-none"
            aria-label="Column title"
          />
        </div>
      </div>
      <div
        ref={setNodeRef}
        className="mt-4 flex min-h-[360px] flex-1 flex-col gap-3"
      >
        <SortableContext items={column.cardIds} strategy={verticalListSortingStrategy}>
          {cards.map((card) => (
            <KanbanCard
              key={card.id}
              card={card}
              labels={labelsOf(labels, card.labelIds)}
              onView={onViewCard}
              onViewMessages={onViewMessages}
              onViewFiles={onViewFiles}
              onEdit={onEditCard}
              onDelete={(cardId) => onDeleteCard(column.id, cardId)}
              showTargetDate={!isDone}
              canComplete={canComplete}
              onComplete={onCompleteCard}
            />
          ))}
        </SortableContext>
        {cards.length === 0 && (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--stroke)] px-3 py-6 text-center text-xs font-semibold uppercase tracking-[0.2em] text-[var(--gray-text)]">
            Drop a card here
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => onAddCard(column.id)}
        className="mt-4 w-full rounded-full border border-dashed border-[var(--stroke)] px-3 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--primary-blue)] transition hover:border-[var(--primary-blue)]"
      >
        Add a card
      </button>
    </section>
  );
};
