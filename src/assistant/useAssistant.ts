/**
 * A conversation with the editing assistant on the user's own AI (Gemini, OpenAI or Claude, see
 * `providers.ts`). Each user message carries the current timeline; the AI answers with tool
 * calls, which are applied to a copy of the project and handed to the editor as one undo
 * step, until it replies in words.
 */
import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Project } from "../project/model";
import type { ProjectApi } from "../project/useProject";
import { ShortIds } from "./tools";
import { runTurn, type Answer, type Content } from "./conversation";
import { friendlyError, reliable, stoppable } from "./reliable";
import { fromAnthropic, fromOpenAI, toAnthropic, toOpenAI, type Provider, type Request } from "./providers";
import { localTurn } from "./localTurn";
import { isKeyed, OWN_MODEL, targetOf, type Found, type Source } from "./agents";
import { fromAgentText, toAgentPrompt } from "./agentText";

export interface ModelInfo {
  id: string;
  label: string;
}

export type ChatEntry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "action"; text: string }
  | { kind: "error"; text: string };

const message = (err: unknown) => (typeof err === "string" ? err : err instanceof Error ? err.message : String(err));

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw new Error(message(err));
  }
}

export const hasKey = (provider: Provider) => invoke<boolean>("assistant_has_key", { provider });
export const setKey = (provider: Provider, key: string | null) => call<void>("assistant_set_key", { provider, key });
/** The models this key can use, as the provider lists them. */
export const listModels = (provider: Provider) =>
  call<ModelInfo[]>("assistant_models", { provider }).catch((err: Error) => Promise.reject(new Error(friendlyError(err.message, undefined, provider))));

/** The agent programs and local AI servers on this PC, found or not. */
export const scanAgents = () => call<Found[]>("agents_scan");
/** Turns on the server of a local AI app the scan found switched off; done once it answers. */
export const startLocalAi = (found: Found) => call<void>("start_local_ai", { address: found.id });
/** The models an AI program on this PC can use besides its own setting (quicker ones say so). */
export const agentModels = (program: string) => call<ModelInfo[]>("agent_models", { program });
/** The models a local AI server has; also how an address is checked before it's kept. */
export const localModels = (address: string) => call<ModelInfo[]>("local_models", { address });

/** One request to `source`, translated from and back to the conversation's (Gemini's) shape. */
function generateWith(source: Source): (model: string, body: unknown) => Promise<Answer> {
  if (source.startsWith("program:"))
    return async (model, body) =>
      fromAgentText(await call<string>("agent_run", { program: targetOf(source), prompt: toAgentPrompt(body as Request), model: model === OWN_MODEL.id ? null : model }));
  if (source.startsWith("server:")) {
    const send = localTurn((body) => call("local_generate", { address: targetOf(source), body }));
    return (model, body) => send(model, body as Request);
  }
  const provider = source as Provider;
  const send = <T,>(model: string, body: unknown) => call<T>("assistant_generate", { provider, model, body });
  if (provider === "openai") return async (model, body) => fromOpenAI(await send(model, toOpenAI(model, body as Request)));
  if (provider === "anthropic") return async (model, body) => fromAnthropic(await send(model, toAnthropic(model, body as Request)));
  return (model, body) => send<Answer>(model, body);
}

/** "gemini-3.8-flash" → 3.8, for picking the newest of a family. */
const version = (id: string) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0);

export interface Recommendation extends ModelInfo {
  /** Why to pick it, in a few words. */
  why: string;
}

/**
 * Two or three good choices from everything the key can use: the newest stable Flash (fast,
 * generous free limits), the newest flagship (smartest) and the newest Flash-Lite (cheapest).
 */
export function recommendedModels(models: ModelInfo[], provider: Provider = "gemini"): Recommendation[] {
  if (provider !== "gemini") return otherRecommendations(models, provider);
  const stable = models.filter((m) => !/preview|exp|latest|\d{3,}$/i.test(m.id)).sort((a, b) => version(b.id) - version(a.id));
  const picks: Recommendation[] = [];
  const add = (m: ModelInfo | undefined, why: string) => m && !picks.some((p) => p.id === m.id) && picks.push({ ...m, why });
  add(stable.find((m) => /flash/.test(m.id) && !/lite/.test(m.id)), "fast, recommended");
  add(stable.find((m) => !/flash|lite|nano/.test(m.id)), "smartest, may need a paid plan");
  add(stable.find((m) => /lite/.test(m.id)), "quickest and cheapest");
  // Nothing matched the usual names: the first few, so there's always something to pick.
  if (picks.length === 0) models.slice(0, 3).forEach((m) => add(m, ""));
  return picks;
}

