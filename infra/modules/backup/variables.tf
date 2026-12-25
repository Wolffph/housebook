variable "name" {
  type = string
}

variable "table_arn" {
  type = string
}

variable "kms_key_arn" {
  description = "Key of the table"
  type        = string
}

variable "alerts" {
  description = "Mail to alert_email when a backup fails"
  type        = bool
  default     = true
}

variable "alert_email" {
  type    = string
  default = ""
}

variable "vault_kms_key_arn" {
  description = "Key of the vault; null: AWS managed backup key"
  type        = string
  default     = null
}

variable "copy_vault_kms_key_arn" {
  description = "Key of the vault in the backup region; null: AWS managed backup key"
  type        = string
  default     = null
}

variable "schedule" {
  description = "On the first of every month at 03:00"
  type        = string
  default     = "cron(0 3 1 * ? *)"
}

variable "retention_days" {
  type    = number
  default = 365
}
