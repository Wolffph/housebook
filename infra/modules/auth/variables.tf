variable "name" {
  type = string
}

variable "app_domain" {
  type = string
}

variable "auth_domain" {
  type = string
}

variable "zone_id" {
  type = string
}

variable "certificate_arn" {
  description = "ACM certificate in us-east-1 that covers auth_domain"
  type        = string
}

variable "owner_email" {
  type = string
}

variable "mcp_callback_urls" {
  type = list(string)
}

variable "mcp_resource_url" {
  description = "URL of the MCP server, also the identifier of its resource server in Cognito"
  type        = string
}

variable "pre_token_lambda_arn" {
  description = "Lambda for the pre token generation trigger (V2)"
  type        = string
}

variable "people" {
  description = "Names of the additional people (keys), each with their own backend"
  type        = set(string)
  default     = []
}

variable "person_emails" {
  description = "Login address per person"
  type        = map(string)
  default     = {}
  sensitive   = true
}
