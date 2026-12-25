output "vault_name" {
  value = aws_backup_vault.main.name
}

output "restore_role_arn" {
  value = aws_iam_role.backup.arn
}
