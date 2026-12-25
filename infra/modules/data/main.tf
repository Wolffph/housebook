# Table and key of a backend. The main stack uses the default key policy; the backends of additional people have
# their own policy, so that only the roles of that backend can decrypt.

data "aws_caller_identity" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
  root    = "arn:aws:iam::${local.account}:root"
}

# Own key policy: the account administers the key but cannot decrypt with it or grant itself access. Only the
# named roles of this backend may use it; creating the table and the backup vault is left to the deploy role,
# through the respective service. Every change to this policy shows up in the account's CloudTrail.
data "aws_iam_policy_document" "key" {
  count = var.restrict_key ? 1 : 0

  statement {
    sid = "AccountAdministers"
    principals {
      type        = "AWS"
      identifiers = [local.root]
    }
    actions = [
      "kms:CreateAlias", "kms:Describe*", "kms:Enable*", "kms:List*", "kms:Put*", "kms:Update*", "kms:Revoke*",
      "kms:Disable*", "kms:Get*", "kms:Delete*", "kms:TagResource", "kms:UntagResource",
      "kms:ScheduleKeyDeletion", "kms:CancelKeyDeletion", "kms:ReplicateKey", "kms:UpdatePrimaryRegion",
    ]
    resources = ["*"]
  }

  # Creating table, secret and backup vault: the services need a grant and a data key.
  # This does not allow decrypting.
  statement {
    sid = "ServicesCreateGrants"
    principals {
      type        = "AWS"
      identifiers = [local.root]
    }
    actions   = ["kms:CreateGrant"]
    resources = ["*"]
    condition {
      test     = "Bool"
      variable = "kms:GrantIsForAWSResource"
      values   = ["true"]
    }
    condition {
      test     = "StringLike"
      variable = "kms:ViaService"
      values   = ["dynamodb.*.amazonaws.com", "secretsmanager.*.amazonaws.com", "backup.*.amazonaws.com"]
    }
  }

  # AWS Backup and Secrets Manager ask more of the caller when creating with a customer key. Only the deploy role,
  # only through these services; its own policy also denies transactions, secret values and restores
  # (infra/modules/ci).
  dynamic "statement" {
    for_each = length(var.deploy_role_arns) > 0 ? [1] : []
    content {
      sid = "DeployRoleCreates"
      principals {
        type        = "AWS"
        identifiers = [local.root]
      }
      actions   = ["kms:Decrypt", "kms:RetireGrant", "kms:GenerateDataKey*", "kms:DescribeKey", "kms:CreateGrant"]
      resources = ["*"]
      condition {
        test     = "ArnEquals"
        variable = "aws:PrincipalArn"
        values   = var.deploy_role_arns
      }
      condition {
        test     = "StringLike"
        variable = "kms:ViaService"
        values   = ["dynamodb.*.amazonaws.com", "backup.*.amazonaws.com", "secretsmanager.*.amazonaws.com"]
      }
    }
  }
  statement {
    sid = "ServicesUseKeyOnCreate"
    principals {
      type        = "AWS"
      identifiers = [local.root]
    }
    actions   = ["kms:GenerateDataKey*", "kms:Encrypt", "kms:DescribeKey"]
    resources = ["*"]
    condition {
      test     = "StringLike"
      variable = "kms:ViaService"
      values   = ["dynamodb.*.amazonaws.com", "secretsmanager.*.amazonaws.com", "backup.*.amazonaws.com"]
    }
  }

  statement {
    sid = "OnlyThisBackend"
    principals {
      type        = "AWS"
      identifiers = [local.root]
    }
    actions   = ["kms:Decrypt", "kms:Encrypt", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:DescribeKey", "kms:CreateGrant", "kms:RetireGrant"]
    resources = ["*"]
    condition {
      test     = "ArnEquals"
      variable = "aws:PrincipalArn"
      values   = [for r in var.key_user_roles : "arn:aws:iam::${local.account}:role/${r}"]
    }
  }
}

resource "aws_kms_key" "main" {
  description             = "${var.name}: DynamoDB, secrets and parameters"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  multi_region            = var.multi_region
  policy                  = var.restrict_key ? data.aws_iam_policy_document.key[0].json : null
}

resource "aws_kms_alias" "main" {
  name          = "alias/${var.name}"
  target_key_id = aws_kms_key.main.key_id
}

# Replica of the key in the backup region, only for the backends of additional people (their backups are under
# their own key instead of the AWS managed backup key)
resource "aws_kms_replica_key" "copy" {
  count                   = var.multi_region ? 1 : 0
  provider                = aws.copy
  description             = "${var.name}: replica for backups"
  primary_key_arn         = aws_kms_key.main.arn
  deletion_window_in_days = 30
  policy                  = var.restrict_key ? data.aws_iam_policy_document.key[0].json : null
}

# Single-Table: pk = USER#<cognito-sub>, sk = PROFILE | TX#<date>#<id> | PENDING#<id> | SEEN#<ref> | SYNC | BAL#<date>
resource "aws_dynamodb_table" "main" {
  name                        = var.name
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = aws_kms_key.main.arn
  }
}

# Secret key for merchant pseudonyms, main stack only. No longer read, but kept.
resource "random_password" "pseudonym" {
  count   = var.pseudonym ? 1 : 0
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "pseudonym_key" {
  count  = var.pseudonym ? 1 : 0
  name   = "/${var.name}/pseudonym-key"
  type   = "SecureString"
  key_id = aws_kms_key.main.key_id
  value  = random_password.pseudonym[0].result
}
