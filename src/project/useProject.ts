import { useCallback, useMemo, useReducer, useRef } from "react";
import { applyEdit, type EditAction } from "./actions";
import { keyedPatch } from "./keyframes";
import { stepName } from "./stepName";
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
  /** The History panel's name for the step that made `project` ("" while a drag's first change hasn't come yet). */
  name?: string;
  pastNames?: string[];
  futureNames?: string[];
  /** A drag's step: what could be redone before it, for when it changed nothing or Esc drops it. */
  redo?: Pick<State, "future" | "futureSelections" | "futureNames">;
}

/** The first step's name: the picture or project as it was opened. */
const OPENED = "Open";

type Action =
  | { type: "edit"; edit: EditAction; transient: boolean; /** The playhead, seconds: a keyed property changed there gets a key. */ at?: number }
  /** Records an undo step before a drag; the drag's own edits are transient. */
  | { type: "checkpoint" }
  | { type: "undo" }
  | { type: "redo" }
  /**
   * A project built from several named edits at once (the AI assistant applies its edits
   * to a copy, then hands over the result). `transient` as for "edit".
   */
  | { type: "commit"; project: Project; transient: boolean; name?: string }
  /** Another project replaces this one (opened, or new); history starts over. */
  | { type: "reset"; project: Project }
  /** Esc during a drag: back to before it, as if it never began. `clips`: the project's when it did. */
  | { type: "drop"; clips: Project["clips"] }
  /** A new Image editor selection; `transient` (cleared for another picture) isn't an undo step. */
  | { type: "select"; selection: Selection | null; transient: boolean }
  /** Fresh preview links or a found/missing file: not an edit, so it applies to every undo step. */
  | { type: "refreshMedia"; mediaId: string; patch: Partial<MediaItem> };

/**
 * `state` without its current step when that is a checkpoint nothing followed (a slider pressed but not moved, a
 * key on a focused slider): such a step changes nothing, so Undo would look dead and History would list a blank.
 */
const settled = (state: State): State => {
  const n = state.past.length - 1;
  if (state.name !== "" || n < 0 || state.project !== state.past[n]) return state;
  return {
    ...state,
    ...state.redo,
    redo: undefined,
    past: state.past.slice(0, -1),
    pastSelections: state.pastSelections?.slice(0, -1),
    name: namesOf(state.pastNames, state.past.length)[n],
    pastNames: namesOf(state.pastNames, state.past.length).slice(0, -1),
  };
};

/** `state` with `project` as the new current step, called `name` (the old one goes into the past; nothing is left to redo). */
const pushed = (from: State, project: Project, name: string, selection = from.selection ?? null): State => {
  const state = settled(from);
  return {
  project,
  past: [...state.past, state.project].slice(-HISTORY_LIMIT),
  future: [],
  selection,
  pastSelections: [...(state.pastSelections ?? state.past.map(() => null)), state.selection ?? null].slice(-HISTORY_LIMIT),
  futureSelections: [],
  name,
  pastNames: [...namesOf(state.pastNames, state.past.length), state.name || OPENED].slice(-HISTORY_LIMIT),
  futureNames: [],
  };
};

