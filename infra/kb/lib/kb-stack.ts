import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as iam from "aws-cdk-lib/aws-iam";
import * as bedrock from "aws-cdk-lib/aws-bedrock";
import { ISecret } from "aws-cdk-lib/aws-secretsmanager";
import { titanV2Arn } from "./shared-stack";

const DATABASE_NAME = "riko_kb";

// NOTE: the native WEB (Web Crawler) data source is NOT supported on an Aurora/RDS
// vector store — Bedrock only allows it with OpenSearch Serverless. We keep Aurora
// (cost), so web content is ingested via fetch/extract → S3 instead (follow-up).
type DataSourceType = "S3" | "CUSTOM";

interface ScopeDef {
  key: "STATIC" | "ADVISORY" | "CUSTOMER";
  table: string; // table name within the env schema
  sources: DataSourceType[];
}

// STATIC/ADVISORY are operator-managed (S3 upload + reserved custom). CUSTOMER is
// pooled per-tenant via direct ingestion and view-only in admin, so CUSTOM only.
const SCOPES: ScopeDef[] = [
  { key: "STATIC", table: "kb_static", sources: ["S3", "CUSTOM"] },
  { key: "ADVISORY", table: "kb_advisory", sources: ["S3", "CUSTOM"] },
  { key: "CUSTOMER", table: "kb_customer", sources: ["CUSTOM"] },
];

// Semantic chunking config — all three sub-fields are required by CloudFormation.
const SEMANTIC_CHUNKING: bedrock.CfnDataSource.VectorIngestionConfigurationProperty = {
  chunkingConfiguration: {
    chunkingStrategy: "SEMANTIC",
    semanticChunkingConfiguration: {
      maxTokens: 300,
      bufferSize: 1,
      breakpointPercentileThreshold: 95,
    },
  },
};

export interface KbEnvStackProps extends cdk.StackProps {
  envName: "dev" | "prod";
  cluster: rds.DatabaseCluster;
  secret: ISecret;
  bucket: s3.Bucket;
  serviceRole: iam.Role;
  pgVectorSetup: cdk.CustomResource;
}

/**
 * Per-env stack: the three Bedrock Knowledge Bases for {envName} and their data
 * sources, all backed by the shared Aurora cluster (one table per KB).
 */
export class KbEnvStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: KbEnvStackProps) {
    super(scope, id, props);
    const { envName, cluster, secret, bucket, serviceRole, pgVectorSetup } = props;
    const schema = `kb_${envName}`;

    for (const scope of SCOPES) {
      const kb = new bedrock.CfnKnowledgeBase(this, `Kb${scope.key}`, {
        name: `KB-${scope.key}-${envName}`,
        roleArn: serviceRole.roleArn,
        knowledgeBaseConfiguration: {
          type: "VECTOR",
          vectorKnowledgeBaseConfiguration: {
            embeddingModelArn: titanV2Arn(this.region),
            embeddingModelConfiguration: {
              bedrockEmbeddingModelConfiguration: {
                dimensions: 1024,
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
            tableName: `${schema}.${scope.table}`,
            fieldMapping: {
              primaryKeyField: "id",
              vectorField: "embedding",
              textField: "chunks",
              metadataField: "metadata",
            },
          },
        },
      });
      // Table must exist before the KB is created.
      kb.node.addDependency(pgVectorSetup);

      for (const type of scope.sources) {
        this.dataSource(scope.key, envName, type, kb, bucket);
      }

      new cdk.CfnOutput(this, `Kb${scope.key}Id`, {
        value: kb.attrKnowledgeBaseId,
        description: `KB-${scope.key}-${envName} id (→ .env KB_${scope.key}_ID)`,
      });
    }

    new cdk.CfnOutput(this, "BucketName", { value: bucket.bucketName });
  }

  private dataSource(
    scopeKey: string,
    envName: string,
    type: DataSourceType,
    kb: bedrock.CfnKnowledgeBase,
    bucket: s3.Bucket
  ): void {
    const name = `${scopeKey}-${envName}-${type.toLowerCase()}`;
    let config: bedrock.CfnDataSource.DataSourceConfigurationProperty;

    if (type === "S3") {
      // Scope-scoped prefix, e.g. dev/static/ — keeps each KB to its own objects.
      const prefix = `${envName}/${scopeKey.toLowerCase()}/`;
      config = {
        type: "S3",
        s3Configuration: {
          bucketArn: bucket.bucketArn,
          inclusionPrefixes: [prefix],
        },
      };
    } else {
      // CUSTOM: direct ingestion, no connector sub-config.
      config = { type: "CUSTOM" };
    }

    const ds = new bedrock.CfnDataSource(this, `Ds${scopeKey}${type}`, {
      name,
      knowledgeBaseId: kb.attrKnowledgeBaseId,
      dataSourceConfiguration: config,
      vectorIngestionConfiguration: SEMANTIC_CHUNKING,
    });

    new cdk.CfnOutput(this, `Ds${scopeKey}${type}Id`, {
      value: ds.attrDataSourceId,
      description: `${name} data-source id`,
    });
  }
}
