# Syncs approved projects from Airtable to the database, one page at a time.
class AirtableJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "sync", duration: 1.hour, on_conflict: :discard

  SLOW_INTERVAL = 12.hours
  CACHE_KEY = "airtable_job:last_run"
  FIELDS = [
    "YSWS Name - Lookup", "Email", "Approved At", "Playable URL", "Code URL", "Description", "Hours Spent",
    "Override Hours Spent", "Archive - Live URL", "Archive - Code URL", "Country", "GitHub Username",
    "Repo - Star Count", "Screenshot"
  ].freeze
  SYNCED_COLUMNS = %i[
    ysws email approved_at playable_url code_url description hours_spent hours_spent_actual
    archived_demo archived_repo country github_username github_stars screenshot_url
  ].freeze
  # blank airtable fields keep the value we already have
  ON_DUPLICATE = Arel.sql(
    (SYNCED_COLUMNS.map { |column| "#{column} = COALESCE(excluded.#{column}, ysws_project_entries.#{column})" } +
      [ "deleted_at = NULL", "updated_at = excluded.updated_at" ]).join(", ")
  )

  def perform
    if should_skip_run?
      Rails.logger.info "[AirtableJob] Skipping sync (slow_down_sync_job enabled, last run was < #{SLOW_INTERVAL.inspect} ago)"
      return
    end

    started_at = Time.current.floor(6)
    synced = 0

    HackclubAirtable.each_page("Approved Projects", fields: FIELDS) do |records|
      rows = records.map { |record| map_record(record).merge(created_at: started_at, updated_at: started_at) }
      next if rows.empty?

      YswsProjectEntry.upsert_all(rows, unique_by: :airtable_id, on_duplicate: ON_DUPLICATE, record_timestamps: false)
      synced += rows.size
    end

    deleted = synced.zero? ? 0 : YswsProjectEntry.active.where(updated_at: ...started_at).update_all(deleted_at: Time.current)
    Rails.logger.info "[AirtableJob] Sync complete. Synced: #{synced}, Soft-deleted: #{deleted}"

    Rails.cache.write(CACHE_KEY, Time.current)
    RefreshYswsEntriesExportJob.perform_later
    ViralNotificationJob.perform_later
    FetchSlackDisplayNamesJob.perform_later
  end

  private

  def should_skip_run?
    return false unless Flipper.enabled?(:slow_down_sync_job)

    last_run = Rails.cache.read(CACHE_KEY)
    last_run.present? && last_run.after?(SLOW_INTERVAL.ago)
  end

  def map_record(record)
    fields = record["fields"]

    {
      airtable_id: record["id"],
      ysws: Array(fields["YSWS Name - Lookup"]).first,
      email: fields["Email"],
      approved_at: fields["Approved At"],
      playable_url: fields["Playable URL"],
      code_url: fields["Code URL"],
      description: fields["Description"].to_s.strip.presence,
      hours_spent: fields["Override Hours Spent"].presence || fields["Hours Spent"].presence,
      hours_spent_actual: fields["Override Hours Spent"],
      archived_demo: fields["Archive - Live URL"],
      archived_repo: fields["Archive - Code URL"],
      country: fields["Country"],
      github_username: fields["GitHub Username"],
      github_stars: fields["Repo - Star Count"]&.to_i,
      screenshot_url: HackclubAirtable.screenshot_url(record)
    }.transform_values { |value| value.is_a?(String) ? value.delete("\x00") : value }
  end
end
