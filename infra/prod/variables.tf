variable "project" {
  description = "Prefix of all resource names"
  type        = string
  default     = "haushaltsbuch"
}

variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "zone_name" {
  description = "Public Route 53 zone, e.g. example.com"
  type        = string
}

variable "app_subdomain" {
  description = "The app runs at <app_subdomain>.<zone_name>"
  type        = string
  default     = "haushalt"
}

variable "owner_email" {
  description = "The owner's login; also receives the budget alerts"
  type        = string
  sensitive   = true # keeps the address out of plan output and CI logs
}

variable "monthly_budget_usd" {
  description = "Mail alert from 80 % of this monthly amount"
  type        = number
  default     = 10
}

variable "bedrock_model_id" {
  description = "Bedrock model for the insights. Models in Frankfurt: aws bedrock list-foundation-models --region eu-central-1"
  type        = string
  # Qwen3 runs on demand in Frankfurt (data stays in the region), needs neither a use case form nor a quota
  # request, is fast enough for the 29 second limit and calls the read tools reliably.
  default = "qwen.qwen3-235b-a22b-2507-v1:0"
}

variable "bank_sync_enabled" {
  description = "Bank sync at 07:00 and 19:00; needs the Enable Banking secret (set it by linking a bank in the app)"
  type        = bool
  default     = true
}

variable "mcp_callback_urls" {
  description = "OAuth callbacks of the Claude connector"
  type        = list(string)
  default     = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"]
}

variable "backup_copy_region" {
  description = "Region for the copy of the monthly backups"
  type        = string
  default     = "eu-west-1"
}

variable "github_repo" {
  description = <<-EOT
    Repository that GitHub Actions may deploy from, in the immutable form owner@id/repo@id.
    GitHub sends this form in the OIDC claim sub. CI and make fill it in; look it up with:
    gh api repos/OWNER/REPO --jq '"\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"'
  EOT
  type        = string

  validation {
    condition     = can(regex("^[^@/]+@[0-9]+/[^@/]+@[0-9]+$", var.github_repo))
    error_message = "github_repo must have the form owner@id/repo@id."
  }
}

variable "create_github_oidc_provider" {
  description = "Set to false if the AWS account already has the GitHub OIDC provider"
  type        = bool
  default     = true
}

variable "commit_sha" {
  description = "Git commit of the deployment, only shown under “About the app” (set by GitHub Actions)"
  type        = string
  default     = ""
}

variable "people" {
  description = <<-EOT
    Additional people with their own backend: name => login address, e.g. { user2 = "second@example.com" }.
    The name appears in addresses and resource names (api-<name>.<app-domain>), hence lower case without spaces.
    The person receives an invitation with a one-time password by mail.
  EOT
  type        = map(string)
  default     = {}
  sensitive   = true

  validation {
    condition = alltrue([
      for k in keys(merge(var.personen, var.people)) :
      can(regex("^[a-z][a-z0-9]{1,15}$", k)) && !contains(["haupt", "api", "auth", "mcp"], k)
    ])
    error_message = "Names: 2 to 16 characters, lower case letters and digits, starting with a letter; not haupt, api, auth or mcp."
  }
}

variable "personen" {
  description = "Deprecated name of people, still accepted; entries are merged into people"
  type        = map(string)
  default     = {}
  sensitive   = true
}

# Test person: a backend of its own that belongs to the main account, for trying things without a second mail
# address. Deliberately set only in code (reviewed merge), not through TFVARS, URL or app.
variable "test_person" {
  description = "Name of the test person; empty means none. Remove it like any other person (docs/operations.md)."
  type        = string
  default     = "test"

  validation {
    condition = var.test_person == "" || (
      can(regex("^[a-z][a-z0-9]{1,15}$", var.test_person)) && !contains(keys(merge(var.personen, var.people)), var.test_person)
    )
    error_message = "Test person: lower case letters and digits, 2 to 16 characters, not also in people."
  }
}

variable "test_access" {
  description = "Lets the main account open the test person's backend (/?person=<name>); false blocks access, the backend stays"
  type        = bool
  default     = true
}
