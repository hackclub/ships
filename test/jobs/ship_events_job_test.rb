require "test_helper"
require "api_v2_test_helper"
require "airtable_test_helper"
require "webhook_test_helper"

class ShipEventsJobTest < ActiveJob::TestCase
  include ApiV2TestHelper
  include AirtableTestHelper
  include WebhookTestHelper

  setup do
    @ada, @eve = create_user, create_user("eve")
    @mine = @ada.webhooks.create!(slack_dm: true, events: Webhook::EVENTS)
    @all = with_dns("1.1.1.1") { @eve.webhooks.create!(url: "https://example.com", scope: "all", events: Webhook::EVENTS) }
    @other = with_dns("1.1.1.1") { @eve.webhooks.create!(url: "https://example.com", scope: "all", events: %w[ship.approved], program_slug: "other") }
    create_ship("rec0", email: "ada@example.com")
    ShipEventsJob.perform_now
  end

  test "existing ships send nothing" do
    assert_empty WebhookDelivery.all
    ShipEventsJob.perform_now
    assert_empty WebhookDelivery.all
  end

  test "starting over after a failure doesn't announce old ships" do
    SyncState.find_by!(name: "events").update!(cursor: nil)
    YswsProjectEntry.update_all(announced: false)
    original = YswsProjectEntry.method(:active)
    YswsProjectEntry.define_singleton_method(:active) { raise ActiveRecord::Deadlocked }
    assert_enqueued_with(job: ShipEventsJob) { ShipEventsJob.perform_now }
    assert_nil SyncState.find_by!(name: "events").cursor
    YswsProjectEntry.define_singleton_method(:active, original)

    ShipEventsJob.perform_now
    assert YswsProjectEntry.sole.announced
    change(YswsProjectEntry.sole, "description = 'new'")
    assert_equal [ "ship.updated" ], new_deliveries.map(&:last).uniq
  ensure
    YswsProjectEntry.define_singleton_method(:active, original)
  end

  test "approved, updated and removed" do
    ship = create_ship("rec1", email: "ada@example.com")
    assert_equal [ [ @mine.id, "ship.approved" ], [ @all.id, "ship.approved" ] ], new_deliveries
    change(ship, "description = 'new'")
    assert_equal [ [ @mine.id, "ship.updated" ], [ @all.id, "ship.updated" ] ], new_deliveries
    assert_equal "new", @mine.deliveries.last.payload.dig("data", "ship", "description")
    change(ship, "deleted_at = now()")
    assert_equal [ [ @mine.id, "ship.removed" ], [ @all.id, "ship.removed" ] ], new_deliveries
    assert_equal({ "id" => "rec1" }, @all.deliveries.last.payload.dig("data", "ship"))
    assert_empty new_deliveries

    create_ship("rec2", ysws: "Other")
    assert_equal [ [ @all.id, "ship.approved" ], [ @other.id, "ship.approved" ] ], new_deliveries
  end

  test "a sync only counts real changes" do
    page = ->(description) { [ 200, { records: [ { id: "rec7", fields: { "YSWS Name - Lookup" => [ "Pixl" ], "Code URL" => "https://github.com/a/b", "Description" => description,
      "Screenshot" => [ { id: "att1", url: "https://x/#{SecureRandom.hex}", width: 1, height: 2 } ] } } ] } ] }
    sync = lambda do |description|
      with_airtable(page.(description)) { RecentShipsJob.perform_now }
      YswsProjectEntry.find_by!(airtable_id: "rec7").slice(:change_seq, :changed_at, :description, :github_login, :program_slug, :synced_at)
    end

    first = sync.("one")
    assert_equal [ "a", "pixl" ], first.values_at(:github_login, :program_slug)
    same = sync.("one")
    assert_equal first.except(:synced_at), same.except(:synced_at)
    assert_operator same[:synced_at], :>, first[:synced_at]
    cleared = sync.(nil)
    assert_nil cleared[:description]
    assert_operator cleared[:change_seq], :>, first[:change_seq]
    assert_nil YswsProjectEntry.find_by!(airtable_id: "rec0").deleted_at
  end

  test "a new slack name shows up in the change feed" do
    before = YswsProjectEntry.sole.change_seq
    @ada.update!(display_name_from_slack: "Ada L")
    assert_operator YswsProjectEntry.sole.change_seq, :>, before
  end

  private

  def change(ship, sql)
    YswsProjectEntry.where(id: ship).update_all("#{sql}, change_seq = #{ShipSync::NEXT_SEQ}, changed_at = now() - INTERVAL '5 minutes'")
  end

  def new_deliveries
    last = WebhookDelivery.maximum(:id) || 0
    ShipEventsJob.perform_now
    WebhookDelivery.where("id > ?", last).order(:id).pluck(:webhook_id, :event)
  end
end
