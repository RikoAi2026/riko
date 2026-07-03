import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as cr from "aws-cdk-lib/custom-resources";
import * as bedrock from "aws-cdk-lib/aws-bedrock";
import { ISecret } from "aws-cdk-lib/aws-secretsmanager";
import * as path from "path";
import { titanV2Arn } from "./shared-stack";

/* ═══════════════════════════════════════════════════════════════
   v2 KB topology (KB-INGESTION-REWORK-PLAN §2–§3).

   Stands up the NEW 4-KB layout ALONGSIDE the legacy 6 KBs, on the same
   shared Aurora cluster + S3 bucket + Bedrock service role. Per env:
     - proprietary  (static + advisory, via a source_type metadata attr)
     - customer     (per-tenant, view-only in admin)
   Tables live in a fresh kb2_<env> schema so they never collide with the
   legacy kb_<env> tables during the parallel cutover.

   Every KB sets customMetadataField → custom_metadata (JSONB), so metadata is
   flexible (add keys with no schema change) AND returned on Retrieve.
   ═══════════════════════════════════════════════════════════════ */

const DATABASE_NAME = "riko_kb";
const EMBEDDING_DIM = 1024;

// Hierarchical chunking — match on the small child chunk (precise retrieval),
// return the large parent chunk (rich context for the CFO assistant). Chosen over
// SEMANTIC, which fails opaquely ("internal error") on some docs (uncorrelated with
// size/sentence length) and adds per-doc embedding cost at ingest. Hierarchical is
// deterministic + reliable and best fits our sectioned Tally-help + clause-based
// accounting-standard content. levelConfigurations is [parent, child]; both well
// under Titan Embed v2's 8192-token cap.
const HIERARCHICAL_CHUNKING: bedrock.CfnDataSource.VectorIngestionConfigurationProperty = {
  chunkingConfiguration: {
    chunkingStrategy: "HIERARCHICAL",
    hierarchicalChunkingConfiguration: {
      levelConfigurations: [{ maxTokens: 1500 }, { maxTokens: 300 }],
      overlapTokens: 60,
    },
  },
};

type DataSourceType = "S3" | "CUSTOM";

interface KbDef {
  key: "PROPRIETARY" | "CUSTOMER";
  table: string; // table within kb2_<env>
  sources: DataSourceType[];
}

// proprietary is operator-managed (S3 upload + reserved CUSTOM). customer is
// pooled per-tenant via direct ingestion and view-only in admin → CUSTOM only.
const KBS: KbDef[] = [
  { key: "PROPRIETARY", table: "kb_proprietary", sources: ["S3", "CUSTOM"] },
  { key: "CUSTOMER", table: "kb_customer", sources: ["CUSTOM"] },
];

// ── Setup stack: the v2 pgvector schema/tables custom resource ────
export interface KbV2SetupStackProps extends cdk.StackProps {
  cluster: rds.DatabaseCluster;
  secret: ISecret;
}

export class KbV2SetupStack extends cdk.Stack {
  public readonly pgVectorSetup: cdk.CustomResource;

  constructor(scope: Construct, id: string, props: KbV2SetupStackProps) {
    super(scope, id, props);
    const { cluster, secret } = props;

    const setupFn = new lambda.Function(this, "PgVectorSetupV2Fn", {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "..", "lambda", "pgvector-setup-v2")),
      timeout: cdk.Duration.minutes(5),
      environment: {
        CLUSTER_ARN: cluster.clusterArn,
        SECRET_ARN: secret.secretArn,
        DATABASE_NAME,
        EMBEDDING_DIM: String(EMBEDDING_DIM),
      },
    });
    cluster.grantDataApiAccess(setupFn);

    const provider = new cr.Provider(this, "PgVectorV2Provider", { onEventHandler: setupFn });
    this.pgVectorSetup = new cdk.CustomResource(this, "PgVectorV2Setup", {
      serviceToken: provider.serviceToken,
      properties: { version: "1" }, // bump to force a re-run after schema edits
    });
    this.pgVectorSetup.node.addDependency(cluster);
  }
}

// ── Per-env stack: the 2 KBs + data sources ───────────────────────
export interface KbV2EnvStackProps extends cdk.StackProps {
  envName: "dev" | "prod";
  cluster: rds.DatabaseCluster;
  secret: ISecret;
  bucket: s3.Bucket;
  serviceRole: iam.Role;
  pgVectorSetup: cdk.CustomResource;
}

