variable "name" {
  type = string
}

variable "source_dir" {
  type = string
}

variable "table_name" {
  type = string
}

variable "table_arn" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "owner_sub" {
  type = string
}

variable "schedule_expression" {
  type    = string
  default = "cron(0 7,19 * * ? *)"
}

variable "enabled" {
  description = "Enable only once the Enable Banking secret is set"
  type        = bool
  default     = false
}

variable "model_id" {
  description = "Bedrock model for category suggestions for unknown merchants"
  type        = string
}

variable "model_arn" {
  type = string
}

variable "app_url" {
  description = "Address of the app, sender of the push notifications"
  type        = string
  default     = ""
}
