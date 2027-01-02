import { expect, test } from "bun:test";
import { fromAnthropic, fromOpenAI, toAnthropic, toOpenAI, type Request } from "../src/assistant/providers";
import type { Content } from "../src/assistant/conversation";
import { friendlyError, reliable, stoppable } from "../src/assistant/reliable";
import { localTurn } from "../src/assistant/localTurn";
import { recommendedModels } from "../src/assistant/useAssistant";

const tools = [{ functionDeclarations: [{ name: "split_clip", description: "Split a clip.", parameters: { type: "object", properties: { clip_id: { type: "string" } } } }] }];
const request = (contents: Content[]): Request => ({ systemInstruction: { parts: [{ text: "You edit video." }] }, contents, tools });

test("a ChatGPT tool call goes back with its id, as a tool message", () => {
  const answer = fromOpenAI({
    choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "call_1", function: { name: "split_clip", arguments: '{"clip_id":"c1"}' } }] } }],
  });
  const call = answer.candidates![0].content!.parts[0].functionCall!;
  expect(call).toEqual({ id: "call_1", name: "split_clip", args: { clip_id: "c1" } });

  const body = toOpenAI("gpt-5", request([
    { role: "user", parts: [{ text: "Split it" }] },
    answer.candidates![0].content!,
    { role: "user", parts: [{ functionResponse: { id: "call_1", name: "split_clip", response: { ok: true } } }] },
  ])) as { messages: { role: string; tool_call_id?: string; tool_calls?: unknown[] }[]; tools: { type: string }[] };
  expect(body.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
  expect(body.messages[2].tool_calls).toHaveLength(1);
  expect(body.messages[3].tool_call_id).toBe("call_1");
  expect(body.tools[0].type).toBe("function");
});

test("a local model's thinking isn't part of its answer, with or without the opening mark", () => {
  const says = (content: string) => fromOpenAI({ choices: [{ message: { content } }] }).candidates![0].content!.parts;
  expect(says("<think>They want { a cut }.</think>\n\nDone.")).toEqual([{ text: "Done." }]);
  expect(says("Hmm, a cut.\n</think>\nDone.")).toEqual([{ text: "Done." }]);
  expect(says("Done.")).toEqual([{ text: "Done." }]);
});

test("a local model that can't take tools gets them as text, and isn't asked with tools again", async () => {
  const sent: { tools?: unknown; messages: { content: string }[] }[] = [];
  const turn = localTurn(async (body) => {
    sent.push(body as (typeof sent)[number]);
    if (sent.at(-1)!.tools) throw new Error("The local AI said: tiny does not support tools.");
    return { choices: [{ message: { content: '<think>{"say": "no"}</think>{"say": "Splitting.", "calls": [{"name": "split_clip", "args": {"clip_id": "c1"}}]}' } }] };
  });
  const ask = request([{ role: "user", parts: [{ text: "Split it" }] }]);
  const parts = (await turn("tiny", ask)).candidates![0].content!.parts;
  expect(parts).toEqual([{ text: "Splitting." }, { functionCall: { id: "call_1", name: "split_clip", args: { clip_id: "c1" } } }]);
  expect(sent[1].messages[0].content).toContain("split_clip");
  await turn("tiny", ask);
  expect(sent.map((b) => Boolean(b.tools))).toEqual([true, false, false]);
  // One whose thinking can't be switched off is asked without that, and keeps its tools.
  const asked: { reasoning_effort?: string; tools?: unknown }[] = [];
  const thinker = localTurn(async (body) => {
    asked.push(body as (typeof asked)[number]);
    if (asked.at(-1)!.reasoning_effort) throw new Error("The local AI said: reasoning_effort must be low, medium or high.");
    return { choices: [{ message: { content: "Done." } }] };
  });
  expect((await thinker("big", ask)).candidates![0].content!.parts).toEqual([{ text: "Done." }]);
  expect(asked.map((b) => [b.reasoning_effort, Boolean(b.tools)])).toEqual([["none", true], [undefined, true]]);
  // Anything else that's wrong is said, not tried again.
  const off = localTurn(() => Promise.reject(new Error("Nothing answered at http://127.0.0.1:1234/v1.")));
  expect(off("tiny", ask)).rejects.toThrow("Nothing answered");
});

