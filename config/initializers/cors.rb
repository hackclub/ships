Rails.application.config.middleware.insert_before 0, Rack::Cors do
  allow do
    origins "*"
    resource "/api/v2/*", headers: :any, methods: %i[get post patch delete options head], credentials: false,
      expose: %w[X-RateLimit-Limit X-RateLimit-Remaining X-RateLimit-Reset X-RateLimit-Resource Retry-After X-Changes-Cursor X-Request-Id]
  end
end