/** `names` as long as its steps (older states kept none). */
const namesOf = (names: string[] | undefined, length: number) => names ?? Array.from({ length }, () => "");

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "edit": {
      const project = applyEdit(state.project, keyed(state.project, action.edit, action.at));
      if (project === state.project) return state;
      // A drag's step is named by its first change (Move, Rotate, Free transform…).
      if (action.transient) return { ...state, project, name: state.name === "" ? stepName(action.edit) : state.name };
      return pushed(state, project, stepName(action.edit));
    }
    case "checkpoint": {
      const { future, futureSelections, futureNames } = settled(state);
      return { ...pushed(state, state.project, ""), redo: { future, futureSelections, futureNames } };
    }
    case "undo": {
      if (settled(state) !== state) return reducer(settled(state), action);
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
        name: namesOf(state.pastNames, state.past.length)[state.past.length - 1],
        pastNames: namesOf(state.pastNames, state.past.length).slice(0, -1),
        futureNames: [state.name ?? "", ...namesOf(state.futureNames, state.future.length)],
      };
    }
    case "redo": {
      if (settled(state) !== state) return reducer(settled(state), action);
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
        name: namesOf(state.futureNames, state.future.length)[0],
        pastNames: [...namesOf(state.pastNames, state.past.length), state.name ?? ""],
        futureNames: namesOf(state.futureNames, state.future.length).slice(1),
      };
    }
    case "commit":
      if (action.project === state.project) return state;
      // Into the open step; a name renames it (a drag that ended as a swap).
      if (action.transient) return { ...state, project: action.project, ...(action.name && { name: action.name }) };
      return pushed(state, action.project, action.name ?? "Several changes");
    case "reset":
      return { project: action.project, past: [], future: [], name: OPENED };
    case "drop": {
      const before = state.past[state.past.length - 1];
      // Another step came in meanwhile (a stroke's save): that one stays.
      return before?.clips === action.clips ? settled({ ...state, project: before, name: "" }) : state;
    }
    case "select":
      if (action.selection === (state.selection ?? null)) return state;
      if (action.transient) return { ...state, selection: action.selection };
      return pushed(state, state.project, action.selection ? "Select" : "Deselect", action.selection);
    case "refreshMedia": {
      // A new source only reaches the steps showing the same file: an older step may hold another (the photo before
      // Remove background), and a list picture made after a cut-out wrote the cut-out into it, so Undo kept it.
      const { source, ...rest } = action.patch;
      const url = state.project.media.find((m) => m.id === action.mediaId)?.source.url;
      const fix = (p: Project): Project => ({
        ...p,
        media: p.media.map((m) => (m.id === action.mediaId ? { ...m, ...rest, ...(source && m.source.url === url && { source }) } : m)),
      });
      // The rest (step names, selections) stays: History listed every older step as "Change" after one of these.
      return { ...state, project: fix(state.project), past: state.past.map(fix), future: state.future.map(fix), redo: state.redo && { ...state.redo, future: state.redo.future.map(fix) } };
    }
  }
}

/** The project plus Undo/Redo. Every change goes through `edit` with a named action. */
/**
 * Keyframes (keyframes.ts): a clip's change to a property that has keys becomes a key at the playhead `at`, as in the
 * popular editor, whoever made it (a slider, a drag on the preview, a preset).
 */
function keyed(project: Project, edit: EditAction, at: number | undefined): EditAction {
  if (edit.type !== "updateClip" || at === undefined) return edit;
  const clip = project.clips.find((c) => c.id === edit.clipId);
  return clip?.keys ? { ...edit, patch: keyedPatch(clip, edit.patch, at - clip.start) } : edit;
}

export function useProject(initial: () => Project) {
  const [state, dispatch] = useReducer(reducer, undefined, () => ({ project: initial(), past: [], future: [], name: OPENED }));
  // The playhead, for keyed changes (App sets it once the player exists).
  const clock = useRef<() => number>(() => 0);
  const edit = useCallback((edit: EditAction) => dispatch({ type: "edit", edit, transient: false, at: clock.current() }), []);
  const editLive = useCallback((edit: EditAction) => dispatch({ type: "edit", edit, transient: true, at: clock.current() }), []);
  const checkpoint = useCallback(() => dispatch({ type: "checkpoint" }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const commit = useCallback((project: Project, transient: boolean, name?: string) => dispatch({ type: "commit", project, transient, name }), []);
  const drop = useCallback((clips: Project["clips"]) => dispatch({ type: "drop", clips }), []);
  const reset = useCallback((project: Project) => dispatch({ type: "reset", project }), []);
  const select = useCallback((selection: Selection | null, transient = false) => dispatch({ type: "select", selection, transient }), []);
  const refreshMedia = useCallback((mediaId: string, patch: Partial<MediaItem>) => dispatch({ type: "refreshMedia", mediaId, patch }), []);
  // The same object until the project changes: effects that depend on it (App's event listeners)
  // re-subscribed on every playback frame when this was a new object each render.
  return useMemo(() => {
    const shown = settled(state);
    return {
      project: state.project,
      selection: state.selection ?? null,
      canUndo: shown.past.length > 0,
      canRedo: shown.future.length > 0,
      /** The History panel: every step's name, oldest first, and which one is now (later ones can be redone). */
      history: { names: [...namesOf(shown.pastNames, shown.past.length), shown.name || OPENED, ...namesOf(shown.futureNames, shown.future.length)], at: shown.past.length },
      edit,
      /** For live updates during a drag, after `checkpoint`. */
      editLive,
      checkpoint,
      undo,
      redo,
      commit,
      drop,
      reset,
      /** Sets the Image editor's selection as an undo step (`transient`: without one). */
      select,
      refreshMedia,
      /** Where the playhead is (seconds), read when a change is made. */
      clock,
    };
  }, [state, edit, editLive, checkpoint, undo, redo, commit, drop, reset, select, refreshMedia]);
}

export type ProjectApi = ReturnType<typeof useProject>;