export class KbV2EnvStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: KbV2EnvStackProps) {
    super(scope, id, props);
    const { envName, cluster, secret, bucket, serviceRole, pgVectorSetup } = props;
    const schema = `kb2_${envName}`;

    for (const def of KBS) {
      const kb = new bedrock.CfnKnowledgeBase(this, `Kb${def.key}`, {
        // KB2- prefix: Bedrock KB names are case-INSENSITIVE-unique, so a plain
        // "KB-customer-<env>" collides with the legacy "KB-CUSTOMER-<env>" during
        // the parallel cutover. KB2- keeps the new set distinct (names are
        // cosmetic — the app keys off the generated KB ids / KB2_* env vars).
        name: `KB2-${def.key.toLowerCase()}-${envName}`,
        roleArn: serviceRole.roleArn,
        knowledgeBaseConfiguration: {
          type: "VECTOR",
          vectorKnowledgeBaseConfiguration: {
            embeddingModelArn: titanV2Arn(this.region),
            embeddingModelConfiguration: {
              bedrockEmbeddingModelConfiguration: {
                dimensions: EMBEDDING_DIM,
                embeddingDataType: "FLOAT32",
              },
            },
          },
        },
        storageConfiguration: {
          type: "RDS",
          rdsConfiguration: {
            resourceArn: cluster.clusterArn,
            credentialsSecretArn: secret.secretArn,
            databaseName: DATABASE_NAME,
            tableName: `${schema}.${def.table}`,
            fieldMapping: {
              primaryKeyField: "id",
              vectorField: "embedding",
              textField: "chunks",
              metadataField: "metadata",
              // The flexible-schema lever: all doc metadata → this JSONB column.
              customMetadataField: "custom_metadata",
            },
          },
        },
      });
      kb.node.addDependency(pgVectorSetup); // tables must exist first

      for (const type of def.sources) {
        this.dataSource(def.key, envName, type, kb, bucket);
      }

      new cdk.CfnOutput(this, `Kb${def.key}Id`, {
        value: kb.attrKnowledgeBaseId,
        description: `KB-${def.key.toLowerCase()}-${envName} id (→ .env KB2_${def.key}_ID)`,
      });
    }
  }

  private dataSource(
    kbKey: string,
    envName: string,
    type: DataSourceType,
    kb: bedrock.CfnKnowledgeBase,
    bucket: s3.Bucket
  ): void {
    // Clean, descriptive, unique-per-KB name. GOTCHA: Bedrock data-source names are
    // unique within a KB, and CloudFormation replaces a data source (forced by an
    // immutable change like chunking) by CREATING the new one BEFORE deleting the old
    // — so replacing while keeping the SAME name fails (409 AlreadyExists). To change
    // an immutable prop in future, bounce through a temporary name in two deploys:
    // (1) deploy with a suffix, (2) deploy back to the clean name (now freed).
    const name = `${kbKey.toLowerCase()}-${envName}-${type.toLowerCase()}`;
    let config: bedrock.CfnDataSource.DataSourceConfigurationProperty;

    if (type === "S3") {
      // One S3 data source per proprietary KB, rooted at <env>/proprietary/.
      // source_type (static|advisory) is a metadata attr, NOT a separate prefix
      // boundary — objects live under <env>/proprietary/<source_type>/… and all
      // sync through this one data source.
      const prefix = `${envName}/${kbKey.toLowerCase()}/`;
      config = {
        type: "S3",
        s3Configuration: { bucketArn: bucket.bucketArn, inclusionPrefixes: [prefix] },
      };
    } else {
      config = { type: "CUSTOM" };
    }

    const ds = new bedrock.CfnDataSource(this, `Ds${kbKey}${type}`, {
      name,
      knowledgeBaseId: kb.attrKnowledgeBaseId,
      dataSourceConfiguration: config,
      vectorIngestionConfiguration: HIERARCHICAL_CHUNKING,
      // Replacing the (immutable) chunking config recreates the data source; DELETE
      // so the old data source's vectors are removed on replacement (we also truncate
      // the table before re-ingest for a guaranteed clean slate).
      dataDeletionPolicy: "DELETE",
    });

    new cdk.CfnOutput(this, `Ds${kbKey}${type}Id`, {
      value: ds.attrDataSourceId,
      description: `${name} data-source id (→ .env KB2_${kbKey}_${type}_DS_ID)`,
    });
  }
}
