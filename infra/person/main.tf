# Data backend of an additional person: own Terraform state, table, key with its own policy, bank secret and
# backups. Login and app are shared with the main stack; what this stack needs from there is in the parameter
# /<project>/personen/<name> (the contract, created by the main stack; "personen" is kept so that nothing is replaced).

data "aws_ssm_parameter" "contract" {
  name = "/${var.project}/personen/${var.person}"
}

# The owner's address for backup failures, separate from the contract so that it never shows up in a plan
data "aws_ssm_parameter" "alarm" {
  name = "/${var.project}/personen/${var.person}/alarm"
}

data "aws_caller_identity" "current" {}

locals {
  contract = jsondecode(nonsensitive(data.aws_ssm_parameter.contract.value))
  name     = "${var.project}-t-${var.person}"
}

# Certificate for api-<name>.<app-domain>
resource "aws_acm_certificate" "api" {
  domain_name       = local.contract.api_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "validation" {
  for_each = { for o in aws_acm_certificate.api.domain_validation_options : o.domain_name => o }

  zone_id         = local.contract.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "api" {
  certificate_arn         = aws_acm_certificate.api.arn
  validation_record_fqdns = [for r in aws_route53_record.validation : r.fqdn]
}

module "backend" {
  source = "../modules/backend"
  providers = {
    aws      = aws
    aws.copy = aws.backup_copy
  }
  name              = local.name
  isolated          = true
  region            = var.region
  build_dir         = "${path.root}/../../build"
  owner_sub         = local.contract.sub
  app_url           = local.contract.app_url
  api_domain        = local.contract.api_domain
  zone_id           = local.contract.zone_id
  certificate_arn   = aws_acm_certificate_validation.api.certificate_arn
  issuer            = local.contract.issuer
  audiences         = [local.contract.client_id]
  scope_read        = local.contract.scope_read
  scope_write       = local.contract.scope_write
  model_id          = local.contract.model_id
  bank_sync_enabled = local.contract.bank_sync
  alert_email       = data.aws_ssm_parameter.alarm.value
  allow_reset       = try(local.contract.test, false)
  # Deployed only by GitHub Actions (workflow “Deploy”)
  deploy_role_arns = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${var.project}-ci-deploy"]
}
