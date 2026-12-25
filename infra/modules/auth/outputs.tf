output "user_pool_id" {
  value = aws_cognito_user_pool.main.id
}

# Taken from the pool, not from data.aws_region: because of depends_on = [module.frontend] the region would
# otherwise be read only during apply after every frontend change, and the plan would show the authorizer and
# the MCP Lambda as changed.
output "issuer" {
  value = "https://${aws_cognito_user_pool.main.endpoint}"
}

output "pwa_client_id" {
  value = aws_cognito_user_pool_client.pwa.id
}

output "mcp_client_id" {
  value = aws_cognito_user_pool_client.mcp.id
}

output "mcp_client_secret" {
  value     = aws_cognito_user_pool_client.mcp.client_secret
  sensitive = true
}

output "owner_sub" {
  value = aws_cognito_user.owner.sub
}

output "scope_read" {
  value = local.scope_read
}

output "scope_write" {
  value = local.scope_write
}

output "scope_mcp_read" {
  value = local.scope_mcp_read
}

output "person_subs" {
  value = { for k, u in aws_cognito_user.person : k => u.sub }
}
