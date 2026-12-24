require "test_helper"
require "api_v2_test_helper"

class Api::V2::PlatformTest < ActionDispatch::IntegrationTest
  include ApiV2TestHelper

  test "unknown paths and methods are json" do
    get "/api/v2/nope"
    assert_equal [ 404, "not_found" ], [ response.status, response.parsed_body.dig("error", "code") ]
    delete "/api/v2/ships/rec1"
    assert_response :not_found
    api(:get, "/ships/recnope", status: 404)
  end

  test "broken json is a json error" do
    post "/api/v2/ships/lookup", params: "{", headers: { "Content-Type" => "application/json" }
    assert_response :bad_request
    assert_api_error "invalid_parameter"
  end

  test "unexpected errors are json and don't leak" do
    original = ShipStats.method(:totals)
    ShipStats.define_singleton_method(:totals) { |*| raise "secret detail" }
    api(:get, "/stats", status: 500)
    assert_api_error "internal"
    assert_no_match(/secret/, response.body)
  ensure
    ShipStats.define_singleton_method(:totals, original)
  end

  test "keys" do
    user = create_user
    token = create_key(user)
    assert_no_match(/#{token}/, ApiKey.sole.attributes.to_json)

    me = api(:get, "/me", key: token)
    assert_equal [ "ada@example.com", "UADA", [ "read" ] ], [ me["email"], me["slack_id"], me["key"]["scopes"] ]
    assert ApiKey.sole.last_used_at

    api(:get, "/me", status: 401)
    api(:get, "/me", key: user.api_key, status: 401)
    api(:get, "/ships", key: "ships_wrong", status: 401)
    api(:get, "/webhooks", key: token, status: 403)
    ApiKey.sole.update!(expires_at: 1.minute.ago)
    api(:get, "/me", key: token, status: 401)
  end

  test "my ships" do
    create_ship("rec1", email: "ada@example.com")
    create_ship("rec2", email: nil)
    assert_equal %w[rec1], api(:get, "/me/ships", key: create_key(create_user)).pluck("id")
    assert_empty api(:get, "/me/ships", key: create_key(create_user("noemail", email: nil)))
  end

  test "any origin can call it without cookies" do
    get "/api/v2/status", headers: { "Origin" => "https://example.org" }
    assert_equal "*", response.headers["access-control-allow-origin"]
    assert_nil response.headers["access-control-allow-credentials"]
    assert_match(/X-RateLimit-Remaining/, response.headers["access-control-expose-headers"])
    options "/api/v2/webhooks", headers: { "Origin" => "https://example.org", "Access-Control-Request-Method" => "POST", "Access-Control-Request-Headers" => "authorization" }
    assert_equal [ 200, "authorization" ], [ response.status, response.headers["access-control-allow-headers"] ]
    get "/api/v1/stats", headers: { "Origin" => "https://example.org" }
    assert_nil response.headers["access-control-allow-origin"]
  end

  test "unchanged responses are a 304" do
    create_ship("rec1")
    get "/api/v2/ships/rec1"
    get "/api/v2/ships/rec1", headers: { "If-None-Match" => response.headers["etag"] }
    assert_response :not_modified
  end

  test "every documented endpoint is routed, and every route is documented" do
    routed = Rails.application.routes.routes.filter_map do |route|
      path = route.path.spec.to_s[%r{\A/api/v2(/.+)}, 1]
      [ route.verb, path.gsub(/:(\w+)/, "{}") ] if path && path.exclude?("*path") && route.verb != "PUT" && path != "/openapi.json"
    end
    documented = ApiSpec.document["paths"].flat_map { |path, operations| operations.except("parameters").keys.map { |verb| [ verb.upcase, path.gsub(/\{\w+\}/, "{}") ] } }
    assert_equal documented.sort, routed.sort
    get "/api/v2/openapi.json"
    assert_equal "3.1.0", response.parsed_body["openapi"]
  end

  test "rate limits" do
    with_rate_limits do
      get "/api/v2/status"
      assert_equal %w[60 59 default], response.headers.values_at("x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-resource")
      assert_includes Time.now.to_i..(Time.now.to_i + 60), response.headers["x-ratelimit-reset"].to_i
      get "/api/v2/nope"
      assert_equal "58", response.headers["x-ratelimit-remaining"]

      get "/api/v2/search?q=x"
      assert_equal %w[30 29 search], response.headers.values_at("x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-resource")

      get "/api/v2/me", headers: { "Authorization" => "Bearer #{create_key(create_user)}" }
      assert_equal %w[600 599], response.headers.values_at("x-ratelimit-limit", "x-ratelimit-remaining")

      58.times { |i| get "/api/v2/status", headers: { "Authorization" => "Bearer ships_random#{i}" } }
      assert_response :unauthorized
      get "/api/v2/status"
      assert_response :too_many_requests
      assert_api_error "rate_limited"
      assert_equal "0", response.headers["x-ratelimit-remaining"]
      assert_includes 1..60, response.headers["retry-after"].to_i
    end
  end

  test "v1 answers 429 too" do
    with_rate_limits do
      101.times { get "/api/v1/me" }
      assert_response :too_many_requests
      assert_match(/Rate limit exceeded/, response.parsed_body["error"])
    end
  end

  private

  def with_rate_limits
    enabled, store = Rack::Attack.enabled, Rack::Attack.cache.store
    Rack::Attack.enabled = true
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    travel_to(Time.current.beginning_of_minute + 5) { yield }
  ensure
    Rack::Attack.enabled = enabled
    Rack::Attack.cache.store = store
  end
end
