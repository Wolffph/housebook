provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project   = var.project
      ManagedBy = "terraform"
      Stack     = "person-${var.person}"
    }
  }
}

# Second region for the backup copy (from the main stack's contract)
provider "aws" {
  alias  = "backup_copy"
  region = var.backup_region
  default_tags {
    tags = {
      Project   = var.project
      ManagedBy = "terraform"
      Stack     = "person-${var.person}"
    }
  }
}
