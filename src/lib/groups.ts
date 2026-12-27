import { useSyncExternalStore } from "react";
import { store, stored } from "./stored";

/**
 * The user's own groups for what they brought in (owner 2026-12-27): stickers, GIFs, Sound FX, frames and LUTs, each kind
 * with its own list. Something is in one group at most, by its file's path (a LUT by its id); All shows every one
 * (components/GroupBar.tsx).
 */
export type GroupKind = "stickers" | "gifs" | "sounds" | "frames" | "looks";
export interface Group {
  name: string;
  paths: string[];
}

/** The groups as they were saved; what isn't one is left out. */
export function readGroups(saved: string | null | undefined): Group[] {
  try {
    const list: unknown = JSON.parse(saved ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.flatMap((g: Partial<Group> | null) =>
      typeof g?.name === "string" && Array.isArray(g.paths) ? [{ name: g.name, paths: g.paths.filter((p) => typeof p === "string") }] : [],
    );
  } catch {
    return [];
  }
}

/** `paths` put in the group named `to` (made when there's none), out of the one they were in; in no group without `to`. */
export function putInGroup(groups: Group[], paths: string[], to?: string): Group[] {
  const rest = groups.map((g) => ({ ...g, paths: g.paths.filter((p) => !paths.includes(p)) }));
  if (!to) return rest;
  if (!rest.some((g) => g.name === to)) rest.push({ name: to, paths: [] });
  return rest.map((g) => (g.name === to ? { ...g, paths: [...g.paths, ...paths] } : g));
}

/** `name` for a group, tidied, with a number after it when another one has it ("Cats 2"); empty when there's no name. */
export function freeGroupName(groups: Group[], name: string): string {
  const own = name.trim().slice(0, 30);
  const taken = (n: string) => n.toLowerCase() === "all" || groups.some((g) => g.name.toLowerCase() === n.toLowerCase());
  let free = own;
  for (let i = 2; own && taken(free); i++) free = `${own} ${i}`;
  return free;
}

const key = (kind: GroupKind) => `craftora.groups.${kind}`;
const lists = new Map<GroupKind, Group[]>();
const watchers = new Set<() => void>();
const watch = (changed: () => void) => (watchers.add(changed), () => void watchers.delete(changed));

export function groupsOf(kind: GroupKind): Group[] {
  let list = lists.get(kind);
  if (!list) lists.set(kind, (list = readGroups(stored(key(kind)))));
  return list;
}

export function changeGroups(kind: GroupKind, change: (groups: Group[]) => Group[]) {
  const next = change(groupsOf(kind));
  lists.set(kind, next);
  store(key(kind), JSON.stringify(next));
  watchers.forEach((changed) => changed());
}

/** The group open in a panel now (GroupBar.tsx), if one is: what's brought in goes in it. */
export const openGroup = (kind: GroupKind) => document.querySelector<HTMLElement>(`[data-groups="${kind}"]`)?.dataset.open;

export const useGroups = (kind: GroupKind) => useSyncExternalStore(watch, () => groupsOf(kind));
