variable "name" {
  description = "Prefix of all resources of this backend: the project in the main stack, otherwise <project>-t-<person>"
  type        = string
}

variable "isolated" {
  description = "Backend of an additional person: own key policy, backups under its own key"
  type        = bool
  default     = false
}

variable "region" {
  type = string
}

variable "build_dir" {
  description = "Built Lambdas (scripts/build_lambdas.sh)"
  type        = string
}

variable "owner_sub" {
  description = "Cognito sub of the only person who may use this backend"
  type        = string
}

variable "app_url" {
  type = string
}

variable "api_domain" {
  type = string
}

variable "zone_id" {
  type = string
}

variable "certificate_arn" {
  description = "Regional certificate for api_domain"
  type        = string
}

variable "issuer" {
  type = string
}

variable "audiences" {
  type = list(string)
}

variable "scope_read" {
  type = string
}

variable "scope_write" {
  type = string
}

variable "model_id" {
  type = string
}

variable "bank_sync_enabled" {
  type    = bool
  default = true
}

variable "alerts" {
  type    = bool
  default = true
}

variable "alert_email" {
  type      = string
  default   = ""
  sensitive = true
}

variable "deploy_role_arns" {
  description = "Only with isolated: roles that deploy the backend"
  type        = list(string)
  default     = []
}

variable "allow_reset" {
  description = "Test person only: the route POST /reset deletes all data of this backend"
  type        = bool
  default     = false
}
