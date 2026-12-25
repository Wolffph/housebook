data "aws_route53_zone" "main" {
  name         = var.zone_name
  private_zone = false
}

data "aws_caller_identity" "current" {}

locals {
  app_domain  = "${var.app_subdomain}.${var.zone_name}"
  auth_domain = "auth.${local.app_domain}"
  api_domain  = "api.${local.app_domain}"
  mcp_domain  = "mcp.${local.app_domain}"
  build_dir   = "${path.root}/../../build"

  # Identifier of the MCP server in OAuth (RFC 8707 resource) and of its Cognito resource server
  mcp_resource_url = "https://${local.mcp_domain}/mcp"

  # Fixed strings: the login trigger needs the scopes before the user pool knows about it.
  # German names in scopes, groups and paths are kept: renaming them would replace live resources.
  scope_read     = "haushalt/read"
  scope_write    = "haushalt/write"
  scope_mcp_read = "${local.mcp_resource_url}/read"

  # Additional people, each with their own backend at api-<name>.<app_domain>. The names are not secret, the
  # addresses are. The test person has a backend but no login of its own: it belongs to the main account.
  person_emails = merge(var.personen, var.people) # var.personen is the deprecated name of var.people
  real_people   = nonsensitive(toset(keys(local.person_emails)))
  people        = setunion(local.real_people, var.test_person == "" ? [] : [var.test_person])
  person_apis   = { for p in local.people : p => "https://api-${p}.${local.app_domain}" }
}

# ---------- Certificates, data, frontend, login ----------

module "certs" {
  source = "../modules/certs"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  zone_id          = data.aws_route53_zone.main.zone_id
  global_domains   = [local.app_domain, local.auth_domain]
  regional_domains = [local.api_domain, local.mcp_domain]
}

module "frontend" {
  source          = "../modules/frontend"
  name            = var.project
  app_domain      = local.app_domain
  auth_domain     = local.auth_domain
  zone_id         = data.aws_route53_zone.main.zone_id
  certificate_arn = module.certs.global_certificate_arn
  frontend_dir    = "${path.root}/../../frontend"
  connect_src     = concat(["https://${local.api_domain}", "https://${local.auth_domain}"], values(local.person_apis))
}

module "auth" {
  source            = "../modules/auth"
  name              = var.project
  app_domain        = local.app_domain
  auth_domain       = local.auth_domain
  zone_id           = data.aws_route53_zone.main.zone_id
  certificate_arn   = module.certs.global_certificate_arn
  owner_email       = var.owner_email
  mcp_callback_urls = var.mcp_callback_urls
  mcp_resource_url  = local.mcp_resource_url

  pre_token_lambda_arn = module.fn_login_scopes.arn
  people               = local.real_people
  person_emails        = local.person_emails

  # The Cognito custom domain needs the A record of the app domain
  depends_on = [module.frontend]
}

# Login trigger: group → scope of the person's own backend (backend/functions/login_scopes).
# The function keeps its German name because renaming it would replace a resource the login depends on.
module "fn_login_scopes" {
  source      = "../modules/lambda"
  name        = "${var.project}-anmeldung"
  source_dir  = "${local.build_dir}/login_scopes"
  timeout     = 5
  policy_json = data.aws_iam_policy_document.nothing.json
  environment = {
    TENANTS     = jsonencode({ for p in local.real_people : p => local.person_apis[p] })
    TEST        = var.test_person != "" && var.test_access ? jsonencode({ name = var.test_person, api = lookup(local.person_apis, var.test_person, "") }) : ""
    BASE_SCOPES = join(" ", [local.scope_read, local.scope_write, local.scope_mcp_read])
    MAIN_GROUP  = "haupt"
    MCP_SCOPE   = local.scope_mcp_read
    APP_SCOPE   = local.scope_read
  }
}

# The trigger needs no AWS permissions besides its logs (granted by the Lambda module); this statement is harmless
# filler. No blanket Deny: Lambda decrypts the environment variables on start with the role, so a Deny on
# kms:Decrypt stops the function ("invocation failed due to configuration").
data "aws_iam_policy_document" "nothing" {
  statement {
    sid       = "Nothing"
    actions   = ["sts:GetCallerIdentity"]
    resources = ["*"]
  }
}

# No source_arn, so that the permission exists before the user pool knows the trigger
resource "aws_lambda_permission" "cognito" {
  statement_id   = "allow-cognito"
  action         = "lambda:InvokeFunction"
  function_name  = module.fn_login_scopes.function_name
  principal      = "cognito-idp.amazonaws.com"
  source_account = data.aws_caller_identity.current.account_id
}

resource "aws_s3_object" "config" {
  bucket        = module.frontend.bucket_id
  key           = "config.json"
  content_type  = "application/json"
  cache_control = "no-cache"
  content = jsonencode({
    appUrl     = "https://${local.app_domain}"
    apiUrl     = "https://${local.api_domain}"
    authDomain = local.auth_domain
    clientId   = module.auth.pwa_client_id
    scopes     = "openid email ${module.auth.scope_read} ${module.auth.scope_write}"
    # Only shown in the info sheets of the app
    insightsModel = var.bedrock_model_id
    commit        = var.commit_sha
  })
}

# ---------- Data backend of the main account ----------

