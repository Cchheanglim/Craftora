/** One request to a local AI server, whatever its model can do. */
import type { Answer } from "./conversation";
import { fromOpenAI, toOpenAI, type Request } from "./providers";
import { fromAgentText, toAgentPrompt } from "./agentText";

type OpenAIAnswer = Parameters<typeof fromOpenAI>[0];

/**
 * `send` posts a request in ChatGPT's shape. What a server or its model can't take, it says, and it isn't asked for again:
 * - Not thinking first: an editing step is small, and on a laptop a model thought a minute about one it did in 7 seconds.
 * - Tools: many small models have none. They get the tools and the conversation as one text, like the AI programs
 *   (`agentText.ts`).
 */
export function localTurn(send: (body: unknown) => Promise<unknown>) {
  let atOnce = true;
  let asText = false;
  return async (model: string, request: Request): Promise<Answer> => {
    for (;;) {
      const body = asText ? { model, messages: [{ role: "user", content: toAgentPrompt(request) }] } : (toOpenAI(model, request) as object);
      try {
        const answer = fromOpenAI((await send(atOnce ? { ...body, reasoning_effort: "none" } : body)) as OpenAIAnswer);
        return asText ? fromAgentText(answer.candidates?.[0]?.content?.parts.map((p) => p.text ?? "").join("") ?? "") : answer;
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        if (atOnce && /reason|think/i.test(why)) atOnce = false;
        else if (!asText && /\btools?\b/i.test(why)) asText = true;
        else throw err;
      }
    }
  };
}