/** Claude (it lists its newest models first): Opus (smartest), then quicker Sonnet and Haiku. OpenAI: the newest full and mini GPT. */
function otherRecommendations(models: ModelInfo[], provider: Provider): Recommendation[] {
  const pick = (id: RegExp | ((m: ModelInfo) => boolean), why: string) => {
    const m = models.find((x) => (typeof id === "function" ? id(x) : id.test(x.id)));
    return m ? [{ ...m, why }] : [];
  };
  const picks =
    provider === "anthropic"
      ? [...pick(/^claude-opus-/, "smartest, recommended"), ...pick(/^claude-sonnet-/, "faster, cheaper"), ...pick(/^claude-haiku-/, "quickest and cheapest")]
      : [
          ...pick((m) => /^gpt-\d/.test(m.id) && !/mini|nano|\d{4}-\d{2}/.test(m.id), "smartest, recommended"),
          ...pick((m) => /^gpt-\d.*mini$/.test(m.id), "faster, cheaper"),
        ];
  return picks.length ? picks : models.slice(0, 3).map((m) => ({ ...m, why: "" }));
}

/**
 * Models to fall back on when the chosen one is busy or not in the user's plan: the stable
 * Flash models, newest first (they're in the free plan and good at editing).
 */
export function fallbackModels(models: ModelInfo[]): string[] {
  return models
    .filter((m) => /flash/.test(m.id) && !/preview|exp|latest|\d{3,}$/i.test(m.id))
    .sort((a, b) => version(b.id) - version(a.id) || Number(/lite/.test(a.id)) - Number(/lite/.test(b.id)))
    .map((m) => m.id);
}

/** A sensible default: the first recommendation. */
export const preferredModel = (models: ModelInfo[], provider: Provider = "gemini"): string | undefined => recommendedModels(models, provider)[0]?.id;


interface Options {
  api: ProjectApi;
  /** The project as it is right now (read at the moment of each step). */
  current: () => Project;
  playhead: () => number;
  seek: (t: number) => void;
  provider: Source;
  model: string;
  /** Tried in order when `model` is busy or not in the plan. */
  fallbacks: string[];
}

export function useAssistant({ api, current, playhead, seek, provider, model, fallbacks }: Options) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [busy, setBusy] = useState(false);
  /** The whole conversation (in Gemini's shape); the AI's own turns are kept exactly as received. */
  const history = useRef<Content[]>([]);
  const ids = useRef(new ShortIds());
  const stopRef = useRef(() => {});

  const send = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || busy || !model) return;
      // What a chat started over still had to say is dropped.
      const chat = history.current;
      const add = (entry: ChatEntry) => history.current === chat && setEntries((list) => [...list, entry]);
      add({ kind: "user", text: prompt });
      setBusy(true);
      const ai = stoppable(generateWith(provider));
      stopRef.current = ai.stop;
      try {
        const reply = await runTurn({
          model,
          prompt,
          history: chat,
          ids: ids.current,
          generate: reliable(
            ai.send,
            fallbacks,
            (from, to, why) => add({ kind: "action", text: `${to} answered instead of ${from}. ${why}` }),
            ai.wait,
            // Agents and local servers word their own errors (no HTTP codes), so it's unused there.
            isKeyed(provider) ? provider : undefined,
          ),
          current,
          playhead,
          seek,
          // All edits made for this message become one undo step.
          commit: api.commit,
          onAction: (line) => add({ kind: "action", text: line }),
        });
        add({ kind: "assistant", text: reply });
      } catch (err) {
        add({ kind: ai.isOver() ? "assistant" : "error", text: message(err) });
      } finally {
        setBusy(false);
      }
    },
    [api, busy, current, provider, model, fallbacks, playhead, seek],
  );

  /** Starts over: the AI forgets the conversation, and an answer it was working on is dropped. */
  const reset = useCallback(() => {
    stopRef.current();
    history.current = [];
    setEntries([]);
  }, []);

  return { entries, busy, send, stop: () => stopRef.current(), reset };
}
