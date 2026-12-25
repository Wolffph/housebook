variable "name" {
  type = string
}

variable "source_dir" {
  description = "Directory built by scripts/build_lambdas.sh"
  type        = string
}

variable "handler" {
  type    = string
  default = "handler.handler"
}

variable "runtime" {
  type    = string
  default = "python3.13"
}

variable "architecture" {
  type    = string
  default = "arm64"
}

variable "timeout" {
  type    = number
  default = 10
}

variable "memory_size" {
  type    = number
  default = 256
}

variable "environment" {
  type    = map(string)
  default = {}
}

variable "policy_json" {
  description = "Inline policy with exactly the permissions the function needs"
  type        = string
}

variable "log_retention_days" {
  type    = number
  default = 30
}
