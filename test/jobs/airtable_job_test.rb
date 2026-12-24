require "test_helper"
require "airtable_test_helper"

class AirtableJobTest < ActiveJob::TestCase
  include AirtableTestHelper

  self.fixture_table_names = []

  setup do
    @kept = YswsProjectEntry.create!(airtable_id: "rec1", ysws: "Old", github_stars: 9, elo_rating: 1700, updated_at: 1.day.ago)
    @gone = YswsProjectEntry.create!(airtable_id: "rec2", updated_at: 1.day.ago)
    @back = YswsProjectEntry.create!(airtable_id: "rec3", deleted_at: 1.day.ago, updated_at: 1.day.ago)
  end

  test "syncs every page and soft-deletes what is missing" do
    requests = with_airtable(
      [ 200, { records: [ record("rec1", "YSWS Name - Lookup" => [ "New" ], "Hours Spent" => 4, "Override Hours Spent" => 4) ], offset: "next" } ],
      [ 200, { records: [ record("rec3"), record("rec4", "Hours Spent" => [ 1.5 ], "Description" => " a\u0000b ", "Screenshot" => [ { url: "https://x/1" } ]) ] } ]
    ) { AirtableJob.perform_now }

    assert_includes requests.last.query, "offset=next"
    @kept.reload
    assert_equal [ "New", 4, 4, 9, 1700.0 ], [ @kept.ysws, @kept.hours_spent, @kept.hours_spent_actual, @kept.github_stars, @kept.elo_rating ]
    assert @gone.reload.deleted_at
    assert_nil @back.reload.deleted_at
    created = YswsProjectEntry.find_by!(airtable_id: "rec4")
    assert_equal [ "ab", "https://x/1", 1.5, nil ], [ created.description, created.screenshot_url, created.hours_spent, created.hours_spent_actual ]
    assert_enqueued_with(job: RefreshYswsEntriesExportJob)
    assert_enqueued_with(job: RefreshShipStatsJob)
  end

  test "deletes nothing when a page fails" do
    with_airtable([ 200, { records: [ record("rec1") ], offset: "next" } ], [ 422, {} ]) do
      assert_raises(HackclubAirtable::Error) { AirtableJob.new.perform }
    end
    assert_nil @gone.reload.deleted_at
  end

  test "deletes nothing when airtable is empty" do
    with_airtable([ 200, { records: [] } ]) { AirtableJob.perform_now }
    assert_nil @gone.reload.deleted_at
  end

  private

  def record(id, fields = {})
    { id: id, fields: fields }
  end
end
