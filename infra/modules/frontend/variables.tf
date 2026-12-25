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
  description = "ACM certificate in us-east-1"
  type        = string
}

variable "frontend_dir" {
  type = string
}

variable "connect_src" {
  description = "Additional targets of fetch(): APIs and Cognito"
  type        = list(string)
}
