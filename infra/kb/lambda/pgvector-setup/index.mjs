// Custom-resource handler: pre-creates the pgvector schema + per-KB tables that
// Bedrock's Aurora integration requires *before* a Knowledge Base can be created
// (plan §6.8). Runs the SQL through the RDS Data API as the cluster master user.
//
// All statements are idempotent (IF NOT EXISTS), so Create and Update both run the
// full set; Delete is a no-op (we retain the data). Bump the `version` property on
// the CustomResource to force a re-run after editing the schema.
//
// Node.js 20 Lambda runtime bundles @aws-sdk/* v3, so no dependency install needed.
import { RDSDataClient, ExecuteStatementCommand } from "@aws-sdk/client-rds-data";

const rds = new RDSDataClient({});

const CLUSTER_ARN = process.env.CLUSTER_ARN;
const SECRET_ARN = process.env.SECRET_ARN;
const DATABASE_NAME = process.env.DATABASE_NAME;
const EMBEDDING_DIM = parseInt(process.env.EMBEDDING_DIM ?? "1024", 10);

// One schema per environment, one table per KB scope. Each KB points at exactly
// one table (Bedrock Aurora KBs have no KB-discriminator column), so STATIC /
// ADVISORY / CUSTOMER each get their own table.
const ENVS = ["dev", "prod"];
const SCOPES = ["static", "advisory", "customer"];

function statements() {
  const stmts = ["CREATE EXTENSION IF NOT EXISTS vector;"];
  for (const env of ENVS) {
    const schema = `kb_${env}`;
    stmts.push(`CREATE SCHEMA IF NOT EXISTS ${schema};`);
    for (const scope of SCOPES) {
      const table = `${schema}.kb_${scope}`;
      const idx = `${env}_${scope}`;
      // Required Bedrock column set: id (PK), embedding, chunks, metadata.
      // custom_metadata (jsonb) is auto-populated by Bedrock and enables metadata
      // filtering (e.g. the CUSTOMER company_id boundary) via its GIN index.
      stmts.push(
        `CREATE TABLE IF NOT EXISTS ${table} (
           id uuid PRIMARY KEY,
           embedding vector(${EMBEDDING_DIM}),
           chunks text,
           metadata json,
           custom_metadata jsonb
         );`
      );
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_embedding_idx ON ${table} USING hnsw (embedding vector_cosine_ops);`
      );
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_chunks_idx ON ${table} USING gin (to_tsvector('simple', chunks));`
      );
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_meta_idx ON ${table} USING gin (custom_metadata);`
      );
      // Bedrock's Aurora integration writes each document metadata attribute to a
      // same-named column (it does NOT use custom_metadata unless the KB sets
      // customMetadataField). So pre-create one column per envelope key — MISSING
      // a column fails the whole ingestion ("column <x> does not exist"). Keep this
      // list in sync with every metadata key any upload path emits:
      //   - file uploads:  scope, doc_type, effective_date, company_id
      //   - web crawl:     scope, doc_type, source_type, source_url, page_title
      // company_id gets a btree index — it's the Customer-scope tenant filter.
      for (const col of [
        "scope",
        "doc_type",
        "effective_date",
        "company_id",
        "source_type",
        "source_url",
        "page_title",
      ]) {
        stmts.push(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} text;`);
      }
      stmts.push(
        `CREATE INDEX IF NOT EXISTS ${idx}_company_id_idx ON ${table} (company_id);`
      );
    }
  }
  return stmts;
}

async function exec(sql) {
  // Retry on Aurora scale-to-0 cold start ("...resuming after being auto-paused...").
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
  console.log("pgvector-setup:", event.RequestType);
  if (event.RequestType === "Delete") {
    return { PhysicalResourceId: event.PhysicalResourceId ?? "pgvector-setup" };
  }
  await run();
  return { PhysicalResourceId: "pgvector-setup" };
};
