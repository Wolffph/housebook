variable "name" {
  type = string
}

variable "restrict_key" {
  description = "Own key policy: only the roles in key_user_roles may decrypt"
  type        = bool
  default     = false
}

variable "key_user_roles" {
  description = "Names of the IAM roles that may use the key (only with restrict_key)"
  type        = list(string)
  default     = []
}

variable "deploy_role_arns" {
  description = "Roles that create table and backup vault with this key (only with restrict_key)"
  type        = list(string)
  default     = []
}

variable "multi_region" {
  description = "Replicate the key to the backup region (for backups under their own key)"
  type        = bool
  default     = false
}

variable "pseudonym" {
  type    = bool
  default = true
}
