output "global_certificate_arn" {
  value = aws_acm_certificate_validation.global.certificate_arn
}

output "regional_certificate_arn" {
  value = aws_acm_certificate_validation.regional.certificate_arn
}
