# Only enable in production to avoid cache table issues in dev/test.
Rack::Attack.enabled = Rails.env.production?
# solid_cache would add database writes to every request. counts are per process, so this assumes one web process
Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new(size: 16.megabytes)

class Rack::Attack
  throttle("api/ip", limit: 100, period: 1.minute) do |req|
    req.ip if req.path.start_with?("/api/v1/")
  end

  throttle("admin_api/ip", limit: 60, period: 1.minute) do |req|
    req.ip if req.path.start_with?("/api/v1/admin")
  end

  # bucket => [ path, requests without a key, requests with one, period ]
  V2_BUCKETS = {
    "exports" => [ %r{\A/api/v2/exports(/|\z)}, 10, 10, 1.hour ],
    "search" => [ %r{\A/api/v2/(search|autocomplete)(/|\z)}, 30, 120, 1.minute ],
    "default" => [ %r{\A/api/v2/}, 60, 600, 1.minute ]
  }.freeze

  def self.v2_bucket(req)
    V2_BUCKETS.find { |_, (path, *)| req.path.match?(path) }&.first
  end

  V2_BUCKETS.each do |name, (_, anonymous, with_key, period)|
    throttle("v2/#{name}", limit: ->(req) { ApiKey.from_request(req) ? with_key : anonymous }, period: period) do |req|
      next unless v2_bucket(req) == name

      # an unknown key counts against the ip, or a new random key would be a fresh limit
      (key = ApiKey.from_request(req)) ? "user:#{key.user_id}" : req.ip
    end
  end

  self.throttled_responder = lambda do |req|
    match = req.env["rack.attack.match_data"]
    retry_after = (match[:period] - (match[:epoch_time] % match[:period])).to_s
    message = "Rate limit exceeded. Retry after #{retry_after} seconds."

    if req.path.start_with?(ApiV2Responses::PREFIX)
      ApiV2Responses.error(429, "rate_limited", message, req.env, "retry-after" => retry_after)
    else
      [ 429, { "content-type" => "application/json", "retry-after" => retry_after }, [ { error: message }.to_json ] ]
    end
  end
end
