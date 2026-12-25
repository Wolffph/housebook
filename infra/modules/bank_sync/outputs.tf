output "secret_arn" {
  value = aws_secretsmanager_secret.enablebanking.arn
}

output "function_name" {
  value = module.fn.function_name
}

output "function_arn" {
  value = module.fn.arn
}
