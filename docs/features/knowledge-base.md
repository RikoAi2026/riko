# Knowledge base — Bedrock KB stack (KB2)

> Status: Living · Last verified: 2026-08-01 · Code: `src/lib/server/{bedrock-kb,kb-v2,kb-jobs,kb-fetch-v2}.ts`,
> `src/app/api/admin/kb2/**`, `src/app/api/kb/*`, `services/riko-agent/src/kb.ts`

## Shape

Two managed Bedrock knowledge bases per environment (Aurora-backed vector store):

| KB | Dev | Prod | Holds |
|---|---|---|---|
| Proprietary | `9GWJQ7IHD6` | `XKLO53FCH2` | Riko's curated advisory/how-to corpus |
| Customer | (env `KB2_CUSTOMER_ID`) | `VBQDYR97EU` | Customer-uploaded documents |

Chunking is HIERARCHICAL (1500/300/60). Sources are **S3 + CUSTOM only** — Bedrock's
native web-crawler data source is unsupported on Aurora KBs, so web content goes
extract → S3 → ingest.

## Pipelines

- **Ingest**: admin upload/crawl → S3 → Step Functions state machine (`riko-kb-ingest`)
  as the durable queue → Bedrock ingestion. Job state in DynamoDB (`riko-kb-jobs`).
- **Promote** (dev → prod): per-document copy + **per-doc dev cleanup** (partial promotes
  once left 69 dev∩prod duplicates — the cleanup is now per-doc for that reason).
- **Retrieval**: chat asks `/api/kb/retrieve` (app) or `kb.ts` (agent, via `KB_ID`);
  results carry source attribution (`/api/kb/source`). `KB_CHAT_ENV` picks the
  environment's KBs; admin-only verification endpoints confirm wiring.

## Consumers

The agent uses KB text as **prose context only** — KB content never becomes a financial
figure (that's the substrate's job). The legacy brain and the admin "chat config" share
the same retrieve path.

## Limitations & operational cautions

- **Job "succeeded" is not proof of indexing** — verify against the Bedrock index
  (`list_knowledge_base_documents`) + S3 when it matters.
- Aurora KB metadata quirks: per-attribute columns are filterable but not returned;
  surfacing `source_url` needs `customMetadataField` + re-ingest.
- Aurora scales to zero on dev — first query after idle needs a cold-start retry.
- Bulk re-ingest can need a second pass for transient failures.
- Prod KB writes go through promote — there is no direct-to-prod ingest path in the UI.
