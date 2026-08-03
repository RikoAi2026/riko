# Add `get_subscription_status` to the dev RPC catalog — append-only procedure

**Status: PREPARED, NOT RUN.** Every command below is for you to execute.

Target: `riko-dev-rpc-api` (region `ap-south-1`).

## What is being added

| Function | Catalog? | Why |
|---|---|---|
| `get_subscription_status(_user_id uuid)` | **YES** | Read-only. The app needs it to know whether a user is expired. |
| `activate_yearly_subscription(_user_id uuid)` | **NO — deliberately** | Grants a paid year. `SECURITY DEFINER` over an arbitrary `_user_id`, and the web proxy forwards every `rpc/*` POST without an allowlist (`src/app/api/riko/[...path]/route.ts:79-80`). Cataloguing it lets any signed-in user grant themselves or anyone else a free year from devtools. The payment Lambda calls it over its own DB connection instead — see `yearly-activation-lambda-patch.md`. |

## The core hazard

`update-function-code` replaces the **whole** deployment package. Any function
missing from the zip you upload is gone. So the catalog must be edited **in the
code you just downloaded** — never rebuilt from memory, a git checkout, or an
older local copy.

## 1. Download the currently-deployed code

```bash
export AWS_SHARED_CREDENTIALS_FILE=/c/Users/marke/Downloads/aws/.aws/credentials
export AWS_CONFIG_FILE=/c/Users/marke/Downloads/aws/.aws/config
cd ~/Desktop/AWS

# Keep this zip — it is your rollback artifact.
aws lambda get-function --region ap-south-1 --function-name riko-dev-rpc-api \
  --query 'Code.Location' --output text | xargs curl -o rpc-api-BEFORE.zip

mkdir -p rpc-api && unzip -o rpc-api-BEFORE.zip -d rpc-api/
```

Also record the current version so you can point back at it:

```bash
aws lambda get-function-configuration --region ap-south-1 \
  --function-name riko-dev-rpc-api --query '[Version,CodeSha256,LastModified]'
```

## 2. Snapshot the existing catalog

Find the allowlist (a Set/array/dict of function names):

```bash
cd rpc-api
grep -rn "get_user_credit_balance" . | head
```

That name is definitely catalogued (`src/lib/credits.ts:295` calls it), so it
locates the structure. Then dump every entry, sorted, to a file:

```bash
grep -oE "'[a-z_]{4,}'|\"[a-z_]{4,}\"" <catalog-file> \
  | tr -d "'\"" | sort -u > ../catalog-BEFORE.txt
wc -l ../catalog-BEFORE.txt
```

## 3. Add the one entry

Edit the catalog in `rpc-api/` and add `get_subscription_status` alongside the
existing entries, matching their exact syntax. **Add a line; do not reformat,
reorder, or rewrite the surrounding block** — a stray edit is how neighbours get
dropped.

## 4. Prove nothing was lost

This is the step that guarantees your requirement. Re-dump and diff:

```bash
grep -oE "'[a-z_]{4,}'|\"[a-z_]{4,}\"" <catalog-file> \
  | tr -d "'\"" | sort -u > ../catalog-AFTER.txt

# Anything REMOVED (must print nothing at all):
comm -23 ../catalog-BEFORE.txt ../catalog-AFTER.txt

# Anything ADDED (must print exactly one line):
comm -13 ../catalog-BEFORE.txt ../catalog-AFTER.txt
```

Expected: first command silent, second prints `get_subscription_status`.
**If the first command prints anything, stop and do not deploy.**

## 5. Repackage and deploy

Zip from *inside* the extracted directory so the handler stays at the archive
root — zipping the parent folder nests everything one level down and the
function fails to start with a handler-not-found error.

```bash
cd rpc-api && zip -qr ../rpc-api-AFTER.zip . && cd ..
unzip -l rpc-api-AFTER.zip | head          # sanity: handler at root, not nested

aws lambda update-function-code --region ap-south-1 \
  --function-name riko-dev-rpc-api --zip-file fileb://rpc-api-AFTER.zip
```

## 6. Verify live

```bash
# Should now resolve instead of 403 / unknown-function
curl -s -X POST "$RIKO_API_BASE/rpc/get_subscription_status" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer <id token>" \
  -d '{"_user_id":"3113cd7a-5091-7011-7d3c-3f80e0bbc20b"}'

# Regression check — a pre-existing RPC must still work
curl -s -X POST "$RIKO_API_BASE/rpc/get_user_credit_balance" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer <id token>" \
  -d '{"_user_id":"3113cd7a-5091-7011-7d3c-3f80e0bbc20b"}'
```

Then open the app and load the dashboard, credits, and a report screen — those
ride a wide spread of catalogued RPCs, so a dropped entry shows up immediately.

## 7. Rollback

```bash
aws lambda update-function-code --region ap-south-1 \
  --function-name riko-dev-rpc-api --zip-file fileb://rpc-api-BEFORE.zip
```

Keep `rpc-api-BEFORE.zip` until you have confirmed step 6.

## Note on drift

The committed backend template is behind the deployed API, and the yearly
handling is a hotfix that exists only on the deployed Lambdas. So the downloaded
zip — not any repo — is the authoritative starting point, and a future
source-based deploy will silently revert both this catalog entry and the yearly
patch.
