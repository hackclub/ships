require "test_helper"
require "sign_in_test_helper"
require "mentions_test_helper"

class PagesTest < ActionDispatch::IntegrationTest
  include SignInTestHelper
  include ActiveJob::TestHelper
  include MentionsTestHelper

  self.fixture_table_names = []

  setup do
    YswsProjectEntry.create!(airtable_id: "rec1", ysws: "Ships", approved_at: 1.day.ago, hours_spent: 3, github_stars: 6,
                             country: "US", code_url: "https://github.com/a/b.git", description: "x" * 200, screenshot_url: "https://x/1")
  end

  test "globe data" do
    get "/globe.json", headers: { "Accept-Encoding" => "identity" }
    assert_equal response.body.bytesize.to_s, response.headers["X-Full-Length"]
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
    [ root_path, stats_path, docs_v1_path ].each do |path|
      get path
      assert_response :success, path
      assert_select "a", "Sign in here"
      assert_select "button", { text: "Log out", count: 0 }
    end
  end

  test "homepage identity tags" do
    get root_path
    assert_select "html[lang=en]"
    assert_select "head link[rel=canonical][href='https://ships.hackclub.com/']", 1
    assert_select "head meta[property='og:type'][content=website]", 1
    assert_select "head meta[name=description][property='og:description'][content='🚢 1 Ship, visualised']", 1
    image = css_select("head meta[property='og:image']").sole["content"]
    icons = css_select("link[rel=icon], link[rel=apple-touch-icon]").pluck("href")
    [ URI(image).path, *icons ].each { |path| assert_path_exists Rails.public_path.join(path.delete_prefix("/")) }

    get stats_path
    assert_select "link[rel=canonical]", 0
  end

  test "only the homepage has the ship search" do
    get root_path
    assert_select ".topbar form#ship-search[hidden] input[role=combobox][aria-controls=ship-results]", 1

    get stats_path
    assert_select "#ship-search", 0
  end

  test "missing assets are never cached" do
    get "/vite/assets/gone-1.css"
    assert_response :not_found
    assert_equal "no-store", response.headers["Cache-Control"]
  end

  test "api docs" do
    get docs_path
    assert_response :success
    assert_select "main#api-docs"
    assert_select "script[src*=api_docs]"
    assert_select "a[href=?]", api_keys_path
  end

  test "signed in pages" do
    user = User.create!(email: "a@example.com", uid: "1", provider: "test", admin: true)
    sign_in user
    YswsProjectEntry.last.update!(email: user.email, demo_url: "javascript:alert(1)")
    2.times { |i| YswsProjectEntry.create!(airtable_id: "other#{i}", ysws: "Other", email: "b@example.com", playable_url: "javascript:alert(1)", elo_matches_count: 5, ratings_count: 3, ratings_median: 9) }

    [ dash_path, vote_path, vote_leaderboard_path, api_keys_path, docs_v1_path, admin_path, admin_users_path ].each do |path|
      get path
      assert_response :success, path
      assert_select "button", "Log out"
      assert_no_match(/href="javascript:/, response.body)
    end

    get dash_path
    assert_select ".project h2", "b"
    assert_select ".project-image svg.flag", 1
  end

  test "mentions load in the background" do
    user = User.create!(email: "a@example.com", uid: "1", provider: "test")
    entry = YswsProjectEntry.last
    path = fetch_virality_path(entry)
    sign_in user
    get path
    assert_response :forbidden

    entry.update!(email: user.email)
    with_memory_cache do
      assert_enqueued_with(job: LoadMentionsJob) { get path }
      assert_select "[data-controller=reload]", 1

      load_mentions(Array.new(101) { |i| { "Headline" => "Post #{i}", "URL" => "https://x/#{i}", "Engagement Count" => i } })
      assert_no_enqueued_jobs(only: LoadMentionsJob) { get path }
      assert_select "[data-controller=reload]", 0
      assert_select ".mentions li", 100
      assert_select ".mentions h3", { text: "Post 100", count: 1 }

      get path, params: { refresh: true }
      assert_redirected_to path
      follow_redirect!
      assert_select "[data-controller=reload]", 1

      assert_raises(HackclubAirtable::Error) { with_airtable([ 403, {} ]) { LoadMentionsJob.perform_now(entry) } }
      get path
      assert_select "[role=alert]", /could not be loaded/
    end
  end

  test "public pages read what the job prebuilt" do
    with_memory_cache do
      RefreshPageDataJob.perform_now
      YswsProjectEntry.last.update!(github_stars: 7)
      queries = []
      callback = ->(*, payload) { queries << payload[:sql] if payload[:sql].include?("ysws_project_entries") }
      ActiveSupport::Notifications.subscribed(callback, "sql.active_record") do
        [ root_path, stats_path, "/globe.json", "/api/v1/stats", "/api/v1/ysws_entries" ].each do |path|
          get path
          assert_response :success, path
        end
      end
      assert_empty queries
    end
  end

  test "a matchup is two active projects of other people" do
    user = User.create!(email: "a@example.com", uid: "1", provider: "test")
    YswsProjectEntry.last.update!(email: user.email)
    { "other1" => {}, "other2" => {}, "gone" => { deleted_at: Time.current }, "boba" => { ysws: "Boba Drops" } }.each do |id, attributes|
      YswsProjectEntry.create!(airtable_id: id, ysws: "Ships", email: "b@example.com", **attributes)
    end
    5.times { assert_equal %w[other1 other2], YswsProjectEntry.matchup_for(user).map(&:airtable_id).sort }
  end

  test "an admin can view as someone from the list" do
    sign_in User.create!(email: "a@example.com", uid: "1", provider: "test", admin: true)
    ActionController::Base.allow_forgery_protection = true
    get admin_users_path
    token = css_select("form#view-as input[name=authenticity_token]").sole["value"]
    post css_select("button[form=view-as]").first["formaction"], params: { authenticity_token: token }
    assert_redirected_to dash_path
    follow_redirect!
    assert_select ".viewing-as", /a@example.com|a/
  ensure
    ActionController::Base.allow_forgery_protection = false
  end
end
