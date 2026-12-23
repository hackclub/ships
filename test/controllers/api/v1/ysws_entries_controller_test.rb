require "test_helper"

class Api::V1::YswsEntriesControllerTest < ActionDispatch::IntegrationTest
  include ActiveJob::TestHelper

  # webhook_subscriptions.yml references user fixtures that don't exist
  self.fixture_table_names = []

  setup do
    @original_cache = Rails.cache
    Rails.cache = ActiveSupport::Cache::MemoryStore.new
    User.create!(provider: "test", uid: "1", email: "a@example.com", slack_id: "U1", display_name_from_slack: "Ada")
    YswsProjectEntry.create!(airtable_id: "rec1", ysws: "Ships", approved_at: 1.day.ago, email: "a@example.com",
                             hours_spent: 2.6, description: "caf\u00e9 <b>", github_stars: 3)
    YswsProjectEntry.create!(airtable_id: "rec2", ysws: "Boba Drops", approved_at: 1.year.ago)
    YswsProjectEntry.create!(airtable_id: "rec3", ysws: "Ships", approved_at: 1.day.ago, deleted_at: Time.current)
  end

  teardown { Rails.cache = @original_cache }

  test "recent entries build on demand" do
    entries = fetch_entries
    assert_equal [ "rec1" ], entries.pluck("id")
    assert_equal({ "display_name" => "Ada", "slack_id" => "U1", "hours" => 3, "github_stars" => 3,
                   "description" => "caf\u00e9 <b>", "code_url" => "null" },
                 entries.first.slice("display_name", "slack_id", "hours", "github_stars", "description", "code_url"))
  end

  test "all entries are unavailable until the job has run" do
    assert_enqueued_with(job: RefreshYswsEntriesExportJob) { get "/api/v1/ysws_entries?all=true" }
    assert_response :service_unavailable

    RefreshYswsEntriesExportJob.perform_now
    assert_equal %w[rec1 rec2], fetch_entries(all: true).pluck("id").sort
    assert_equal %w[rec1], fetch_entries(all: true, boba: false).pluck("id")
  end

  test "sends gzip only to clients that accept it" do
    get "/api/v1/ysws_entries", headers: { "Accept-Encoding" => "gzip, br" }
    assert_equal "gzip", response.headers["Content-Encoding"]
    assert_equal "rec1", JSON.parse(ActiveSupport::Gzip.decompress(response.body)).first["id"]

    get "/api/v1/ysws_entries", headers: { "Accept-Encoding" => "gzip;q=0" }
    assert_nil response.headers["Content-Encoding"]
    assert_equal "rec1", response.parsed_body.first["id"]
  end

  test "no entries is an empty array" do
    YswsProjectEntry.delete_all
    assert_equal [], fetch_entries
  end

  private

  def fetch_entries(params = {})
    get "/api/v1/ysws_entries", params: params, headers: { "Accept-Encoding" => "identity" }
    assert_response :success
    response.parsed_body
  end
end
