# Adds rate limit headers to every v2 response, and turns malformed requests into JSON errors.
class ApiV2Responses
  PREFIX = "/api/v2/".freeze

  def initialize(app)
    @app = app
  end

  def self.error(status, code, message, env, headers = {})
    body = { error: { code: code, message: message, param: nil, request_id: env["action_dispatch.request_id"] } }
    [ status, { "content-type" => "application/json; charset=utf-8" }.merge(headers), [ body.to_json ] ]
  end

  def call(env)
    return @app.call(env) unless env["PATH_INFO"].start_with?(PREFIX)

    status, headers, body = respond(env)
    # a shared cache would hand one client's limits to everyone
    headers.merge!(limit_headers(env)) unless headers["cache-control"].to_s.include?("public")
    [ status, headers, body ]
  end

  private

  def respond(env)
    @app.call(env)
  rescue ActionDispatch::Http::Parameters::ParseError, ActionController::BadRequest
    self.class.error(400, "invalid_parameter", "The request couldn't be parsed", env)
  end

  def limit_headers(env)
    name, data = env["rack.attack.throttle_data"]&.find { |key, _| key.start_with?("v2/") }
    return {} unless data

    {
      "x-ratelimit-limit" => data[:limit].to_s,
      "x-ratelimit-remaining" => [ data[:limit] - data[:count], 0 ].max.to_s,
      "x-ratelimit-reset" => (data[:epoch_time] - (data[:epoch_time] % data[:period]) + data[:period]).to_s,
      "x-ratelimit-resource" => name.delete_prefix("v2/")
    }
  end
end
