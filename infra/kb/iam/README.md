# App runtime IAM policies (P1.5)

Least-privilege policies for the **app runtime** instance roles (distinct from the
Bedrock KB *service* role in `lib/shared-stack.ts`, and from the `riko-deploy`
provisioning user). No static keys — these attach to EC2 instance roles; the app's
AWS SDK picks them up via the default credential provider chain.

| Role | Attached to | Policy |
|------|-------------|--------|
| `riko-aws-dev` | `riko-ux-prototype` EC2 (dev) — already live (plan §0.2) | `riko-aws-dev.policy.json` |
| `riko-aws-prod` | the prod EC2 (deferred until confirmed) | `riko-aws-prod.policy.json` |

## The promote boundary

The **dev box runs the promote route** (it holds the prod KB IDs). So `riko-aws-dev`
can *read* prod (impact-test baseline) and perform exactly the **narrow promote
writes** — copy tested objects into the `prod/` S3 prefix + `StartIngestionJob` to
sync prod. It has **no** `s3:DeleteObject` on `prod/`, no prod document delete, and
no prod data-source reconfig. That is the entire "can read prod, can't write prod
outside promote" invariant (plan §0.2), expressed in IAM.

`riko-aws-prod` is the prod deployment's own runtime role (retrieve + the same narrow
promote-target writes); recreate + attach it when the prod box is confirmed (§6.1).

## P4 hardening — applied to these files (✅)

Both policies are now **ARN-scoped to the live KBs** (no more `knowledge-base/*`):

- dev KBs `Y813RIVLW8` / `3NVBYI5NMY` / `GKTIE9QPYY`; prod KBs `7RIVVXXNTW` / `EVWHDI6JI4` / `EALJ1YJTHQ`
  (each with its `…/data-source/*` sub-resource).
- `riko-aws-dev`: read on **all six** KBs (prod read = impact-test baseline), full write on the
  **two dev** writable KBs, `StartIngestionJob` only on the **two prod** writable KBs (promote sync),
  S3 `dev/*` read-write + `prod/*` read-write-no-delete.
- `riko-aws-prod`: read + `StartIngestionJob` on the **prod** KBs only; S3 `prod/*`; no dev access.
- Both gained `cloudwatch:PutMetricData` (namespace `Riko/KB`, P3) and `logs:CreateLogStream` +
  `logs:PutLogEvents` on `/riko/kb/promote-audit:*` (P4.4 audit).
- `bedrock:ListKnowledgeBases` is account-level (`Resource:"*"`) — it can't be ARN-scoped.

Validated clean with `aws accessanalyzer validate-policy` (no ERROR / SECURITY_WARNING findings).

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
