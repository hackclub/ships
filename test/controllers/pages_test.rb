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

  test "public pages" do
    [ root_path, stats_path, docs_path ].each do |path|
      get path
      assert_response :success, path
      assert_select "a", "Sign in with Hack Club"
      assert_select "button", { text: "Log out", count: 0 }
    end
  end

  test "signed in pages" do
    user = User.create!(email: "a@example.com", uid: "1", provider: "test", admin: true)
    sign_in user
    YswsProjectEntry.last.update!(email: user.email, demo_url: "javascript:alert(1)")
    2.times { |i| YswsProjectEntry.create!(airtable_id: "other#{i}", ysws: "Other", email: "b@example.com", playable_url: "javascript:alert(1)", elo_matches_count: 5, ratings_count: 3, ratings_median: 9) }

    [ dash_path, vote_path, vote_leaderboard_path, docs_path, admin_path, admin_users_path ].each do |path|
      get path
      assert_response :success, path
      assert_select "button", "Log out"
      assert_no_match(/href="javascript:/, response.body)
    end

    get dash_path
    assert_select ".project h2", "b"
    assert_select ".project-image svg.flag", 1
  end

  private

  def sign_in(user)
    key = Rails.application.config.session_options[:key]
    jar = ActionDispatch::Request.new(Rails.application.env_config.dup).cookie_jar
    jar.encrypted[key] = { value: { "session_id" => SecureRandom.hex(16), "user_id" => user.id } }
    cookies[key] = jar[key]
  end
end