test("Claude's turn goes back unchanged (thinking too), with tool results in one message", () => {
  const thinking = { type: "thinking", thinking: "", signature: "sig" };
  const use = { type: "tool_use", id: "toolu_1", name: "split_clip", input: { clip_id: "c1" } };
  const answer = fromAnthropic({ stop_reason: "tool_use", content: [thinking, use] });
  const parts = answer.candidates![0].content!.parts;
  expect(parts[0].thought).toBe(true);
  expect(parts[1].functionCall).toEqual({ id: "toolu_1", name: "split_clip", args: { clip_id: "c1" } });

  const body = toAnthropic("claude-opus-5", request([
    { role: "user", parts: [{ text: "Split it" }] },
    answer.candidates![0].content!,
    { role: "user", parts: [{ functionResponse: { id: "toolu_1", name: "split_clip", response: { ok: true } } }] },
  ])) as { system: string; max_tokens: number; fallbacks?: string; messages: { role: string; content: { type: string; tool_use_id?: string }[] }[]; tools: { input_schema: unknown }[] };
  expect(body.system).toBe("You edit video.");
  expect(body.max_tokens).toBeGreaterThan(0);
  expect(body.fallbacks).toBe("default");
  expect(body.messages[1].content).toEqual([thinking, use]);
  expect(body.messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_1" });
  expect(body.tools[0].input_schema).toEqual(tools[0].functionDeclarations[0].parameters);
  // Older models don't take the fallback beta.
  expect((toAnthropic("claude-haiku-4-5", request([])) as { fallbacks?: string }).fallbacks).toBeUndefined();
});

test("a refusal from Claude is reported, not read as an empty answer", () => {
  expect(fromAnthropic({ stop_reason: "refusal", content: [] }).candidates![0]).toEqual({ finishReason: "refusal" });
});

test("Gemini's limit for a minute isn't called an empty account; ChatGPT's empty account is", () => {
  const gemini = "HTTP 429: You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: free_tier_requests, limit: 20. Please retry in 27.9s.";
  expect(friendlyError(gemini, "gemini-flash", "gemini")).toContain("wait a little");
  expect(friendlyError(gemini.replace("limit: 20", "limit: 0"), "gemini-pro", "gemini")).toContain("free plan");
  expect(friendlyError("HTTP 429: You exceeded your current quota, please check your plan and billing details.", "gpt-5", "openai")).toContain("out of credit");
});

test("the newest Claude of each kind is recommended", () => {
  const listed = ["claude-sonnet-5-6", "claude-opus-5-6", "claude-haiku-5-5", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5"].map((id) => ({ id, label: id }));
  expect(recommendedModels(listed, "anthropic").map((m) => m.id)).toEqual(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"]);
});

test("Stop ends the wait for an answer, and between two tries, and asks nothing more", async () => {
  let asked = 0;
  const never = stoppable(() => (asked++, new Promise(() => {})));
  const waiting = reliable(never.send, ["another"], () => {}, never.wait)("one", {});
  never.stop();
  expect(waiting).rejects.toThrow("Stopped");
  expect(never.send("one", {})).rejects.toThrow("Stopped");
  const busy = stoppable(() => (asked++, setTimeout(() => busy.stop(), 5), Promise.reject(new Error("HTTP 503: overloaded"))));
  await expect(reliable(busy.send, ["another"], () => {}, busy.wait)("one", {})).rejects.toThrow("Stopped");
  expect([asked, busy.isOver()]).toEqual([2, true]);
});
