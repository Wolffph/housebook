output "bucket_id" {
  value = aws_s3_bucket.site.id
}

output "distribution_id" {
  value = aws_cloudfront_distribution.site.id
}

output "app_record_fqdn" {
  value = aws_route53_record.a.fqdn
}
