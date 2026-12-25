terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Same bucket as the main stack, one state key per person:
  # -backend-config=../prod/backend.hcl -backend-config=key=personen/<name>/terraform.tfstate
  backend "s3" {}
}
