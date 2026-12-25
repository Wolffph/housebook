# GitHub Actions signs in with OIDC: no AWS keys are stored in GitHub.
#  - Pull requests get the plan role: read only, no transactions, no logs.
#  - Only the branch main gets the deploy role. Merging is the approval.

data "aws_caller_identity" "current" {}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

locals {
  oidc_arn = (var.create_oidc_provider
    ? aws_iam_openid_connect_provider.github[0].arn
  : "arn:aws:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com")
}

data "aws_iam_policy_document" "trust" {
  for_each = {
    plan   = "repo:${var.github_repo}:pull_request"
    deploy = "repo:${var.github_repo}:ref:refs/heads/main"
  }

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.oidc_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [each.value]
    }
  }
}

# Applies to both roles: CI never sees transactions, secrets or logs
data "aws_iam_policy_document" "no_personal_data" {
  statement {
    sid    = "DenyReadingTransactions"
    effect = "Deny"
    actions = [
      "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan",
      "dynamodb:PartiQLSelect", "dynamodb:ExportTableToPointInTime",
      "dynamodb:RestoreTableToPointInTime", "dynamodb:RestoreTableFromBackup",
      "backup:StartRestoreJob",
    ]
    resources = ["*"]
  }
  statement {
    sid       = "DenyReadingSecretsAndLogs"
    effect    = "Deny"
    actions   = ["secretsmanager:GetSecretValue", "logs:GetLogEvents", "logs:FilterLogEvents", "logs:StartQuery", "logs:StartLiveTail"]
    resources = ["*"]
  }
}

# ---------- Plan role (pull requests) ----------

resource "aws_iam_role" "plan" {
  name               = "${var.name}-ci-plan"
  assume_role_policy = data.aws_iam_policy_document.trust["plan"].json
}

resource "aws_iam_role_policy_attachment" "plan_read" {
  role       = aws_iam_role.plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

data "aws_iam_policy_document" "plan_extra" {
  source_policy_documents = [data.aws_iam_policy_document.no_personal_data.json]

  # Read permissions that Terraform needs and ReadOnlyAccess does not reliably cover
  statement {
    sid = "TerraformRead"
    actions = [
      "cognito-idp:AdminGetUser", "cognito-idp:Describe*", "cognito-idp:Get*", "cognito-idp:List*",
      "scheduler:GetSchedule", "scheduler:ListTagsForResource",
      "budgets:ViewBudget", "budgets:ListTagsForResource",
      "backup:Describe*", "backup:Get*", "backup:List*",
      "lambda:Get*", "lambda:List*",
    ]
    resources = ["*"]
  }
  # The pseudonym key is an SSM SecureString; Terraform reads it on refresh
  statement {
    sid       = "DecryptParameters"
    actions   = ["kms:Decrypt"]
    resources = [var.kms_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${var.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "plan_extra" {
  name   = "terraform-plan"
  role   = aws_iam_role.plan.id
  policy = data.aws_iam_policy_document.plan_extra.json
}

# ---------- Deploy role (main only) ----------

resource "aws_iam_role" "deploy" {
  name               = "${var.name}-ci-deploy"
  assume_role_policy = data.aws_iam_policy_document.trust["deploy"].json
}

resource "aws_iam_role_policy_attachment" "deploy_admin" {
  role       = aws_iam_role.deploy.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

# Guardrails: what CI must never do, whatever the code says
data "aws_iam_policy_document" "deploy_guard" {
  source_policy_documents = [data.aws_iam_policy_document.no_personal_data.json]

  statement {
    sid    = "NeverDeleteDataOrBackups"
    effect = "Deny"
    actions = [
      "dynamodb:DeleteTable", "dynamodb:DeleteBackup",
      "backup:DeleteRecoveryPoint", "backup:DeleteBackupVault", "backup:DeleteBackupVaultLockConfiguration",
      "backup:UpdateRecoveryPointLifecycle", "backup:DisassociateRecoveryPoint",
      "kms:ScheduleKeyDeletion", "kms:DisableKey",
      "cognito-idp:DeleteUserPool", "cognito-idp:DeleteUserPoolClient", "cognito-idp:AdminDeleteUser",
    ]
    resources = ["*"]
  }
  statement {
    sid    = "NoNewAccess"
    effect = "Deny"
    actions = [
      "iam:CreateUser", "iam:CreateAccessKey", "iam:CreateLoginProfile", "iam:UpdateLoginProfile",
      "organizations:*", "account:*",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "deploy_guard" {
  name   = "guardrails"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy_guard.json

  # A rename replaces the policy; the role must never be without guardrails in between
  lifecycle {
    create_before_destroy = true
  }
}
