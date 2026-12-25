# Picks up newly approved ships between full syncs. Never removes anything.
class RecentShipsJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "recent", duration: 10.minutes, on_conflict: :discard

  LIMIT = 500
  NEWEST = { "sort[0][field]" => "Approved At", "sort[0][direction]" => "desc", "maxRecords" => LIMIT }.freeze

  def perform
    started_at = Time.current.floor(6)
    HackclubAirtable.each_page(ShipSync::TABLE, fields: ShipSync::FIELDS, params: NEWEST) { |records| ShipSync.upsert(records, at: started_at) }
    SyncState.finish("recent", started_at)
    RefreshShipStatsJob.perform_later
    RefreshPageDataJob.perform_later
    ShipEventsJob.set(wait: ShipEventsJob::DELAY).perform_later
  end
end
