output "url" {
  value = "https://${var.domain_name}"
}

output "api_id" {
  value = aws_apigatewayv2_api.this.id
}
