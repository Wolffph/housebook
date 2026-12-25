variable "name" {
  type = string
}

variable "region" {
  type = string
}

variable "github_repo" {
  description = "owner@id/repo@id, as in the OIDC claim sub of GitHub"
  type        = string
}

variable "create_oidc_provider" {
  description = "false if the account already has the GitHub OIDC provider"
  type        = bool
  default     = true
}

variable "kms_key_arn" {
  type = string
}
