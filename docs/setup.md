# Setup

## Requirements

- An AWS account with CLI access through `aws sso login`, MFA for root and your user, and a public Route 53 zone for your domain
- GitHub CLI (`gh auth login`), Terraform ≥ 1.10, Python 3.13, Node.js 22 for the linters
- Bedrock: the default model (Qwen3 235B in `eu-central-1`) works on demand without an application form

## First deployment

```bash
# 1. Bucket for the Terraform state
terraform -chdir=infra/bootstrap init
terraform -chdir=infra/bootstrap apply
terraform -chdir=infra/bootstrap output -raw backend_hcl > infra/prod/backend.hcl

# 2. Variables
cp infra/prod/terraform.tfvars.example infra/prod/terraform.tfvars   # fill in zone_name and owner_email

# 3. Deploy; the first run takes 15 to 25 minutes (certificates, CloudFront, Cognito domain)
terraform -chdir=infra/prod init -backend-config=backend.hcl
make plan
make apply

# 4. Once: check the backup setting and connect GitHub Actions
make backup-check
make ci-setup
```

Both files in step 1 and 2 are ignored by git. If the AWS account already has a GitHub OIDC provider, set
`create_github_oidc_provider = false`.

Cognito then sends a one-time password. Open `https://housebook.<domain>`, sign in and choose your own password. On the
iPhone: Safari → Share → “Add to Home Screen”. A short wizard asks for income, fixed costs, categories and pots.

AWS also sends a mail to confirm the address for backup alerts. Without the confirmation, no alert arrives.

## Connect the bank

1. Create an application at [Enable Banking](https://enablebanking.com) in restricted mode, which covers your own accounts only.
   The redirect address is the address of the app.
2. In the app: Settings → Bank sync and consent. Upload the application ID and the PEM file, choose the bank and give consent there.

The first sync starts right away. The consent lasts 180 days; the app reminds you 14 days before it ends.

## Connect Claude (read only)

```bash
terraform -chdir=infra/prod output -raw mcp_url
terraform -chdir=infra/prod output -raw mcp_client_id
terraform -chdir=infra/prod output -raw mcp_client_secret
```

In Claude, add a custom connector with this URL and enter client ID and secret under the OAuth settings.

Cognito offers neither dynamic client registration nor the metadata that MCP clients expect (RFC 8414 with PKCE). The MCP
server therefore publishes the metadata itself and points to the Cognito endpoints. It also has a resource server of its
own, because Claude sends the MCP URL as `resource` and Cognito issues scopes only for an identifier that matches exactly.
