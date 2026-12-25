require "test_helper"
require "api_v2_test_helper"

class Api::V2::DiscoveryTest < ActionDispatch::IntegrationTest
  include ApiV2TestHelper

  setup do
    create_user
    create_ship("rec1", code_url: "https://github.com/ada/weather_station", description: "Measures rain on the roof", email: "ada@example.com", country: "US", github_stars: 4)
    create_ship("rec2", code_url: "https://github.com/grace/compiler", ysws: "Boba Drops", description: "Turns words into code", country: "Canada", approved_at: Time.utc(2026, 11, 3))
    create_ship("rec3", code_url: "https://github.com/ada/gone", deleted_at: Time.current)
  end

  test "search" do
    {
      "weather" => %w[rec1], "station" => %w[rec1], "raining roofs" => %w[rec1], "wether_station" => %w[rec1], "compilr" => %w[rec2], "boba" => %w[rec2], "grace" => %w[rec2],
      "user:grace" => %w[rec2], "slack:UADA weather" => %w[rec1], "slack:UADA compiler" => [], "gone" => [], "\"rain on the roof\"" => %w[rec1], "%" => [], "' OR 1=1 --" => []
    }.each { |query, ids| assert_equal ids, api(:get, "/search?#{{ q: query }.to_query}").pluck("id"), query }

    assert_equal 1, response.parsed_body["pagination"]["page"]
    api(:get, "/search?q=weather&program=boba-drops")
    assert_equal 0, response.parsed_body.dig("pagination", "total")
    assert_empty api(:get, "/search?q=weather&page=2")
    assert_equal 1, response.parsed_body.dig("pagination", "total")
    api(:get, "/search", status: 400)
    api(:get, "/search?q=x&page=0", status: 400)
  end

  test "autocomplete" do
    assert_equal [ %w[program high-seas] ], api(:get, "/autocomplete?type=program&q=hig").map { |item| item.values_at("type", "value") }
    assert_equal [ %w[github_username ada], %w[slack_id UADA] ], api(:get, "/autocomplete?type=user&q=AD").map { |item| item.values_at("type", "value") }.sort
    assert_equal %w[github.com/ada/weather_station], api(:get, "/autocomplete?type=project&q=weather_").pluck("value")
    assert_empty api(:get, "/autocomplete?type=project&q=%25")
    api(:get, "/autocomplete?q=x", status: 400)
  end

  test "users" do
    user = api(:get, "/users/UADA")
    assert_equal [ "UADA", "Ada", false, [ "ada" ] ], user.values_at("slack_id", "display_name", "ambiguous", "github_usernames")
    assert_equal({ "ships" => 1, "hours" => 2.5, "github_stars" => 4 }, user["totals"])
    assert_equal user, api(:get, "/users/lookup?github_username=ADA")
    assert_equal %w[rec1], api(:get, "/users/UADA/ships").pluck("id")
    assert_nil api(:get, "/users/lookup?github_username=grace")["slack_id"]

    create_user("eve")
    create_ship("rec4", code_url: "https://github.com/ada/shared", email: "eve@example.com")
    shared = api(:get, "/users/lookup?github_username=ada")
    assert_equal [ nil, true, 2 ], [ shared["slack_id"], shared["ambiguous"], shared["slack_accounts"].size ]
  end

  test "users who never shipped aren't revealed" do
    create_user("lurker")
    api(:get, "/users/ULURKER", status: 404)
    api(:get, "/users/UNOBODY", status: 404)
  end

  test "programs and stats" do
    create_ship("rec5", ysws: "high seas", email: "ADA@example.com")
    assert_equal [ [ "high-seas", 2 ], [ "boba-drops", 1 ] ], api(:get, "/programs").map { |program| program.values_at("id", "ships") }
    assert_equal [ [ "US", 1 ] ], api(:get, "/programs/high-seas")["countries"].map { |country| country.values_at("code", "ships") }
    api(:get, "/programs/nope", status: 404)

    totals = api(:get, "/stats")["totals"]
    assert_equal({ "ships" => 3, "hours" => 7.5, "github_stars" => 4, "shippers" => 1, "programs" => 2, "countries" => 2 }, totals)
    assert_equal [ [ "2026-11-01", 1 ], [ "2026-12-01", 2 ] ], api(:get, "/stats/timeseries").map { |period| period.values_at("period", "ships") }
    assert_equal [ "2026-11-02" ], api(:get, "/stats/timeseries?interval=week&program=Boba Drops").pluck("period")
    api(:get, "/stats/timeseries?interval=year", status: 400)
    api(:get, "/stats/timeseries?program=nope", status: 404)
    assert_equal [ true, 3 ], api(:get, "/status").values_at("ready", "ships")
  end

  test "stats are ready before anyone asks" do
    original, Rails.cache = Rails.cache, ActiveSupport::Cache::MemoryStore.new
    RefreshShipStatsJob.perform_now
    assert_queries_match(/ysws_project_entries/, count: 0) { %w[/stats /programs /stats/timeseries /status].each { |path| api(:get, path) } }

    create_ship("rec9")
    assert_equal 2, api(:get, "/status")["ships"]
    RefreshShipStatsJob.perform_now
    assert_equal [ 3, 3 ], [ api(:get, "/status")["ships"], api(:get, "/stats")["totals"]["ships"] ]
  ensure
    Rails.cache = original
  end

  test "fines" do
    Fine.create!(transaction_id: "txn_1", amount_cents: 1000, memo: "Transfer from YSWS - High Seas", date: Time.current.utc.to_date, program_slug: "high-seas", program_name: "High Seas")
    Fine.create!(transaction_id: "txn_2", amount_cents: -500, memo: "Transfer from Fines to someone", date: Date.new(2026, 1, 1))
    fines = api(:get, "/fines")
    assert_equal %w[txn_1 txn_2], fines.pluck("id")
    assert_equal %w[rec3], fines.first["possible_ships"].pluck("id")
    assert_equal [ nil, [] ], fines.last.values_at("program", "possible_ships")
    assert_equal %w[txn_2], api(:get, "/fines?date[lt]=2026-02-01").pluck("id")
    assert_equal %w[txn_1], api(:get, "/fines?program=High Seas").pluck("id")
    api(:get, "/fines?limit=1")
    assert_equal %w[txn_2], api(:get, "/fines?cursor=#{response.parsed_body.dig("pagination", "next_cursor")}").pluck("id")
    api(:get, "/fines?date=soon", status: 400)
  end
end
