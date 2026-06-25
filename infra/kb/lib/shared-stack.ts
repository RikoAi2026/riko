import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as cr from "aws-cdk-lib/custom-resources";
import { ISecret } from "aws-cdk-lib/aws-secretsmanager";
import * as path from "path";

const DATABASE_NAME = "riko_kb";
const EMBEDDING_DIM = 1024; // Titan Text Embeddings v2

// Embedding model ARN (foundation-model ARNs carry an empty account segment).
export function titanV2Arn(region: string): string {
  return `arn:aws:bedrock:${region}::foundation-model/amazon.titan-embed-text-v2:0`;
}

/**
 * Shared, deploy-once stack: the single Aurora Serverless v2 + pgvector cluster,
 * the pre-created schemas/tables for both envs, the S3 data-source bucket, and the
 * Bedrock KB service role. The per-env KB stacks reference these (plan §4.1).
 */
export class KbSharedStack extends cdk.Stack {
  public readonly cluster: rds.DatabaseCluster;
  public readonly secret: ISecret;
  public readonly bucket: s3.Bucket;
  public readonly serviceRole: iam.Role;
  public readonly pgVectorSetup: cdk.CustomResource;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    // Minimal isolated VPC (no NAT → no egress cost). Bedrock and the setup Lambda
    // reach the cluster via the RDS Data API (a regional AWS endpoint), so nothing
    // needs internet access.
    const vpc = new ec2.Vpc(this, "KbVpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "isolated", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    // Aurora Serverless v2 PostgreSQL, pgvector-capable, Data API on. One shared
    // cluster; dev/prod are isolated at the Bedrock KB layer, not here.
    this.cluster = new rds.DatabaseCluster(this, "KbCluster", {
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        // If cdk deploy reports this version is unavailable in ap-south-1, run
        // `aws rds describe-db-engine-versions --engine aurora-postgresql --region ap-south-1`
        // and update this to a supported pgvector-capable version (>= 15.5).
        version: rds.AuroraPostgresEngineVersion.VER_16_6,
      }),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      // Pinned to a 0.5-ACU floor (no scale-to-0). Scale-to-0 auto-paused the
      // cluster during the quiet windows of a BULK ingestion (Bedrock embeds in
      // phases), and the managed ingestion has no per-document retry for the
      // Aurora cold-start — so a large web-crawl sync failed hundreds of docs
      // ("Aurora … is resuming after being auto-paused"). A 0.5-ACU minimum keeps
      // the vector store always-on so bulk ingestion completes reliably
      // (~$40-50/mo). Do NOT set serverlessV2AutoPauseDuration here — auto-pause
      // only applies when min capacity is 0.
      serverlessV2MinCapacity: 0.5,
      serverlessV2MaxCapacity: 2,
      writer: rds.ClusterInstance.serverlessV2("writer"),
      enableDataApi: true,
      defaultDatabaseName: DATABASE_NAME,
      credentials: rds.Credentials.fromGeneratedSecret("kbadmin"),
      removalPolicy: cdk.RemovalPolicy.RETAIN, // protect KB data from accidental teardown
    });
    this.secret = this.cluster.secret!;

    // S3 data-source bucket: env-prefixed (dev/ prod/), scope-subprefixed.
    this.bucket = new s3.Bucket(this, "KbBucket", {
      bucketName: `riko-kb-${this.account}`,
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Bedrock KB service role — assumed by the Bedrock service to embed + read.
    // Confused-deputy guarded to this account's KBs.
    this.serviceRole = new iam.Role(this, "KbServiceRole", {
      roleName: "riko-kb-service-role",
      assumedBy: new iam.ServicePrincipal("bedrock.amazonaws.com", {
        conditions: {
          StringEquals: { "aws:SourceAccount": this.account },
          ArnLike: {
            "aws:SourceArn": `arn:aws:bedrock:${this.region}:${this.account}:knowledge-base/*`,
          },
        },
      }),
    });
    this.serviceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["bedrock:InvokeModel"],
        resources: [titanV2Arn(this.region)],
      })
    );
    this.serviceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["rds:DescribeDBClusters"],
        resources: [this.cluster.clusterArn],
      })
    );
    // Grants rds-data:* (ExecuteStatement etc.) + read of the cluster secret.
    this.cluster.grantDataApiAccess(this.serviceRole);
    this.bucket.grantRead(this.serviceRole);

    // Custom resource: create the pgvector extension, the per-env schemas, and the
    // six KB tables (+ HNSW/GIN indexes) before any KB is created.
    const setupFn = new lambda.Function(this, "PgVectorSetupFn", {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "..", "lambda", "pgvector-setup")),
      timeout: cdk.Duration.minutes(5),
      environment: {
        CLUSTER_ARN: this.cluster.clusterArn,
        SECRET_ARN: this.secret.secretArn,
        DATABASE_NAME,
        EMBEDDING_DIM: String(EMBEDDING_DIM),
      },
    });
    this.cluster.grantDataApiAccess(setupFn);

    const provider = new cr.Provider(this, "PgVectorProvider", {
      onEventHandler: setupFn,
    });
    this.pgVectorSetup = new cdk.CustomResource(this, "PgVectorSetup", {
      serviceToken: provider.serviceToken,
      properties: { version: "2" }, // bump to force a re-run after schema edits
    });
    this.pgVectorSetup.node.addDependency(this.cluster);

    new cdk.CfnOutput(this, "ClusterArn", { value: this.cluster.clusterArn });
    new cdk.CfnOutput(this, "SecretArn", { value: this.secret.secretArn });
    new cdk.CfnOutput(this, "BucketName", { value: this.bucket.bucketName });
    new cdk.CfnOutput(this, "ServiceRoleArn", { value: this.serviceRole.roleArn });
  }
}
