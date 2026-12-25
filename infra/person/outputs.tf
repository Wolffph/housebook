output "api_url" {
  value = module.backend.api_url
}

output "table_name" {
  value = module.backend.table_name
}

output "backup_vault" {
  value = module.backend.backup_vault
}

output "backup_restore_role_arn" {
  value = module.backend.backup_restore_role_arn
}
