resource "aws_cognito_user_pool" "main" {
  name                = var.name
  user_pool_tier      = "ESSENTIALS"
  deletion_protection = "ACTIVE"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  password_policy {
    minimum_length                   = 14
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 3
  }

  # Sign-in with a password only (the iPhone fills it from the keychain after Face ID). Face ID also protects
  # the app itself, with a passkey that never leaves the device (frontend/js/sync/app-lock.js).
  sign_in_policy {
    allowed_first_auth_factors = ["PASSWORD"]
  }

  web_authn_configuration {
    relying_party_id  = var.auth_domain
    user_verification = "required"
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # Decides which backend a token may open (group → scope), see backend/functions/login_scopes
  lambda_config {
    # The API requires both settings to match
    pre_token_generation = var.pre_token_lambda_arn
    pre_token_generation_config {
      lambda_arn     = var.pre_token_lambda_arn
      lambda_version = "V2_0"
    }
  }
}

resource "aws_cognito_resource_server" "api" {
  identifier   = "housebook"
  name         = "${var.name}-api"
  user_pool_id = aws_cognito_user_pool.main.id

  scope {
    scope_name        = "read"
    scope_description = "Read data"
  }

  scope {
    scope_name        = "write"
    scope_description = "Change data"
  }
}

# Separate resource server for Claude, identified by the URL of the MCP server. MCP clients send this URL as
# the resource parameter (RFC 8707); Cognito then issues only scopes of a resource server with exactly this
# identifier and writes the URL into the access token as aud.
resource "aws_cognito_resource_server" "mcp" {
  identifier   = var.mcp_resource_url
  name         = "${var.name}-mcp"
  user_pool_id = aws_cognito_user_pool.main.id

  scope {
    scope_name        = "read"
    scope_description = "Read data (Claude)"
  }
}

locals {
  scope_read     = "${aws_cognito_resource_server.api.identifier}/read"
  scope_write    = "${aws_cognito_resource_server.api.identifier}/write"
  scope_mcp_read = "${aws_cognito_resource_server.mcp.identifier}/read"
}

# The PWA: public client with authorization code + PKCE
resource "aws_cognito_user_pool_client" "pwa" {
  name                                 = "pwa"
  user_pool_id                         = aws_cognito_user_pool.main.id
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", local.scope_read, local.scope_write]
  callback_urls                        = ["https://${var.app_domain}/"]
  logout_urls                          = ["https://${var.app_domain}/"]
  supported_identity_providers         = ["COGNITO"]
  explicit_auth_flows                  = ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
  access_token_validity                = 60
  id_token_validity                    = 60
  refresh_token_validity               = 30

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

# Claude (connector) and Claude Code: confidential client, read only
resource "aws_cognito_user_pool_client" "mcp" {
  name                                 = "claude-mcp"
  user_pool_id                         = aws_cognito_user_pool.main.id
  generate_secret                      = true
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", local.scope_mcp_read]
  callback_urls                        = var.mcp_callback_urls
  supported_identity_providers         = ["COGNITO"]
  explicit_auth_flows                  = ["ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
  access_token_validity                = 60
  id_token_validity                    = 60
  refresh_token_validity               = 30

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

# Cognito requires the parent domain (the app domain) to have an A record already.
# The root module ensures this with depends_on = [module.frontend].
resource "aws_cognito_user_pool_domain" "main" {
  domain                = var.auth_domain
  certificate_arn       = var.certificate_arn
  user_pool_id          = aws_cognito_user_pool.main.id
  managed_login_version = 2
}

resource "aws_cognito_managed_login_branding" "pwa" {
  client_id                   = aws_cognito_user_pool_client.pwa.id
  user_pool_id                = aws_cognito_user_pool.main.id
  use_cognito_provided_values = true
}

resource "aws_cognito_managed_login_branding" "mcp" {
  client_id                   = aws_cognito_user_pool_client.mcp.id
  user_pool_id                = aws_cognito_user_pool.main.id
  use_cognito_provided_values = true
}

resource "aws_route53_record" "auth" {
  zone_id = var.zone_id
  name    = var.auth_domain
  type    = "A"
  alias {
    name                   = aws_cognito_user_pool_domain.main.cloudfront_distribution
    zone_id                = aws_cognito_user_pool_domain.main.cloudfront_distribution_zone_id
    evaluate_target_health = false
  }
}

resource "aws_cognito_user" "owner" {
  user_pool_id             = aws_cognito_user_pool.main.id
  username                 = var.owner_email
  desired_delivery_mediums = ["EMAIL"]

  attributes = {
    email          = var.owner_email
    email_verified = true
  }

  lifecycle {
    ignore_changes = [attributes]
  }
}

# ---------- People and groups ----------
# The main account is in group "haupt", every other person in "t-<name>" (names kept, renaming would replace live
# resources). Only the group decides which backend a token opens. In no group or several groups: no data.

resource "aws_cognito_user_group" "main" {
  name         = "haupt"
  user_pool_id = aws_cognito_user_pool.main.id
  description  = "Main account: backend of the main stack and Claude access"
}

resource "aws_cognito_user_in_group" "owner" {
  user_pool_id = aws_cognito_user_pool.main.id
  group_name   = aws_cognito_user_group.main.name
  username     = aws_cognito_user.owner.username
}

resource "aws_cognito_user_group" "person" {
  for_each     = var.people
  name         = "t-${each.key}"
  user_pool_id = aws_cognito_user_pool.main.id
  description  = "Own backend ${each.key}"
}

# Invitation by mail with a one-time password; at the first sign-in the person sets their own password,
# then optionally Face ID through a passkey.
resource "aws_cognito_user" "person" {
  for_each                 = var.people
  user_pool_id             = aws_cognito_user_pool.main.id
  username                 = var.person_emails[each.key]
  desired_delivery_mediums = ["EMAIL"]

  attributes = {
    email          = var.person_emails[each.key]
    email_verified = true
  }

  lifecycle {
    ignore_changes = [attributes]
  }
}

resource "aws_cognito_user_in_group" "person" {
  for_each     = var.people
  user_pool_id = aws_cognito_user_pool.main.id
  group_name   = aws_cognito_user_group.person[each.key].name
  username     = aws_cognito_user.person[each.key].username
}
