import { Archive, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "react-toastify";
import { ContentSkeleton } from "../../components/ContentSkeleton";
import { Modal } from "../../components/Modal";
import type { useApiResource } from "../../hooks/useApiResource";
import { apiClient } from "../../lib/apiClient";
import { State, type Options } from "./FinanceWorkspaceParts";

type CategoryEdit = { id: string; name: string; action: "rename" | "archive" };

export function ExpenseCategoriesDialog({
  options,
  onClose,
}: {
  options: ReturnType<typeof useApiResource<Options>>;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<CategoryEdit | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = busy || options.loading;
  const actionButton = "workspace-button-secondary !min-h-8 gap-1.5";

  async function save(change?: CategoryEdit) {
    if (pending) return;
    setBusy(true);
    try {
      if (change) {
        await apiClient.put(
          `/api/bursar/categories/${change.id}`,
          change.action === "archive"
            ? { archived: true }
            : { name: change.name.trim() },
        );
        setEditing(null);
      } else {
        await apiClient.post("/api/bursar/categories", {
          name: newName.trim(),
        });
        setNewName("");
      }
      options.refresh();
      toast.success(
        change?.action === "archive" ? "Category archived." : "Category saved.",
      );
    } catch (error: any) {
      toast.error(
        error.response?.data?.message ||
          "Could not save the category. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen
      preventClose={busy}
      compact
      maxWidth="max-w-xl"
      title="Expense categories"
      onClose={() => !busy && onClose()}
    >
      <form
        className="workspace-panel mt-2 flex flex-wrap items-end gap-2 !p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="grid min-w-0 flex-[1_1_12rem] gap-1.5 text-xs font-medium">
          New category name
          <input
            className="workspace-input w-full"
            required
            minLength={2}
            maxLength={100}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className="workspace-button-primary gap-1.5"
          disabled={pending || newName.trim().length < 2}
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          Add category
        </button>
      </form>
      <section
        aria-labelledby="expense-categories-heading"
        className="space-y-2 pb-1"
      >
        <div>
          <h4 id="expense-categories-heading" className="text-sm font-semibold">
            Active categories
          </h4>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Archived categories remain on past vouchers.
          </p>
        </div>
        <State
          resource={options}
          skeleton={<ContentSkeleton layout="table" rows={3} />}
        >
          <ul className="workspace-panel divide-y divide-slate-200 !p-0 dark:divide-slate-800">
            {options.data?.categories.map(({ id, name }) => {
              const miscellaneous = name.toLowerCase() === "miscellaneous";
              const activeEdit = editing?.id === id ? editing : null;
              return (
                <li key={id} className="p-2.5 sm:px-3">
                  {activeEdit?.action === "rename" ? (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void save(activeEdit);
                      }}
                    >
                      <label className="grid min-w-0 flex-[1_1_12rem] gap-1 text-xs font-medium">
                        Rename {name}
                        <input
                          autoFocus
                          className="workspace-input w-full"
                          required
                          minLength={2}
                          maxLength={100}
                          value={activeEdit.name}
                          onChange={(event) =>
                            setEditing({
                              ...activeEdit,
                              name: event.target.value,
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className={actionButton}
                        onClick={() => setEditing(null)}
                        disabled={pending}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="workspace-button-primary !min-h-8"
                        disabled={
                          pending ||
                          activeEdit.name.trim().length < 2 ||
                          activeEdit.name.trim() === name
                        }
                      >
                        Save name
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="break-words text-sm font-medium">
                          {name}
                        </span>
                        {miscellaneous && (
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                            Use for expenses that don’t fit another category.
                          </p>
                        )}
                        {activeEdit?.action === "archive" && (
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                            Remove from new expenses?
                          </p>
                        )}
                      </div>
                      {!miscellaneous && (
                        <div className="flex flex-wrap gap-1.5">
                          {activeEdit?.action === "archive" ? (
                            <>
                              <button
                                type="button"
                                className={actionButton}
                                onClick={() => setEditing(null)}
                                disabled={pending}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className={actionButton}
                                onClick={() => void save(activeEdit)}
                                disabled={pending}
                              >
                                Confirm archive
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className={actionButton}
                                aria-label={`Rename ${name}`}
                                onClick={() =>
                                  setEditing({ id, name, action: "rename" })
                                }
                                disabled={pending}
                              >
                                <Pencil
                                  aria-hidden="true"
                                  className="h-3.5 w-3.5"
                                />{" "}
                                Rename
                              </button>
                              <button
                                type="button"
                                className={actionButton}
                                aria-label={`Archive ${name}`}
                                onClick={() =>
                                  setEditing({ id, name, action: "archive" })
                                }
                                disabled={pending}
                              >
                                <Archive
                                  aria-hidden="true"
                                  className="h-3.5 w-3.5"
                                />{" "}
                                Archive
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </State>
      </section>
    </Modal>
  );
}
