variable "person" {
  description = "Name of the person as in people (TFVARS of the main stack)"
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,15}$", var.person))
    error_message = "Name: 2 to 16 characters, lower case letters and digits."
  }
}

variable "project" {
  type    = string
  default = "haushaltsbuch"
}

variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "commit_sha" {
  description = "Only for tags"
  type        = string
  default     = ""
}

variable "backup_region" {
  description = "Region of the backup copy, like backup_copy_region in the main stack"
  type        = string
  default     = "eu-west-1"
}
