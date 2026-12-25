variable "zone_id" {
  type = string
}

variable "global_domains" {
  description = "Domains for CloudFront and Cognito (certificate in us-east-1)"
  type        = list(string)
}

variable "regional_domains" {
  description = "Domains for API Gateway (certificate in the home region)"
  type        = list(string)
}
