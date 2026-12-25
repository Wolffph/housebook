output "table_name" {
  value = aws_dynamodb_table.main.name
}

output "table_arn" {
  value = aws_dynamodb_table.main.arn
}

output "kms_key_arn" {
  value = aws_kms_key.main.arn
}

output "copy_kms_key_arn" {
  description = "Key in the backup region, otherwise null"
  value       = var.multi_region ? aws_kms_replica_key.copy[0].arn : null
}
