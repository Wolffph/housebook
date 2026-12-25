terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.copy]
    }
    random = {
      source = "hashicorp/random"
    }
  }
}
