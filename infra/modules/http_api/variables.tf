variable "name" {
  type = string
}

variable "domain_name" {
  type = string
}

variable "zone_id" {
  type = string
}

variable "certificate_arn" {
  description = "Regional ACM certificate for domain_name"
  type        = string
}

variable "issuer" {
  description = "Cognito issuer URL"
  type        = string
}

variable "audiences" {
  description = "Allowed Cognito client ids"
  type        = list(string)
}

variable "cors_origins" {
  type    = list(string)
  default = []
}

variable "lambdas" {
  type = map(object({
    function_name = string
    invoke_arn    = string
  }))
}

variable "routes" {
  description = "Route key => target Lambda (key of lambdas), auth and required scopes"
  type = map(object({
    lambda = string
    auth   = optional(bool, true)
    scopes = optional(list(string), [])
  }))
}

variable "throttle_rate" {
  type    = number
  default = 10
}

variable "throttle_burst" {
  type    = number
  default = 20
}
