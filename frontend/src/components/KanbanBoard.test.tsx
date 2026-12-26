import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KanbanBoard } from "@/components/KanbanBoard";

const getFirstColumn = () => screen.getAllByTestId(/column-/i)[0];

describe("KanbanBoard", () => {
  it("renders the visible columns and hides col-review", () => {
    render(<KanbanBoard />);
    expect(screen.getAllByTestId(/column-/i)).toHaveLength(4);
    expect(screen.queryByTestId("column-col-review")).not.toBeInTheDocument();
  });

  it("shows fixed column names", () => {
    render(<KanbanBoard />);
    const names = screen.getAllByRole("heading", { level: 2 }).map((name) => name.textContent);
    expect(names).toEqual(["Idea", "To Do", "In Progress", "Done"]);
    expect(within(getFirstColumn()).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("adds a card through the dialog and removes it", async () => {
    render(<KanbanBoard />);
    const column = getFirstColumn();
    await userEvent.click(
      within(column).getByRole("button", { name: /add a card/i }),
    );

    const dialog = await screen.findByRole("dialog", { name: "New card" });
    await userEvent.type(within(dialog).getByLabelText("Card title"), "New card");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add card" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(column).getByText("New card")).toBeInTheDocument();

    await userEvent.click(
      within(column).getByRole("button", { name: /delete new card/i }),
    );
    // A confirmation dialog appears; confirm the deletion.
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(within(column).queryByText("New card")).not.toBeInTheDocument();
  });

  it("views a card, switches to edit, and saves a new title", async () => {
    render(<KanbanBoard />);
    const column = getFirstColumn();
    await userEvent.click(
      within(column).getByRole("button", { name: "View Align roadmap themes" }),
    );

    const view = await screen.findByRole("dialog", { name: "Card details" });
    expect(
      within(view).getByText(/draft quarterly themes/i),
    ).toBeInTheDocument();
    await userEvent.click(within(view).getByRole("button", { name: "Edit" }));

    const edit = await screen.findByRole("dialog", { name: "Edit card" });
    const title = within(edit).getByLabelText("Card title");
    await userEvent.clear(title);
    await userEvent.type(title, "Roadmap themes v2");
    await userEvent.click(within(edit).getByRole("button", { name: "Save" }));

    expect(within(column).getByText("Roadmap themes v2")).toBeInTheDocument();
  });

  it("counts a card's messages and opens its thread from the count", async () => {
    render(<KanbanBoard />);
    const column = getFirstColumn();
    expect(within(column).queryByRole("button", { name: /^Messages on/ })).toBeNull();
    await userEvent.click(
      within(column).getByRole("button", { name: "View Align roadmap themes" }),
    );

    const view = await screen.findByRole("dialog", { name: "Card details" });
    await userEvent.click(within(view).getByRole("tab", { name: "Messages (0)" }));
    await userEvent.type(await within(view).findByLabelText("New message"), "On it");
    await userEvent.click(within(view).getByRole("button", { name: "Send" }));
    await within(view).findByText("On it");
    await userEvent.click(within(view).getByRole("button", { name: "Close" }));

    await userEvent.click(
      within(column).getByRole("button", { name: "Messages on Align roadmap themes: 1" }),
    );
    const reopened = await screen.findByRole("dialog", { name: "Card details" });
    expect(within(reopened).getByRole("tab", { name: "Messages (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await within(reopened).findByText("On it")).toBeInTheDocument();
  });

  it("counts a card's files and opens them from the count", async () => {
    URL.createObjectURL = vi.fn(() => "blob:file");
    render(<KanbanBoard />);
    const column = getFirstColumn();
    expect(within(column).queryByRole("button", { name: /^Files on/ })).toBeNull();
    await userEvent.click(
      within(column).getByRole("button", { name: "View Align roadmap themes" }),
    );

    const view = await screen.findByRole("dialog", { name: "Card details" });
    await userEvent.click(within(view).getByRole("tab", { name: "Files (0)" }));
    await userEvent.upload(
      await within(view).findByLabelText("Choose files"),
      new File(["png"], "plan.png", { type: "image/png" }),
    );
    await within(await within(view).findByRole("list", { name: "Files" })).findByText("plan.png");
    await userEvent.click(within(view).getByRole("button", { name: "Close" }));

    await userEvent.click(
      within(column).getByRole("button", { name: "Files on Align roadmap themes: 1" }),
    );
    const reopened = await screen.findByRole("dialog", { name: "Card details" });
    expect(within(reopened).getByRole("tab", { name: "Files (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await within(reopened).findByText("plan.png")).toBeInTheDocument();
  });

  it("moves a card to the end of another column by changing its status", async () => {
    render(<KanbanBoard />);
    const backlog = screen.getByTestId("column-col-backlog");
    const progress = screen.getByTestId("column-col-progress");
    await userEvent.click(
      within(backlog).getByRole("button", { name: "Edit Align roadmap themes" }),
    );

    const edit = await screen.findByRole("dialog", { name: "Edit card" });
    await userEvent.selectOptions(within(edit).getByLabelText("Status"), "In Progress");
    await userEvent.click(within(edit).getByRole("button", { name: "Save" }));

    expect(within(backlog).queryByText("Align roadmap themes")).not.toBeInTheDocument();
    const titles = within(progress).getAllByRole("heading").map((heading) => heading.textContent);
    expect(titles.at(-1)).toBe("Align roadmap themes");
  });

  it("shows a card's target date in its footer, and hides it in Done", async () => {
    render(<KanbanBoard />);
    const backlog = screen.getByTestId("column-col-backlog");
    const done = screen.getByTestId("column-col-done");
    await userEvent.click(
      within(backlog).getByRole("button", { name: "Edit Align roadmap themes" }),
    );
    const edit = await screen.findByRole("dialog", { name: "Edit card" });
    fireEvent.change(within(edit).getByLabelText("Target date"), {
      target: { value: "2020-01-15" },
    });
    await userEvent.click(within(edit).getByRole("button", { name: "Save" }));

    const card = within(backlog).getByTestId(/card-card-1/);
    expect(within(card).getByTitle("Target date: Jan 15th, 2020 (overdue)")).toBeInTheDocument();

    // Done means finished: the footer drops the date (it is kept, not deleted).
    await userEvent.click(within(card).getByRole("button", { name: "Edit Align roadmap themes" }));
    const again = await screen.findByRole("dialog", { name: "Edit card" });
    expect(within(again).getByLabelText("Target date")).toHaveValue("2020-01-15");
    await userEvent.selectOptions(within(again).getByLabelText("Status"), "Done");
    await userEvent.click(within(again).getByRole("button", { name: "Save" }));
    const finished = within(done).getByTestId(/card-card-1/);
    expect(within(finished).queryByTitle(/Target date/)).not.toBeInTheDocument();
  });
});
