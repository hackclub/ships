require "test_helper"

class PagesTest < ActionDispatch::IntegrationTest
  self.fixture_table_names = []

  setup do
    YswsProjectEntry.create!(airtable_id: "rec1", ysws: "Ships", approved_at: 1.day.ago, hours_spent: 3, github_stars: 6,
                             country: "US", code_url: "https://github.com/a/b.git", description: "x" * 200, screenshot_url: "https://x/1")
  end

  test "globe data" do
    get "/globe.json", headers: { "Accept-Encoding" => "identity" }
    ship = response.parsed_body.sole
    assert_equal [ "rec1", 3, true, 100 ], [ ship["id"], ship["hours"], ship["screenshot"], ship["description"].length ]
    assert_not ship.key?("demo_url")
  end

  test "stats api" do
    get "/api/v1/stats"
    stats = response.parsed_body
    assert_equal [ 1, 3, 6, 1 ], stats.values_at("total_projects", "total_hours", "total_stars", "viral_projects")
    assert_equal({ "United States" => 1 }, stats["projects_by_country"])
    assert_equal({ "name" => "b", "ysws" => "Ships", "code_url" => "https://github.com/a/b.git", "stars" => 6 }, stats["top_starred"].sole)
    assert_equal %w[name ysws code_url approved_at], stats["recent_projects"].sole.keys
  end
end
