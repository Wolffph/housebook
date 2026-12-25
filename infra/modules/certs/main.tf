terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.us_east_1]
    }
  }
}

# CloudFront and Cognito need certificates in us-east-1,
# the regional API Gateway needs them in the home region.
resource "aws_acm_certificate" "global" {
  provider                  = aws.us_east_1
  domain_name               = var.global_domains[0]
  subject_alternative_names = slice(var.global_domains, 1, length(var.global_domains))
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_acm_certificate" "regional" {
  domain_name               = var.regional_domains[0]
  subject_alternative_names = slice(var.regional_domains, 1, length(var.regional_domains))
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

locals {
  validation_options = merge(
    { for o in aws_acm_certificate.global.domain_validation_options : o.domain_name => o },
    { for o in aws_acm_certificate.regional.domain_validation_options : o.domain_name => o },
  )
}

resource "aws_route53_record" "validation" {
  for_each        = local.validation_options
  zone_id         = var.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "global" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.global.arn
  validation_record_fqdns = [for d in var.global_domains : aws_route53_record.validation[d].fqdn]
}

resource "aws_acm_certificate_validation" "regional" {
  certificate_arn         = aws_acm_certificate.regional.arn
  validation_record_fqdns = [for d in var.regional_domains : aws_route53_record.validation[d].fqdn]
}
