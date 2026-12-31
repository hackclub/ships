require "test_helper"
require "api_v2_test_helper"
require "mentions_test_helper"

class Api::V2::ShipsTest < ActionDispatch::IntegrationTest
  include ApiV2TestHelper
  include ActiveJob::TestHelper
  include MentionsTestHelper

  test "a ship has every field and nothing private" do
    create_user
    create_ship("rec1", email: "ada@example.com", country: "india", github_stars: 3, playable_url: "https://x.example.com", description: "Hi",
                        screenshots: [ { id: "att1", width: 10, height: 20 } ])
    ship = api(:get, "/ships/rec1")

    assert_equal({ "id" => "high-seas", "name" => "High Seas" }, ship["program"])
    assert_equal({ "code" => "IN", "name" => "India" }, ship["country"])
    assert_equal({ "display_name" => "Ada", "slack_id" => "UADA", "github_username" => "ada", "github_username_source" => "code_url" }, ship["author"])
    assert_equal [ "rec1", "github.com/ada/rec1", 2.5, "2026-12-01T00:00:00Z" ], ship.values_at("name", "canonical_code_url", "hours", "approved_at")
    assert_equal "https://ships.hackclub.com/api/v2/ships/rec1/screenshots/0", ship["screenshots"].sole["url"]
    assert_no_match(/ada@/, response.body)
  end

  test "someone without a slack name never shows part of their email" do
    create_user("secretname", display_name_from_slack: nil)
    create_ship("rec1", email: "secretname@example.com")
    assert_nil api(:get, "/ships/rec1").dig("author", "display_name")
    assert_no_match(/secretname@/, response.body)
  end

  test "blank values are null" do
    create_ship("rec1", ysws: nil, code_url: nil, hours_spent: nil, approved_at: nil, description: "")
    ship = api(:get, "/ships/rec1")
    assert_equal [ nil ], ship.values_at("name", "description", "program", "code_url", "canonical_code_url", "country", "hours", "approved_at").uniq
    assert_equal 0, ship["github_stars"]
  end

  test "pages through everything once in every order" do
    7.times { |i| create_ship("rec#{i}", approved_at: (Time.utc(2026, 12, 1 + i / 2) unless i > 4), hours_spent: (i / 3 unless i == 6), github_stars: (i % 2 unless i == 5)) }
    ShipFilter::RANGES.each_key do |sort|
      %w[asc desc].each do |order|
        ids, cursor = [], nil
        loop do
          ids += api(:get, "/ships?#{{ sort: sort, order: order, limit: 2, cursor: cursor }.compact.to_query}").pluck("id")
          break unless (cursor = response.parsed_body.dig("pagination", "next_cursor"))
        end
        assert_equal 7, ids.size, "#{sort} #{order}"
        assert_equal 7, ids.uniq.size, "#{sort} #{order}"
      end
    end
    assert_equal %w[rec4 rec3 rec2 rec1 rec0 rec6 rec5], api(:get, "/ships").pluck("id")
  end

  test "filters" do
    create_user
    create_ship("rec1", email: "ada@example.com", country: "US", playable_url: "https://x")
    create_ship("rec2", ysws: "Boba Drops", hours_spent: 10, code_url: "https://gitlab.com/x/y", approved_at: Time.utc(2026, 12, 5))
    create_ship("rec3", ysws: nil, github_username: "Grace", github_stars: 9)
    create_ship("rec4", deleted_at: Time.current)

    {
      "program=High Seas" => %w[rec1], "program=boba-drops,high-seas" => %w[rec1 rec2], "program=-Boba Drops" => %w[rec1 rec3], "country=us" => %w[rec1],
      "slack_id=uada" => %w[rec1], "slack_id=UNOBODY" => [], "github_username=GRACE" => %w[rec3], "code_host=gitlab.com" => %w[rec2],
      "hours[gte]=2.5&hours[lt]=10" => %w[rec1 rec3], "hours=10" => %w[rec2], "github_stars[gt]=5" => %w[rec3],
      "approved_at[gte]=2026-12-05" => %w[rec2], "approved_at[lt]=2026-12-05T00:00:00Z" => %w[rec1 rec3], "has_demo=true" => %w[rec1], "has_screenshot=true" => []
    }.each { |query, ids| assert_equal ids, api(:get, "/ships?#{query}").pluck("id").sort, query }
  end

  test "bad parameters are refused" do
    {
      "limt=5" => "limt", "limit=0" => "limit", "limit=101" => "limit", "limit=x" => "limit", "sort=email" => "sort", "order=up" => "order", "cursor=x" => "cursor",
      "cursor=W10" => "cursor", "hours[gte]=lots" => "hours", "hours[like]=1" => "hours", "hours=NaN" => "hours", "hours[gte][x]=1" => "hours", "github_stars=99999999999" => "github_stars",
      "approved_at[gte]=yesterday" => "approved_at", "program=" => "program", "program[]=x" => "program", "has_demo=1" => "has_demo", "country[a]=b" => "country"
    }.each do |query, param|
      api(:get, "/ships?#{query}", status: 400)
      assert_api_error "invalid_parameter", param
    end
    api(:get, "/ships?program=%00", status: 400)
    get "/api/v2/ships?program=%ff"
    assert_equal [ 400, "invalid_parameter" ], [ response.status, response.parsed_body.dig("error", "code") ]
  end

  test "a cursor only works with the sort it came from" do
    3.times { |i| create_ship("rec#{i}") }
    api(:get, "/ships?limit=1")
    cursor = response.parsed_body.dig("pagination", "next_cursor")
    api(:get, "/ships?sort=hours&cursor=#{cursor}", status: 400)
    assert_api_error "invalid_parameter", "cursor"
  end

  test "lookup finds every spelling" do
    create_ship("rec1", code_url: "https://github.com/Ada/Thing.git")
    create_ship("rec2", code_url: "http://www.github.com/ada/thing/tree/main/", ysws: "Other")
    create_ship("rec3", code_url: "https://github.com/ada/thing/blob/main/parts/a.step")
    create_ship("rec4", code_url: "https://github.com/ada/thing", deleted_at: Time.current)

    result = api(:get, "/ships/lookup?#{{ code_url: "github.com/ADA/thing/?tab=readme#top" }.to_query}")
    assert_equal [ true, "github.com/ada/thing", "2026-12-24T15:00:00Z" ], result.values_at("exists", "canonical_code_url", "synced_at")
    assert_equal %w[rec1 rec2], result["ships"].pluck("id").sort
    assert_equal %w[rec3], result["related"].pluck("id")

    result = api(:get, "/ships/lookup?code_url=https://github.com/ada/other")
    assert_equal [ false, [], [] ], result.values_at("exists", "ships", "related")

    api(:get, "/ships/lookup", status: 400)
    api(:get, "/ships/lookup?code_url=nope", status: 400)
  end

  test "batch lookup keeps the order and needs a key" do
    create_ship("rec1", code_url: "https://github.com/ada/thing")
    urls = %w[https://github.com/x/y https://github.com/ada/thing]
    api(:post, "/ships/lookup", { code_urls: urls }, status: 401)
    key = create_key(create_user)
    assert_equal [ false, true ], api(:post, "/ships/lookup", { code_urls: urls }, key: key).pluck("exists")
    [ [], "x", [ 1 ], [ "nope" ], urls * 51 ].each { |bad| api(:post, "/ships/lookup", { code_urls: bad }, key: key, status: 400) }
  end

  test "batch lookup matches single lookups without a query per URL" do
    create_ship("rec1", code_url: "https://github.com/ada/thing", approved_at: 2.days.ago)
    create_ship("rec2", code_url: "https://github.com/ada/thing", approved_at: 1.day.ago)
    create_ship("rec3", code_url: "https://github.com/ada/thing", approved_at: nil)
    create_ship("rec4", code_url: "https://github.com/ada/thing/blob/main/a.step")
    create_ship("rec5", code_url: "https://example.com/o'brien?")
    urls = %w[https://github.com/ada/thing https://github.com/ada/thing/blob/main/a.step https://example.com/o'brien? https://github.com/x/y https://github.com/ada/thing]
    key = create_key(create_user)

    results = api(:post, "/ships/lookup", { code_urls: urls }, key: key)
    assert_equal urls.map { |url| api(:get, "/ships/lookup?#{{ code_url: url }.to_query}") }, results
    assert_equal %w[rec2 rec1 rec3], results.first["ships"].pluck("id")
    assert_equal %w[rec4], results.first["related"].pluck("id")
    assert_equal %w[rec2 rec1 rec3], results.second["related"].pluck("id")

    assert_queries_match(/FROM "ysws_project_entries"/, count: 2) do
      api(:post, "/ships/lookup", { code_urls: urls * 20 }, key: key)
    end
  end

  test "changes" do
    kept, gone = create_ship("rec1"), create_ship("rec2")
    changes = api(:get, "/ships/changes?limit=1")
    assert_equal [ [ "upsert", "rec1" ] ], changes.map { |change| change.values_at("type", "id") }
    assert response.parsed_body.dig("pagination", "has_more")

    gone.update!(deleted_at: Time.current)
    changes = api(:get, "/ships/changes?cursor=#{response.parsed_body.dig("pagination", "next_cursor")}")
    assert_equal [ [ "remove", "rec2" ] ], changes.map { |change| change.values_at("type", "id") }

    cursor = response.parsed_body.dig("pagination", "next_cursor")
    assert_empty api(:get, "/ships/changes?cursor=#{cursor}")
    assert_equal cursor, response.parsed_body.dig("pagination", "next_cursor")

    YswsProjectEntry.where(id: kept).update_all("changed_at = CURRENT_TIMESTAMP, change_seq = #{ShipSync::NEXT_SEQ}")
    assert_empty api(:get, "/ships/changes?cursor=#{cursor}"), "the last minute is held back"
    kept.update_columns(changed_at: 2.minutes.ago)
    assert_equal %w[rec1], api(:get, "/ships/changes?cursor=#{cursor}").pluck("id")
    api(:get, "/ships/changes?cursor=-1", status: 400)
  end

  test "export" do
    create_ship("rec1")
    with_cache do
      api(:get, "/exports/ships.ndjson.gz", status: 503)
      ShipsExport.refresh
      get "/api/v2/exports/ships.ndjson.gz"
      assert_response :success
      assert_equal YswsProjectEntry.sole.change_seq.to_s, response.headers["X-Changes-Cursor"]
      line = ActiveSupport::Gzip.decompress(response.body).lines.sole
      assert_equal api(:get, "/ships/rec1"), JSON.parse(line)
    end
  end

  test "screenshots only redirect to airtable" do
    create_ship("rec1")
    files = [ { "url" => "https://v5.airtableusercontent.com/a", "thumbnails" => { "small" => { "url" => "https://v5.airtableusercontent.com/s" } } },
              { "url" => "https://evilairtable.com/b" } ]
    with_memory_cache do
      requests = with_airtable([ 200, { records: [ { id: "rec1", fields: { "Screenshot" => files } } ] } ]) do
        get "/api/v2/ships/rec1/screenshots/0"
        assert_redirected_to "https://v5.airtableusercontent.com/a"
        get "/api/v2/ships/rec1/screenshots/0?size=small"
        assert_redirected_to "https://v5.airtableusercontent.com/s"
        get "/api/v1/screenshots/rec1?size=small"
        assert_redirected_to "https://v5.airtableusercontent.com/s"
        get "/api/v1/screenshots/rec1"
        assert_redirected_to "https://v5.airtableusercontent.com/a"
        %w[1 2].each { |index| api(:get, "/ships/rec1/screenshots/#{index}", status: 404) }
        api(:get, "/ships/rec1/screenshots/0?size=huge", status: 400)
      end
      assert_equal 1, requests.size
    end
  end

  test "one airtable request loads all of an owner's screenshots" do
    %w[rec1 rec2].each { |id| create_ship(id, email: "ada@example.com", screenshot_url: "https://x/1") }
    create_ship("rec3", email: "eve@example.com", screenshot_url: "https://x/1")
    records = %w[rec1 rec2].map { |id| { id: id, fields: { "Screenshot" => [ { url: "https://v5.airtableusercontent.com/#{id}" } ] } } }
    with_memory_cache do
      requests = with_airtable([ 200, { records: records } ]) do
        %w[rec1 rec2].each do |id|
          get "/api/v1/screenshots/#{id}?size=large"
          assert_redirected_to "https://v5.airtableusercontent.com/#{id}"
        end
      end
      assert_equal "OR(RECORD_ID()='rec1',RECORD_ID()='rec2')", URI.decode_www_form(requests.sole.query).to_h["filterByFormula"]
    end
  end

  test "a screenshot is missing while airtable is down" do
    create_ship("rec1")
    with_memory_cache { with_airtable([ 500, {} ]) { get "/api/v1/screenshots/rec1" } }
    assert_response :not_found
  end

  test "mentions are only for the owner" do
    create_ship("rec1", email: "ada@example.com")
    api(:get, "/ships/rec1/mentions", status: 401)
    api(:get, "/ships/rec1/mentions", key: create_key(create_user("eve")), status: 403)

    with_memory_cache do
      key = create_key(create_user)
      assert_enqueued_with(job: LoadMentionsJob) { api(:get, "/ships/rec1/mentions", key: key, status: 503) }
      assert_api_error "unavailable"
      assert_equal "5", response.headers["Retry-After"]

      load_mentions([ { "Source" => "HN", "URL" => "https://x", "Engagement Count" => 3 } ])
      assert_equal [ "HN", 3, nil ], api(:get, "/ships/rec1/mentions", key: key).sole.values_at("source", "engagement_count", "date")
    end
  end

  test "nothing is served before the first sync" do
    SyncState.delete_all
    create_ship("rec1")
    %w[/ships /ships/lookup?code_url=https://github.com/ada/rec1 /ships/changes /search?q=x /programs /stats /fines].each do |path|
      api(:get, path, status: 503)
      assert_api_error "unavailable"
    end
    assert_equal false, api(:get, "/status")["ready"]
  end

  private

  def with_cache
    original, Rails.cache = Rails.cache, ActiveSupport::Cache::MemoryStore.new
    yield
  ensure
    Rails.cache = original
  end
end
