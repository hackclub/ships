module ApiV2TestHelper
  extend ActiveSupport::Concern

  included do
    self.fixture_table_names = []
    setup { SyncState.finish("full", Time.utc(2026, 12, 24, 15)) }
  end

  SPEC = ApiSpec.document.deep_dup.tap do |spec|
    # clients must accept new fields, but our own tests should notice undocumented ones
    close = lambda do |node|
      case node
      when Hash
        node["additionalProperties"] = false if node["properties"] && node["required"]
        node.each_value(&close)
      when Array then node.each(&close)
      end
    end
    close.call(spec["paths"])
    close.call(spec["components"])
  end
  SCHEMER = JSONSchemer.openapi(SPEC)

  def create_ship(id, **attributes)
    YswsProjectEntry.create!({ airtable_id: id, ysws: "High Seas", approved_at: Time.utc(2026, 12, 1), code_url: "https://github.com/ada/#{id}",
                               hours_spent: 2.5, changed_at: 1.hour.ago }.merge(attributes))
  end

  def create_user(name = "ada", **attributes)
    User.create!({ provider: "test", uid: name, email: "#{name}@example.com", slack_id: "U#{name.upcase}", display_name_from_slack: name.capitalize }.merge(attributes))
  end

  def create_key(user, *scopes)
    user.api_keys.create!(name: "test", scopes: scopes.presence || [ "read" ]).token
  end

  # Makes a request and checks the response against the OpenAPI file.
  def api(method, path, params = nil, key: nil, status: 200)
    headers = key ? { "Authorization" => "Bearer #{key}" } : {}
    send(method, "/api/v2#{path}", params: params, headers: headers, as: (:json unless method == :get))
    assert_equal status, response.status, response.body
    assert_matches_spec(method, path, status)
    response.parsed_body["data"]
  end

  def assert_api_error(code, param = nil)
    error = response.parsed_body["error"]
    assert_equal [ code, param ], error.values_at("code", "param"), error.inspect
  end

  def assert_matches_spec(method, path, status)
    path = path.split("?").first
    templates = SPEC["paths"].keys.select { |template| path.match?(/\A#{Regexp.escape(template).gsub(/\\\{\w+\\\}/, "[^/]+")}\z/) }
    template = templates.min_by { |candidate| candidate.count("{") } or return
    return if response.media_type != "application/json"

    documented = SPEC.dig("paths", template, method.to_s, "responses", status.to_s)
    pointer = documented.nil? || documented["$ref"] ? (documented || { "$ref" => "#/components/responses/Error" })["$ref"] : "#/paths/#{template.gsub("/", "~1")}/#{method}/responses/#{status}"
    pointer = pointer.gsub("{", "%7B").gsub("}", "%7D")
    errors = SCHEMER.ref("#{pointer}/content/application~1json/schema").validate(response.parsed_body).map { |error| error["error"] }
    assert_empty errors, "#{method} #{path} doesn't match the OpenAPI file"
  end
end
