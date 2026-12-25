locals {
  tags = {
    Project   = var.project
    ManagedBy = "terraform"
    Stack     = "prod"
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = local.tags
  }
}

# CloudFront and Cognito certificates must live in us-east-1
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = local.tags
  }
}

# Second region for the backup copy
provider "aws" {
  alias  = "backup_copy"
  region = var.backup_copy_region
  default_tags {
    tags = local.tags
  }
}
