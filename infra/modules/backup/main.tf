# Monthly safety backup of the DynamoDB table with a copy in a second region. Complements the point-in-time
# recovery (35 days) of the table. Mail only on failure.
# German resource names ("-kopie", "-monatlich", "-backup-fehler") are kept: renaming would replace live resources.

terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.copy]
    }
  }
}

# Main stack: vaults under the AWS managed backup key, so backups stay readable even if the table key is ever
# deleted. Backends of additional people: vaults under their own key, so that only this backend can read the
# backups and deleting the key makes the backups unreadable too.
resource "aws_backup_vault" "main" {
  name        = var.name
  kms_key_arn = var.vault_kms_key_arn
}

resource "aws_backup_vault" "copy" {
  provider    = aws.copy
  name        = "${var.name}-kopie"
  kms_key_arn = var.copy_vault_kms_key_arn
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["backup.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "backup" {
  name               = "${var.name}-backup"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

resource "aws_iam_role_policy_attachment" "backup" {
  role       = aws_iam_role.backup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup"
}

resource "aws_iam_role_policy_attachment" "restore" {
  role       = aws_iam_role.backup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores"
}

# The table is encrypted with its own KMS key
data "aws_iam_policy_document" "kms" {
  statement {
    actions   = ["kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey*", "kms:DescribeKey", "kms:CreateGrant", "kms:RetireGrant"]
    resources = compact([var.kms_key_arn, var.copy_vault_kms_key_arn])
  }
}

resource "aws_iam_role_policy" "kms" {
  name   = "table-key"
  role   = aws_iam_role.backup.id
  policy = data.aws_iam_policy_document.kms.json
}

resource "aws_backup_plan" "monthly" {
  name = "${var.name}-monatlich"

  rule {
    rule_name                    = "monatlich"
    target_vault_name            = aws_backup_vault.main.name
    schedule                     = var.schedule
    schedule_expression_timezone = "Europe/Berlin"
    start_window                 = 60
    completion_window            = 360

    lifecycle {
      delete_after = var.retention_days
    }

    copy_action {
      destination_vault_arn = aws_backup_vault.copy.arn
      lifecycle {
        delete_after = var.retention_days
      }
    }
  }
}

resource "aws_backup_selection" "table" {
  name         = "dynamodb"
  iam_role_arn = aws_iam_role.backup.arn
  plan_id      = aws_backup_plan.monthly.id
  resources    = [var.table_arn]
}

# ---------- Mail only when something fails ----------

resource "aws_sns_topic" "alerts" {
  name = "${var.name}-backup-fehler"
}

resource "aws_sns_topic_subscription" "mail" {
  count     = var.alerts ? 1 : 0
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

data "aws_iam_policy_document" "topic" {
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.topic.json
}

resource "aws_cloudwatch_event_rule" "failed" {
  name        = "${var.name}-backup-fehler"
  description = "Backup or copy job failed"
  event_pattern = jsonencode({
    source        = ["aws.backup"]
    "detail-type" = ["Backup Job State Change", "Copy Job State Change"]
    detail = {
      state = ["FAILED", "ABORTED", "EXPIRED"]
    }
  })
}

resource "aws_cloudwatch_event_target" "mail" {
  rule = aws_cloudwatch_event_rule.failed.name
  arn  = aws_sns_topic.alerts.arn
}
