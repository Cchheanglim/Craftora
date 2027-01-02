/** One request to a local AI server, whatever its model can do. */
import type { Answer } from "./conversation";
import { fromOpenAI, toOpenAI, type Request } from "./providers";
import { fromAgentText, toAgentPrompt } from "./agentText";

type OpenAIAnswer = Parameters<typeof fromOpenAI>[0];

/**
 * `send` posts a request in ChatGPT's shape. Many small models can't take tools: their server says so, and from then on
 * they get the tools and the conversation as one text, like the AI programs (`agentText.ts`).
 */
export function localTurn(send: (body: unknown) => Promise<unknown>) {
  let asText = false;
  return async (model: string, request: Request): Promise<Answer> => {
    if (!asText) {
      try {
        return fromOpenAI((await send(toOpenAI(model, request))) as OpenAIAnswer);
      } catch (err) {
        if (!/\btools?\b/i.test(err instanceof Error ? err.message : String(err))) throw err;
        asText = true;
      }
    }
    const answer = fromOpenAI((await send({ model, messages: [{ role: "user", content: toAgentPrompt(request) }] })) as OpenAIAnswer);
    return fromAgentText(answer.candidates?.[0]?.content?.parts.map((p) => p.text ?? "").join("") ?? "");
  };
}
