output "app_url" {
  value = "https://${local.app_domain}"
}

output "api_url" {
  value = module.backend.api_url
}

output "mcp_url" {
  description = "URL for the Claude connector"
  value       = "${module.mcp_api.url}/mcp"
}

output "mcp_client_id" {
  value = module.auth.mcp_client_id
}

output "mcp_client_secret" {
  value     = module.auth.mcp_client_secret
  sensitive = true
}

output "owner_sub" {
  description = "Cognito sub of the owner"
  value       = module.auth.owner_sub
  sensitive   = true
}

output "table_name" {
  value = module.backend.table_name
}

output "enablebanking_secret_arn" {
  value = module.backend.enablebanking_secret_arn
}

output "frontend_bucket" {
  value = module.frontend.bucket_id
}

output "cloudfront_distribution_id" {
  value = module.frontend.distribution_id
}

output "backup_vault" {
  value = module.backend.backup_vault
}

output "backup_restore_role_arn" {
  value = module.backend.backup_restore_role_arn
}

output "ci_plan_role_arn" {
  value = module.ci.plan_role_arn
}

output "ci_deploy_role_arn" {
  value = module.ci.deploy_role_arn
}

output "people" {
  description = "Names of the additional people; the Deploy workflow rolls out a backend for each"
  value       = sort(tolist(local.people))
  sensitive   = true
}

output "project" {
  value = var.project
}

output "backup_copy_region" {
  value = var.backup_copy_region
}
