// Custom-resource handler — v2 KB schema (KB-INGESTION-REWORK-PLAN §3).
//
// Creates the pgvector tables the NEW 4-KB topology needs, in a fresh schema
// (kb2_<env>) that coexists with the legacy kb_<env> tables during the parallel
// cutover. Two tables per env: kb_proprietary (static+advisory, distinguished by
// a source_type metadata attr) and kb_customer (per-tenant).
//
// KEY DIFFERENCE vs the legacy setup: the v2 KBs set
// `customMetadataField: "custom_metadata"`, so Bedrock writes ALL document
// metadata attributes into the single custom_metadata JSONB column. We therefore
// do NOT pre-create a same-named column per attribute (the rigid legacy hack that
// also left attributes un-returned on Retrieve). New metadata keys need ZERO
// schema change. Filtering rides JSONB indexes (GIN + expression indexes).
//
// All statements are idempotent (IF NOT EXISTS); Create and Update run the full
// set, Delete is a no-op (tables are retained). Bump the CustomResource `version`
// property to force a re-run after editing this schema.
//
// Node.js 20 Lambda runtime bundles @aws-sdk/* v3 — no dependency install needed.
import { RDSDataClient, ExecuteStatementCommand } from "@aws-sdk/client-rds-data";

const rds = new RDSDataClient({});

const CLUSTER_ARN = process.env.CLUSTER_ARN;
const SECRET_ARN = process.env.SECRET_ARN;
const DATABASE_NAME = process.env.DATABASE_NAME;
const EMBEDDING_DIM = parseInt(process.env.EMBEDDING_DIM ?? "1024", 10);

const ENVS = ["dev", "prod"];
// One table per KB. proprietary holds static+advisory (source_type metadata);
// customer is per-tenant (company_id metadata). Each carries the expression
// index its primary filter key needs.
const TABLES = [
  { name: "kb_proprietary", filterKeys: ["source_type", "company_id"] },
  { name: "kb_customer", filterKeys: ["company_id"] },
];

function statements() {
  const stmts = ["CREATE EXTENSION IF NOT EXISTS vector;"];
  for (const env of ENVS) {
    const schema = `kb2_${env}`;
    stmts.push(`CREATE SCHEMA IF NOT EXISTS ${schema};`);
    for (const { name, filterKeys } of TABLES) {
      const table = `${schema}.${name}`;
      const idx = `${env}_${name}`;
      // Bedrock-required column set + the custom_metadata JSONB column that
      // customMetadataField points at. NO per-attribute columns.
      stmts.push(
        `CREATE TABLE IF NOT EXISTS ${table} (
           id uuid PRIMARY KEY,
           embedding vector(${EMBEDDING_DIM}),
           chunks text,
           metadata json,
           custom_metadata jsonb
         );`
      );
      // Vector ANN index (cosine) for semantic search.
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_embedding_idx ON ${table} USING hnsw (embedding vector_cosine_ops);`
      );
      // Full-text index on chunks — required for HYBRID retrieval.
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_chunks_idx ON ${table} USING gin (to_tsvector('simple', chunks));`
      );
      // GIN over the whole metadata JSONB — general attribute containment filters.
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_meta_gin_idx ON ${table} USING gin (custom_metadata);`
      );
      // Btree expression index per primary filter key — fast equality on the
      // hot metadata filters (source_type routing, company_id tenant boundary).
      for (const key of filterKeys) {
        stmts.push(
          `CREATE INDEX IF NOT EXISTS ${idx}_${key}_idx ON ${table} ((custom_metadata->>'${key}'));`
        );
      }
    }
  }
  return stmts;
}

async function exec(sql) {
  // Retry on Aurora resume (the cluster is pinned to a 0.5-ACU floor now, but
  // keep the guard — a freshly-created cluster can still report resuming).
  for (let attempt = 0; ; attempt++) {
    try {
      return await rds.send(
        new ExecuteStatementCommand({
          resourceArn: CLUSTER_ARN,
          secretArn: SECRET_ARN,
          database: DATABASE_NAME,
          sql,
        })
      );
    } catch (err) {
      const msg = String(err?.message ?? err);
      if (attempt >= 10 || !/resuming|paused/i.test(msg)) throw err;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function run() {
  for (const sql of statements()) {
    await exec(sql);
  }
}

export const handler = async (event) => {
  console.log("pgvector-setup-v2:", event.RequestType);
  if (event.RequestType === "Delete") {
    return { PhysicalResourceId: event.PhysicalResourceId ?? "pgvector-setup-v2" };
  }
  await run();
  return { PhysicalResourceId: "pgvector-setup-v2" };
};
