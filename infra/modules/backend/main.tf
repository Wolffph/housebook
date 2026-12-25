# A complete data backend for exactly one person: table, key, app API, AI insights, bank sync, bank linking and
# backups. The main stack (infra/prod) uses it for the main account, infra/person for every other person. So
# everybody gets the same features while the data stays separate.

terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.copy]
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
}

module "data" {
  source = "../data"
  providers = {
    aws      = aws
    aws.copy = aws.copy
  }
  name         = var.name
  restrict_key = var.isolated
  # Exactly the roles of this backend (names as in the lambda, bank_sync and backup modules), no wildcards
  key_user_roles   = [for r in ["app-api-role", "insights-role", "bank-link-role", "bank-sync-role", "backup"] : "${var.name}-${r}"]
  deploy_role_arns = var.deploy_role_arns
  multi_region     = var.isolated
  pseudonym        = !var.isolated
}

# ---------- Permissions ----------

data "aws_iam_policy_document" "app_api" {
  statement {
    actions = [
      "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem",
      "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:ConditionCheckItem",
    ]
    resources = [module.data.table_arn]
  }
  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [module.data.kms_key_arn]
  }
}

# AI insights: read-only access to the data
data "aws_iam_policy_document" "read_only" {
  statement {
    actions   = ["dynamodb:GetItem", "dynamodb:Query"]
    resources = [module.data.table_arn]
  }
  statement {
    actions   = ["kms:Decrypt"]
    resources = [module.data.kms_key_arn]
  }
}

data "aws_iam_policy_document" "insights" {
  source_policy_documents = [data.aws_iam_policy_document.read_only.json]
  statement {
    actions = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]
    resources = [
      "arn:aws:bedrock:${var.region}:${local.account}:inference-profile/eu.anthropic.*",
      "arn:aws:bedrock:eu-*::foundation-model/anthropic.*",
      "arn:aws:bedrock:${var.region}::foundation-model/qwen.*",
    ]
  }
}

# Bank linking: the only function that may write the bank secret; it cannot see transactions
data "aws_iam_policy_document" "bank_link" {
  statement {
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue"]
    resources = [module.bank_sync.secret_arn]
  }
  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [module.data.kms_key_arn]
  }
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [module.bank_sync.function_arn]
  }
}

# ---------- Lambdas ----------

module "fn_app_api" {
  source      = "../lambda"
  name        = "${var.name}-app-api"
  source_dir  = "${var.build_dir}/app_api"
  policy_json = data.aws_iam_policy_document.app_api.json
  environment = merge({
    TABLE_NAME = module.data.table_name
    OWNER_SUB  = var.owner_sub
    APP_URL    = var.app_url # sender of the push notifications (VAPID)
  }, var.allow_reset ? { ALLOW_RESET = "1" } : {})
}

module "fn_insights" {
  source      = "../lambda"
  name        = "${var.name}-insights"
  source_dir  = "${var.build_dir}/insights"
  timeout     = 29
  memory_size = 512
  policy_json = data.aws_iam_policy_document.insights.json
  environment = {
    TABLE_NAME = module.data.table_name
    MODEL_ID   = var.model_id
    OWNER_SUB  = var.owner_sub
  }
}

module "bank_sync" {
  source      = "../bank_sync"
  name        = var.name
  source_dir  = "${var.build_dir}/bank_sync"
  table_name  = module.data.table_name
  table_arn   = module.data.table_arn
  kms_key_arn = module.data.kms_key_arn
  owner_sub   = var.owner_sub
  enabled     = var.bank_sync_enabled
  model_id    = var.model_id
  model_arn   = "arn:aws:bedrock:${var.region}::foundation-model/${var.model_id}"
  app_url     = var.app_url
}

module "fn_bank_link" {
  source      = "../lambda"
  name        = "${var.name}-bank-link"
  source_dir  = "${var.build_dir}/bank_link"
  timeout     = 29
  policy_json = data.aws_iam_policy_document.bank_link.json
  environment = {
    SECRET_ARN   = module.bank_sync.secret_arn
    OWNER_SUB    = var.owner_sub
    APP_URL      = var.app_url
    BANK_SYNC_FN = module.bank_sync.function_name
  }
}

# ---------- API ----------

module "app_api" {
  source          = "../http_api"
  name            = "${var.name}-api"
  domain_name     = var.api_domain
  zone_id         = var.zone_id
  certificate_arn = var.certificate_arn
  issuer          = var.issuer
  audiences       = var.audiences
  cors_origins    = [var.app_url]

  lambdas = {
    app      = { function_name = module.fn_app_api.function_name, invoke_arn = module.fn_app_api.invoke_arn }
    insights = { function_name = module.fn_insights.function_name, invoke_arn = module.fn_insights.invoke_arn }
    bank     = { function_name = module.fn_bank_link.function_name, invoke_arn = module.fn_bank_link.invoke_arn }
  }

  # Only tokens with the scopes of this backend get through (see backend/functions/login_scopes)
  routes = merge(var.allow_reset ? { "POST /reset" = { lambda = "app", scopes = [var.scope_write] } } : {}, {
    "GET /state"                 = { lambda = "app", scopes = [var.scope_read] }
    "GET /export"                = { lambda = "app", scopes = [var.scope_read] }
    "PUT /profile"               = { lambda = "app", scopes = [var.scope_write] }
    "PUT /tx/{id}"               = { lambda = "app", scopes = [var.scope_write] }
    "DELETE /tx/{id}"            = { lambda = "app", scopes = [var.scope_write] }
    "POST /pending/{id}/confirm" = { lambda = "app", scopes = [var.scope_write] }
    "POST /pending/{id}/undo"    = { lambda = "app", scopes = [var.scope_write] }
    "DELETE /pending/{id}"       = { lambda = "app", scopes = [var.scope_write] }
    "POST /insights"             = { lambda = "insights", scopes = [var.scope_read] }
    "GET /bank"                  = { lambda = "bank", scopes = [var.scope_write] }
    "GET /bank/banks"            = { lambda = "bank", scopes = [var.scope_write] }
    "POST /bank/key"             = { lambda = "bank", scopes = [var.scope_write] }
    "POST /bank/start"           = { lambda = "bank", scopes = [var.scope_write] }
    "POST /bank/finish"          = { lambda = "bank", scopes = [var.scope_write] }
    "GET /push"                  = { lambda = "app", scopes = [var.scope_write] }
    "POST /push"                 = { lambda = "app", scopes = [var.scope_write] }
    "POST /push/off"             = { lambda = "app", scopes = [var.scope_write] }
    "POST /push/test"            = { lambda = "app", scopes = [var.scope_write] }
  })
}

# ---------- Backups ----------

module "backup" {
  source = "../backup"
  providers = {
    aws      = aws
    aws.copy = aws.copy
  }
  name                   = var.name
  table_arn              = module.data.table_arn
  kms_key_arn            = module.data.kms_key_arn
  alerts                 = var.alerts
  alert_email            = var.alert_email
  vault_kms_key_arn      = var.isolated ? module.data.kms_key_arn : null
  copy_vault_kms_key_arn = var.isolated ? module.data.copy_kms_key_arn : null
}