module "backend" {
  source = "../modules/backend"
  providers = {
    aws      = aws
    aws.copy = aws.backup_copy
  }
  name              = var.project
  region            = var.region
  build_dir         = local.build_dir
  owner_sub         = module.auth.owner_sub
  app_url           = "https://${local.app_domain}"
  api_domain        = local.api_domain
  zone_id           = data.aws_route53_zone.main.zone_id
  certificate_arn   = module.certs.regional_certificate_arn
  issuer            = module.auth.issuer
  audiences         = [module.auth.pwa_client_id]
  scope_read        = module.auth.scope_read
  scope_write       = module.auth.scope_write
  model_id          = var.bedrock_model_id
  bank_sync_enabled = var.bank_sync_enabled
  alert_email       = var.owner_email
}

# ---------- Claude connector (main account only) ----------

# The Claude path is read-only: no PutItem, no DeleteItem.
data "aws_iam_policy_document" "read_only" {
  statement {
    actions   = ["dynamodb:GetItem", "dynamodb:Query"]
    resources = [module.backend.table_arn]
  }
  statement {
    actions   = ["kms:Decrypt"]
    resources = [module.backend.kms_key_arn]
  }
}

module "fn_mcp" {
  source      = "../modules/lambda"
  name        = "${var.project}-mcp"
  source_dir  = "${local.build_dir}/mcp_server"
  timeout     = 15
  policy_json = data.aws_iam_policy_document.read_only.json
  environment = {
    TABLE_NAME   = module.backend.table_name
    RESOURCE_URL = local.mcp_resource_url
    AUTH_DOMAIN  = local.auth_domain
    SCOPE_READ   = module.auth.scope_mcp_read
    OWNER_SUB    = module.auth.owner_sub
  }
}

# ---------- APIs ----------

module "mcp_api" {
  source          = "../modules/http_api"
  name            = "${var.project}-mcp"
  domain_name     = local.mcp_domain
  zone_id         = data.aws_route53_zone.main.zone_id
  certificate_arn = module.certs.regional_certificate_arn
  issuer          = module.auth.issuer
  # With resource binding aud is the MCP URL; otherwise API Gateway checks client_id
  audiences      = [module.auth.mcp_client_id, local.mcp_resource_url]
  throttle_rate  = 5
  throttle_burst = 10

  lambdas = {
    mcp = { function_name = module.fn_mcp.function_name, invoke_arn = module.fn_mcp.invoke_arn }
  }

  routes = {
    "POST /mcp"                                        = { lambda = "mcp", scopes = [module.auth.scope_mcp_read] }
    "GET /.well-known/oauth-protected-resource"        = { lambda = "mcp", auth = false }
    "GET /.well-known/oauth-protected-resource/{any+}" = { lambda = "mcp", auth = false }
    # Own metadata, because Cognito serves no RFC 8414 metadata that declares PKCE
    "GET /.well-known/oauth-authorization-server"        = { lambda = "mcp", auth = false }
    "GET /.well-known/oauth-authorization-server/{any+}" = { lambda = "mcp", auth = false }
  }
}

# ---------- GitHub Actions ----------

module "ci" {
  source               = "../modules/ci"
  name                 = var.project
  region               = var.region
  github_repo          = var.github_repo
  create_oidc_provider = var.create_github_oidc_provider
  kms_key_arn          = module.backend.kms_key_arn
}

# ---------- Additional people ----------
# Each person gets their own stack (infra/person) with its own Terraform state. This parameter is the contract in
# between: everything the person stack needs from the main stack. No secrets, no transactions.

resource "aws_ssm_parameter" "person" {
  for_each = local.people
  name     = "/${var.project}/personen/${each.key}"
  type     = "String"
  value = jsonencode({
    person        = each.key
    project       = var.project
    sub           = each.key == var.test_person ? module.auth.owner_sub : lookup(module.auth.person_subs, each.key, "")
    test          = each.key == var.test_person
    issuer        = module.auth.issuer
    client_id     = module.auth.pwa_client_id
    app_url       = "https://${local.app_domain}"
    api_domain    = "api-${each.key}.${local.app_domain}"
    zone_id       = data.aws_route53_zone.main.zone_id
    scope_read    = "haushalt-t-${each.key}/read"
    scope_write   = "haushalt-t-${each.key}/write"
    model_id      = var.bedrock_model_id
    bank_sync     = var.bank_sync_enabled
    backup_region = var.backup_copy_region
  })
}

# The owner's address, for mail when a person's backup fails
resource "aws_ssm_parameter" "person_alarm" {
  for_each = local.people
  name     = "/${var.project}/personen/${each.key}/alarm"
  type     = "String"
  value    = var.owner_email
}

# Changelog for “What’s new” in the app, from the same file as in the repository
resource "aws_s3_object" "changelog" {
  bucket        = module.frontend.bucket_id
  key           = "changelog.md"
  source        = "${path.root}/../../CHANGELOG.md"
  etag          = filemd5("${path.root}/../../CHANGELOG.md")
  content_type  = "text/markdown; charset=utf-8"
  cache_control = "no-cache"
}

# ---------- Cost alert ----------

resource "aws_budgets_budget" "monthly" {
  name         = "${var.project}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.owner_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.owner_email]
  }
}
