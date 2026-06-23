# Riko KB Infrastructure (P0)

CDK app that provisions the managed **AWS Bedrock Knowledge Base** stack backing the
admin KB content console — the P0 provisioning layer for the managed-KB work.

> Run from the **provisioning machine** via `riko-deploy` (AdministratorAccess).
> Account `033462815176`, region `ap-south-1`.

## What it creates

**`KbShared`** (deploy once):
- Aurora Serverless v2 PostgreSQL cluster (pgvector, RDS Data API on) in a minimal
  no-NAT isolated VPC. One shared cluster for both envs.
- The pgvector extension, per-env schemas (`kb_dev`, `kb_prod`), and **six KB tables**
  (`kb_<env>.kb_{static,advisory,customer}`) with HNSW (`vector_cosine_ops`) + GIN
  indexes — created by a custom-resource Lambda over the Data API *before* any KB.
- S3 data-source bucket `riko-kb-033462815176` (env-prefixed `dev/` `prod/`,
  scope-subprefixed `static/` `advisory/` `customer/`).
- Bedrock KB **service role** `riko-kb-service-role` (invoke Titan v2, Aurora via
  Data API + secret, read the bucket).

**`KbEnv-dev`** / **`KbEnv-prod`** (deploy per env):
- `KB-STATIC-<env>`, `KB-ADVISORY-<env>`, `KB-CUSTOMER-<env>` (Titan v2, 1024-dim,
  semantic chunking), each mapped to its own Aurora table.
- Data sources: **STATIC/ADVISORY** get S3 + Custom; **CUSTOMER** gets Custom only
  (pooled per-tenant, view-only in admin). **Web Crawler is intentionally absent** —
  it's unsupported on an Aurora vector store (OpenSearch Serverless only), so web links
  ingest via fetch/extract → S3 as a follow-up.

## Deploy

```bash
cd infra/kb
npm install
npx cdk bootstrap aws://033462815176/ap-south-1   # once per account/region
npm run deploy:shared                              # Aurora + schema + bucket + role
npm run deploy:dev                                 # dev KBs + data sources
npm run deploy:prod                                # prod KBs (start empty, promote-only)
# or: npm run deploy:all
```

Cross-stack refs mean the env stacks depend on `KbShared`; `--all` orders them.

## Seed + verify (P0.8–P0.9 → Gate P0)

After `deploy:shared` + `deploy:dev`, capture the stack outputs (KB IDs, data-source
IDs, bucket) — these feed the app's `.env` in P1.

> The original in-repo seed (`seed/static/riko-canon.md`) was a one-time pipeline-
> verification doc; it has been removed now that ingestion goes through the admin
> Sources tab. For a quick CLI smoke test, copy any markdown file in its place.

```bash
# Add a document to the STATIC dev S3 prefix (normally done via the admin Sources tab)
aws s3 cp <your-doc>.md s3://riko-kb-033462815176/dev/static/ --region ap-south-1

# Kick the S3 data source ingestion (IDs from `KbEnv-dev` outputs)
aws bedrock-agent start-ingestion-job \
  --knowledge-base-id <KbSTATICId> --data-source-id <DsSTATICS3Id> --region ap-south-1

# Poll to INDEXED
aws bedrock-agent list-ingestion-jobs \
  --knowledge-base-id <KbSTATICId> --data-source-id <DsSTATICS3Id> --region ap-south-1

# Gate P0: a CLI Retrieve against KB-STATIC-dev returns hits
aws bedrock-agent-runtime retrieve \
  --knowledge-base-id <KbSTATICId> --region ap-south-1 \
  --retrieval-query '{"text":"What is Riko?"}'
```

**🚦 Gate P0 passes when that `retrieve` returns hits.** Do not start
P1 until it does.

## Notes / known follow-ups

- **Engine version.** Pinned to Aurora PostgreSQL `VER_16_6`. If `cdk deploy` reports
  it's unavailable in `ap-south-1`, run
  `aws rds describe-db-engine-versions --engine aurora-postgresql --region ap-south-1`
  and update `lib/shared-stack.ts` to a supported pgvector-capable version (≥ 15.5).
- **Bedrock uses the cluster master secret** for runtime Aurora access (simplest
  correct path for v1). P4 hardening can introduce a least-privilege `bedrock_user`
  role + dedicated secret.
- **Web Crawler seed URL** is a placeholder (`https://www.rikoai.in/`); it is never
  crawled until an operator sets a real URL via the Sources tab (P2).
- **`RemovalPolicy.RETAIN`** on the cluster and bucket protects KB data — teardown
  requires manual deletion of those resources.
- **Deviation from "3 data sources per KB":** CUSTOMER intentionally has 1 (Custom)
  — see plan §0.3/§0.4 rationale above.
- **IAM tightening (P4):** the app runtime roles (`riko-aws-dev`/`riko-aws-prod`) are
  authored in P1 and scoped to the actual KB ARNs emitted by these outputs in P4.
