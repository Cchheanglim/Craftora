import { useCallback, useMemo, useReducer } from "react";
import { applyEdit, type EditAction } from "./actions";
import type { Selection } from "../lib/selection";
import type { MediaItem, Project } from "./model";

const HISTORY_LIMIT = 100;

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  /** The Image editor's selection: not saved, but each undo step brings back the one it had, as in photo editors. */
  selection?: Selection | null;
  /** The selection at each step in `past` / `future`, side by side. */
  pastSelections?: (Selection | null)[];
  futureSelections?: (Selection | null)[];
}

type Action =
  | { type: "edit"; edit: EditAction; transient: boolean }
  /** Records an undo step before a drag; the drag's own edits are transient. */
  | { type: "checkpoint" }
  | { type: "undo" }
  | { type: "redo" }
  /**
   * A project built from several named edits at once (the AI assistant applies its edits
   * to a copy, then hands over the result). `transient` as for "edit".
   */
  | { type: "commit"; project: Project; transient: boolean }
  /** Another project replaces this one (opened, or new); history starts over. */
  | { type: "reset"; project: Project }
  /** A new Image editor selection; `transient` (cleared for another picture) isn't an undo step. */
  | { type: "select"; selection: Selection | null; transient: boolean }
  /** Fresh preview links or a found/missing file: not an edit, so it applies to every undo step. */
  | { type: "refreshMedia"; mediaId: string; patch: Partial<MediaItem> };

/** `state` with `project` as the new current step (the old one goes into the past; nothing is left to redo). */
const pushed = (state: State, project: Project, selection = state.selection ?? null): State => ({
  project,
  past: [...state.past, state.project].slice(-HISTORY_LIMIT),
  future: [],
  selection,
  pastSelections: [...(state.pastSelections ?? state.past.map(() => null)), state.selection ?? null].slice(-HISTORY_LIMIT),
  futureSelections: [],
});

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "edit": {
      const project = applyEdit(state.project, action.edit);
      if (project === state.project) return state;
      if (action.transient) return { ...state, project };
      return pushed(state, project);
    }
    case "checkpoint":
      return pushed(state, state.project);
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      const selections = state.pastSelections ?? [];
      return {
        project: previous,
        past: state.past.slice(0, -1),
        future: [state.project, ...state.future],
        selection: selections[state.past.length - 1] ?? null,
        pastSelections: selections.slice(0, state.past.length - 1),
        futureSelections: [state.selection ?? null, ...(state.futureSelections ?? state.future.map(() => null))],
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      const selections = state.futureSelections ?? [];
      return {
        project: next,
        past: [...state.past, state.project],
        future: state.future.slice(1),
        selection: selections[0] ?? null,
        pastSelections: [...(state.pastSelections ?? state.past.map(() => null)), state.selection ?? null],
        futureSelections: selections.slice(1),
      };
    }
    case "commit":
      if (action.project === state.project) return state;
      if (action.transient) return { ...state, project: action.project };
      return pushed(state, action.project);
    case "reset":
      return { project: action.project, past: [], future: [] };
    case "select":
      if (action.selection === (state.selection ?? null)) return state;
      if (action.transient) return { ...state, selection: action.selection };
      return pushed(state, state.project, action.selection);
    case "refreshMedia": {
      // A new source only reaches the steps showing the same file: an older step may hold another (the photo before
      // Remove background), and a list picture made after a cut-out wrote the cut-out into it, so Undo kept it.
      const { source, ...rest } = action.patch;
      const url = state.project.media.find((m) => m.id === action.mediaId)?.source.url;
      const fix = (p: Project): Project => ({
        ...p,
        media: p.media.map((m) => (m.id === action.mediaId ? { ...m, ...rest, ...(source && m.source.url === url && { source }) } : m)),
      });
      return { project: fix(state.project), past: state.past.map(fix), future: state.future.map(fix) };
    }
  }
}

/** The project plus Undo/Redo. Every change goes through `edit` with a named action. */
export function useProject(initial: () => Project) {
  const [state, dispatch] = useReducer(reducer, undefined, () => ({ project: initial(), past: [], future: [] }));
  const edit = useCallback((edit: EditAction) => dispatch({ type: "edit", edit, transient: false }), []);
  const editLive = useCallback((edit: EditAction) => dispatch({ type: "edit", edit, transient: true }), []);
  const checkpoint = useCallback(() => dispatch({ type: "checkpoint" }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const commit = useCallback((project: Project, transient: boolean) => dispatch({ type: "commit", project, transient }), []);
  const reset = useCallback((project: Project) => dispatch({ type: "reset", project }), []);
  const select = useCallback((selection: Selection | null, transient = false) => dispatch({ type: "select", selection, transient }), []);
  const refreshMedia = useCallback((mediaId: string, patch: Partial<MediaItem>) => dispatch({ type: "refreshMedia", mediaId, patch }), []);
  // The same object until the project changes: effects that depend on it (App's event listeners)
  // re-subscribed on every playback frame when this was a new object each render.
  return useMemo(
    () => ({
      project: state.project,
      selection: state.selection ?? null,
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
      edit,
      /** For live updates during a drag, after `checkpoint`. */
      editLive,
      checkpoint,
      undo,
      redo,
      commit,
      reset,
      /** Sets the Image editor's selection as an undo step (`transient`: without one). */
      select,
      refreshMedia,
    }),
    [state, edit, editLive, checkpoint, undo, redo, commit, reset, select, refreshMedia],
  );
}

export type ProjectApi = ReturnType<typeof useProject>;
