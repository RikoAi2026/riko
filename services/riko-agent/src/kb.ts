/* search_knowledge backing — Bedrock KB v2 Retrieve (bedrock-agent-runtime).
   Retrieves finance-domain passages (definitions, benchmarks, best practice) from the
   managed Knowledge Base. Returns hits only (title + snippet); the agent weaves them in
   and the journal records what was retrieved (no inline citations — trace, not claim).

   Residency: the KB + its embedder run in ap-south-1 (audited in P5). If no KB_ID is
   configured, returns empty gracefully so the loop still runs. */

import {
  BedrockAgentRuntimeClient,
  RetrieveCommand,
} from "@aws-sdk/client-bedrock-agent-runtime";

export interface KbHit {
  title: string;
  snippet: string;
  score?: number;
}

export interface KbClient {
  /** `topK` overrides the client default per call, so the admin registry's `kb_top_k` can take
   *  effect without rebuilding the client (it is constructed once at module scope). */
  search: (query: string, topK?: number) => Promise<{ hits: KbHit[] }>;
}

export function makeKbClient(opts: {
  knowledgeBaseId?: string;
  region?: string;
  topK?: number;
}): KbClient {
  const { knowledgeBaseId, region = process.env.AWS_REGION ?? "ap-south-1", topK = 5 } = opts;
  const clamp = (n: number) => Math.min(Math.max(Math.floor(n), 1), 20); // mirrors the seed's 1–20
  if (!knowledgeBaseId) {
    return { search: async () => ({ hits: [] }) }; // no KB configured → graceful empty
  }
  const client = new BedrockAgentRuntimeClient({ region });
  return {
    async search(query: string, perCallTopK?: number) {
      if (!query.trim()) return { hits: [] };
      const k = clamp(perCallTopK ?? topK);
      const res = await client.send(
        new RetrieveCommand({
          knowledgeBaseId,
          retrievalQuery: { text: query },
          retrievalConfiguration: { vectorSearchConfiguration: { numberOfResults: k } },
        }),
      );
      const hits: KbHit[] = (res.retrievalResults ?? []).map((r) => ({
        title:
          (r.metadata?.title as string) ??
          (r.location?.s3Location?.uri as string) ??
          (r.location?.webLocation?.url as string) ??
          "source",
        snippet: (r.content?.text ?? "").slice(0, 400),
        score: r.score,
      }));
      return { hits };
    },
  };
}
