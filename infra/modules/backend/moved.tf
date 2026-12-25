# The AI function and its API key are now called "insights".
moved {
  from = module.fn_analyse
  to   = module.fn_insights
}

moved {
  from = module.app_api.aws_apigatewayv2_integration.lambda["analyse"]
  to   = module.app_api.aws_apigatewayv2_integration.lambda["insights"]
}

moved {
  from = module.app_api.aws_lambda_permission.invoke["analyse"]
  to   = module.app_api.aws_lambda_permission.invoke["insights"]
}

# Renamed routes are updated in place instead of being deleted and created.
moved {
  from = module.app_api.aws_apigatewayv2_route.this["POST /analyse"]
  to   = module.app_api.aws_apigatewayv2_route.this["POST /insights"]
}

moved {
  from = module.app_api.aws_apigatewayv2_route.this["GET /bank/banken"]
  to   = module.app_api.aws_apigatewayv2_route.this["GET /bank/banks"]
}

moved {
  from = module.app_api.aws_apigatewayv2_route.this["POST /push/aus"]
  to   = module.app_api.aws_apigatewayv2_route.this["POST /push/off"]
}

moved {
  from = module.app_api.aws_apigatewayv2_route.this["POST /push/probe"]
  to   = module.app_api.aws_apigatewayv2_route.this["POST /push/test"]
}
