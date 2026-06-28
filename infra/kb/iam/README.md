# App runtime IAM policies (P1.5)

Least-privilege policies for the **app runtime** instance roles (distinct from the
Bedrock KB *service* role in `lib/shared-stack.ts`, and from the `riko-deploy`
provisioning user). No static keys — these attach to EC2 instance roles; the app's
AWS SDK picks them up via the default credential provider chain.

| Role | Attached to | Policy |
|------|-------------|--------|
| `riko-aws-dev` | `riko-ux-prototype` EC2 (dev) — already live (plan §0.2) | `riko-aws-dev.policy.json` |
| `riko-aws-prod` | the prod EC2 (deferred until confirmed) | `riko-aws-prod.policy.json` |

## The promote boundary (v2 move model)

The **dev box runs the promote route** (it holds the prod KB IDs and enqueues the
durable ingest job). Promotion is a **move**: the Step Functions worker ingests the
doc into the prod KB, then deletes the dev original (S3 + vectors). So `riko-aws-dev`
can *read* prod (the "dev+prod" compare baseline) and perform the promote + rollback
writes on the **prod proprietary** KB — ingest via the queue/worker, plus
`DeleteKnowledgeBaseDocuments` and `s3:DeleteObject` on `prod/proprietary/*` for the
move cleanup and prod rollback. Tenant (customer) prod data is not a promote target.

`riko-aws-prod` is the prod deployment's own runtime role; recreate + attach it when
the prod box is confirmed (see below). Under v2 the prod box is **read-only chat**
(promote/ingest run on the dev box + the worker), so its policy is effectively
retrieve-only — the `StartIngestionJob` / S3-write statements carried over from v1
are trimmable at that point.

## KB topology + scoping (v2)

Policies are ARN-scoped to the live **v2** KBs (4 total; the legacy 6-KB stacks were
torn down — KbEnvStack removed):

- dev KBs `9GWJQ7IHD6` (proprietary) / `FOEGJZI7GP` (customer); prod KBs `XKLO53FCH2`
  (proprietary) / `VBQDYR97EU` (customer) — each with its `…/data-source/*` sub-resource.
- `riko-aws-dev`: retrieve on the v2 KBs (dev + prod read = compare baseline); the v2
  ingest queue (DynamoDB `riko-kb-jobs` + Step Functions `riko-kb-ingest`); delete on the
  proprietary KBs (dev de-index + move/rollback); S3 `dev/*` read-write, `prod/*`
  read-write, `prod/proprietary/*` delete.
- `riko-aws-prod`: retrieve on the prod KBs; S3 `prod/*` (read-only chat under v2).
- Both: `cloudwatch:PutMetricData` (namespace `Riko/KB`, P3) and `logs:CreateLogStream` +
  `logs:PutLogEvents` on `/riko/kb/promote-audit:*` (P4.4 audit).
- `bedrock:ListKnowledgeBases` is account-level (`Resource:"*"`) — it can't be ARN-scoped.

Validated clean with `aws accessanalyzer validate-policy` (no ERROR findings). The
`riko-aws-dev` policy is **applied live** (role `riko-aws-dev`, inline `kb-content-ops`);
`riko-aws-prod` is a **dormant file** — that role does not exist yet (the prod box
currently uses `riko-cognito-viewer`, and master has no KB code).

## Apply (from the provisioning machine, via `riko-deploy`)

```bash
# Dev role (live on EC2 i-0828f084aa0472301) — replaces the interim read-only kb-retrieve policy.
aws iam put-role-policy --role-name riko-aws-dev \
  --policy-name kb-content-ops \
  --policy-document file://riko-aws-dev.policy.json --region ap-south-1
```

### Recreate + attach `riko-aws-prod` (P4.2 — deferred on the prod box mapping)

`riko-aws-prod` was created then removed in P0 pending the prod-instance mapping (plan §0.2). When
the prod EC2 is confirmed, recreate the role + instance profile and attach:

```bash
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam create-role --role-name riko-aws-prod --assume-role-policy-document "$TRUST"
aws iam put-role-policy --role-name riko-aws-prod \
  --policy-name kb-content-ops \
  --policy-document file://riko-aws-prod.policy.json --region ap-south-1
aws iam create-instance-profile --instance-profile-name riko-aws-prod
aws iam add-role-to-instance-profile --instance-profile-name riko-aws-prod --role-name riko-aws-prod
aws ec2 associate-iam-instance-profile \
  --instance-id <PROD_EC2_INSTANCE_ID> \
  --iam-instance-profile Name=riko-aws-prod --region ap-south-1
```

> The JSON files are ready to apply as-is (no comment keys — IAM rejects unknown
> top-level/statement keys). The rationale lives in this README and the role inline `Sid`s.
