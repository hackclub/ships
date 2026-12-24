# Syncs approved projects from Airtable to the database, one page at a time.
class AirtableJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "sync", duration: 1.hour, on_conflict: :discard

  SLOW_INTERVAL = 12.hours
  CACHE_KEY = "airtable_job:last_run"

  def perform
    if should_skip_run?
      Rails.logger.info "[AirtableJob] Skipping sync (slow_down_sync_job enabled, last run was < #{SLOW_INTERVAL.inspect} ago)"
      return
    end

    started_at = Time.current.floor(6)
    synced = 0
    HackclubAirtable.each_page(ShipSync::TABLE, fields: ShipSync::FIELDS) { |records| synced += ShipSync.upsert(records, at: started_at) }

    deleted = synced.zero? ? 0 : ShipSync.remove_missing(since: started_at)
    Rails.logger.info "[AirtableJob] Sync complete. Synced: #{synced}, Soft-deleted: #{deleted}"

    Rails.cache.write(CACHE_KEY, Time.current)
    SyncState.finish("full", started_at) unless synced.zero?
    RefreshShipStatsJob.perform_later
    RefreshYswsEntriesExportJob.perform_later
    ShipEventsJob.set(wait: ShipEventsJob::DELAY).perform_later
    ViralNotificationJob.perform_later
    FetchSlackDisplayNamesJob.perform_later
  end

  private

  def should_skip_run?
    return false unless Flipper.enabled?(:slow_down_sync_job)

    last_run = Rails.cache.read(CACHE_KEY)
    last_run.present? && last_run.after?(SLOW_INTERVAL.ago)
  end
end
