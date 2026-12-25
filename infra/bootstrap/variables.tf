variable "region" {
  description = "AWS region of the state bucket"
  type        = string
  default     = "eu-central-1"
}

variable "project" {
  description = "Prefix of resource names"
  type        = string
  default     = "haushaltsbuch"
}
