output "table_name" {
  value = module.data.table_name
}

output "table_arn" {
  value = module.data.table_arn
}

output "kms_key_arn" {
  value = module.data.kms_key_arn
}

output "api_url" {
  value = module.app_api.url
}

output "enablebanking_secret_arn" {
  value = module.bank_sync.secret_arn
}

output "bank_sync_function_name" {
  value = module.bank_sync.function_name
}

output "backup_vault" {
  value = module.backup.vault_name
}

output "backup_restore_role_arn" {
  value = module.backup.restore_role_arn
}
