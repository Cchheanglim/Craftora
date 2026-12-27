import { useState } from "react";
import { changeGroups, freeGroupName, putInGroup, useGroups, type GroupKind } from "../lib/groups";
import type { MenuItem } from "./ContextMenu";
import { Icon } from "./Icon";
import "./GroupBar.css";

/**
 * The user's groups in a panel of their own things (`all`: their paths). Gives the open group's name (undefined: All),
 * `bar` to show over the list, `inOpen` to keep only what's in it, and `moveTo`, the menu item that moves one.
 */
export function useGroupBar(kind: GroupKind, all: string[]) {
  const groups = useGroups(kind);
  const [picked, setPicked] = useState<string | null>(null);
  /** The name being typed: for a new group (`path`: what goes in it first), or the open one's. */
  const [naming, setNaming] = useState<{ text: string; rename?: string; path?: string } | null>(null);
  const open = groups.find((g) => g.name === picked);

  const saveName = () => {
    if (!naming) return;
    const name = freeGroupName(groups.filter((g) => g.name !== naming.rename), naming.text);
    if (!name) return;
    changeGroups(kind, (list) => (naming.rename ? list.map((g) => (g.name === naming.rename ? { ...g, name } : g)) : putInGroup(list, naming.path ? [naming.path] : [], name)));
    setPicked(name);
    setNaming(null);
  };

  const moveTo = (path: string): MenuItem => {
    const now = groups.find((g) => g.paths.includes(path))?.name;
    return {
      label: "Move to",
      icon: "folder",
      items: [
        ...groups.map((g): MenuItem => ({ label: g.name, current: g.name === now, onClick: () => changeGroups(kind, (list) => putInGroup(list, [path], g.name)) })),
        ...(now ? [{ label: "No category", onClick: () => changeGroups(kind, (list) => putInGroup(list, [path])) }] : []),
        ...(groups.length ? (["sep"] as const) : []),
        { label: "Add category…", icon: "plus", onClick: () => setNaming({ text: "", path }) },
      ],
    };
  };

  const tab = (name: string | null, count: number) => (
    <button
      key={name ?? ""}
      type="button"
      className="group-bar__tab"
      aria-pressed={(open?.name ?? null) === name}
      onClick={() => {
        setPicked(name);
        setNaming(null);
      }}
    >
      <span className="truncate">{name ?? "All"}</span>
      <span className="group-bar__count">{count}</span>
    </button>
  );
  const bar = (
    // App reads the open one here, so whatever is imported or dropped meanwhile goes in it.
    <div className="group-bar" data-groups={kind} data-open={open?.name}>
      <div className="group-bar__tabs" role="group" aria-label="Categories">
        {tab(null, all.length)}
        {groups.map((g) => tab(g.name, all.filter((path) => g.paths.includes(path)).length))}
        <button type="button" className="group-bar__tab" onClick={() => setNaming({ text: "" })}>
          <Icon name="plus" size={12} />
          Add category
        </button>
      </div>
      {naming ? (
        <form
          className="group-bar__name"
          onSubmit={(e) => {
            e.preventDefault();
            saveName();
          }}
        >
          <input
            className="field"
            type="text"
            aria-label="Category name"
            placeholder="Category name"
            maxLength={30}
            autoFocus
            value={naming.text}
            onChange={(e) => setNaming({ ...naming, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setNaming(null);
            }}
          />
          <button type="submit" className="btn btn--secondary" disabled={!naming.text.trim()}>
            Save
          </button>
        </form>
      ) : (
        open && (
          <div className="group-bar__edit">
            <button type="button" className="btn btn--ghost" onClick={() => setNaming({ text: open.name, rename: open.name })}>
              Rename
            </button>
            {/* What's in it stays, under All. */}
            <button type="button" className="btn btn--ghost" onClick={() => changeGroups(kind, (list) => list.filter((g) => g.name !== open.name))}>
              Delete category
            </button>
          </div>
        )
      )}
    </div>
  );
  return { open: open?.name, bar, moveTo, inOpen: (path: string) => !open || open.paths.includes(path) };
}

/** What an open group with nothing in it says. */
export const EMPTY_GROUP = "Nothing in this category yet. Import while it's open, or right-click something under All and pick Move to.";
