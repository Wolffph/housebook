# Bank sync through Enable Banking at 07:00 and 19:00 (PSD2, restricted mode for one's own accounts).
# The credentials live in Secrets Manager; linking a bank in the app writes them (see docs/setup.md).

resource "aws_secretsmanager_secret" "enablebanking" {
  name                    = "${var.name}/enablebanking"
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = 7
}

data "aws_iam_policy_document" "fn" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.enablebanking.arn]
  }
  statement {
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
    resources = [var.table_arn]
  }
  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [var.kms_key_arn]
  }
  # Category suggestion for unknown merchants: only merchant name, amount and direction
  statement {
    actions   = ["bedrock:InvokeModel"]
    resources = [var.model_arn]
  }
}

module "fn" {
  source      = "../lambda"
  name        = "${var.name}-bank-sync"
  source_dir  = var.source_dir
  timeout     = 120
  policy_json = data.aws_iam_policy_document.fn.json
  environment = {
    TABLE_NAME = var.table_name
    SECRET_ARN = aws_secretsmanager_secret.enablebanking.arn
    OWNER_SUB  = var.owner_sub
    MODEL_ID   = var.model_id
    APP_URL    = var.app_url # sender of the push notifications (VAPID)
  }
}

data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = "${var.name}-bank-sync-scheduler"
  assume_role_policy = data.aws_iam_policy_document.scheduler_assume.json
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    actions   = ["lambda:InvokeFunction"]
    resources = [module.fn.arn]
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "invoke"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "daily" {
  name                         = "${var.name}-bank-sync"
  schedule_expression          = var.schedule_expression
  schedule_expression_timezone = "Europe/Berlin"
  state                        = var.enabled ? "ENABLED" : "DISABLED"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = module.fn.arn
    role_arn = aws_iam_role.scheduler.arn

    retry_policy {
      maximum_retry_attempts = 2
    }
  }
}
