/* Bedrock ConverseStream client + a stream consumer that reassembles a turn into
   {text, toolUses, stopReason, usage}. In-region (ap-south-1) ON_DEMAND models only —
   the registry residency lint guarantees the modelId is safe before we get here. */

import {
  BedrockRuntimeClient,
  ConverseStreamCommand,
  type Message,
  type Tool,
} from "@aws-sdk/client-bedrock-runtime";

export interface ToolUse {
  toolUseId: string;
  name: string;
  input: Record<string, unknown>;
}

export interface TurnResult {
  text: string;
  toolUses: ToolUse[];
  stopReason: string;
  usage: { inputTokens: number; outputTokens: number };
}

export function makeBedrock(region = process.env.AWS_REGION ?? "ap-south-1"): BedrockRuntimeClient {
  return new BedrockRuntimeClient({ region });
}

export interface ConverseParams {
  modelId: string;
  system: string;
  messages: Message[];
  toolConfig: unknown;
  maxTokens?: number;
}

/** Run one streamed turn. `onText` receives text deltas live (for step_intent). */
export async function streamConverse(
  client: BedrockRuntimeClient,
  params: ConverseParams,
  onText?: (delta: string) => void,
): Promise<TurnResult> {
  const cmd = new ConverseStreamCommand({
    modelId: params.modelId,
    system: [{ text: params.system }],
    messages: params.messages,
    toolConfig: params.toolConfig as never,
    inferenceConfig: { maxTokens: params.maxTokens ?? 2048 },
  });

  const resp = await client.send(cmd);
  let text = "";
  let stopReason = "end_turn";
  const usage = { inputTokens: 0, outputTokens: 0 };

  // reassemble content blocks by index; toolUse input arrives as partial JSON strings.
  const blocks = new Map<number, { name?: string; toolUseId?: string; json: string; isTool: boolean }>();

  for await (const evt of resp.stream ?? []) {
    if (evt.contentBlockStart?.start?.toolUse) {
      const tu = evt.contentBlockStart.start.toolUse;
      blocks.set(evt.contentBlockStart.contentBlockIndex ?? 0, {
        name: tu.name, toolUseId: tu.toolUseId, json: "", isTool: true,
      });
    } else if (evt.contentBlockDelta?.delta) {
      const idx = evt.contentBlockDelta.contentBlockIndex ?? 0;
      const delta = evt.contentBlockDelta.delta;
      if (delta.text) {
        text += delta.text;
        onText?.(delta.text);
      } else if (delta.toolUse?.input !== undefined) {
        const b = blocks.get(idx) ?? { json: "", isTool: true };
        b.json += delta.toolUse.input;
        blocks.set(idx, b);
      }
    } else if (evt.messageStop) {
      stopReason = evt.messageStop.stopReason ?? stopReason;
    } else if (evt.metadata?.usage) {
      usage.inputTokens = evt.metadata.usage.inputTokens ?? 0;
      usage.outputTokens = evt.metadata.usage.outputTokens ?? 0;
    }
  }

  const toolUses: ToolUse[] = [];
  for (const b of blocks.values()) {
    if (!b.isTool || !b.name || !b.toolUseId) continue;
    let input: Record<string, unknown> = {};
    try {
      input = b.json ? JSON.parse(b.json) : {};
    } catch {
      input = { __parse_error: b.json };
    }
    toolUses.push({ toolUseId: b.toolUseId, name: b.name, input });
  }

  return { text, toolUses, stopReason, usage };
}
