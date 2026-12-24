# Writes pages of Airtable records to the database, noting which ships really changed.
class ShipSync
  TABLE = "Approved Projects".freeze
  FIELDS = [
    "YSWS Name - Lookup", "Email", "Approved At", "Playable URL", "Code URL", "Description", "Hours Spent",
    "Override Hours Spent", "Archive - Live URL", "Archive - Code URL", "Country", "GitHub Username",
    "Repo - Star Count", "Screenshot"
  ].freeze
  # airtable signs a new screenshot url on every fetch, so it can't tell us whether anything changed
  COMPARED_COLUMNS = %i[
    ysws email approved_at playable_url code_url description hours_spent hours_spent_actual archived_demo archived_repo
    country github_username github_stars screenshots canonical_code_url repo_key repo_name github_login program_slug country_code
  ].freeze
  NEXT_SEQ = "nextval('ysws_project_entries_change_seq_seq')".freeze

  def self.excluded(column)
    column == :github_stars ? "COALESCE(excluded.github_stars, ysws_project_entries.github_stars)" : "excluded.#{column}"
  end

  CHANGED = <<~SQL.squish.freeze
    (ysws_project_entries.deleted_at IS NOT NULL OR
      ROW(#{COMPARED_COLUMNS.map { |column| "ysws_project_entries.#{column}" }.join(", ")})
      IS DISTINCT FROM ROW(#{COMPARED_COLUMNS.map { |column| excluded(column) }.join(", ")}))
  SQL
  ON_DUPLICATE = Arel.sql([
    *COMPARED_COLUMNS.map { |column| "#{column} = #{excluded(column)}" },
    "screenshot_url = excluded.screenshot_url",
    "synced_at = excluded.synced_at",
    "deleted_at = NULL",
    "updated_at = CASE WHEN #{CHANGED} THEN excluded.updated_at ELSE ysws_project_entries.updated_at END",
    "changed_at = CASE WHEN #{CHANGED} THEN CURRENT_TIMESTAMP ELSE ysws_project_entries.changed_at END",
    "change_seq = CASE WHEN #{CHANGED} THEN #{NEXT_SEQ} ELSE ysws_project_entries.change_seq END"
  ].join(", "))

  class << self
    # @return [Integer] How many records were written.
    def upsert(records, at:)
      # one lock order for every sync, so two of them can't deadlock
      rows = records.map { |record| row(record).merge(synced_at: at, created_at: at, updated_at: at) }.sort_by { |row| row[:airtable_id] }
      return 0 if rows.empty?

      YswsProjectEntry.upsert_all(rows, unique_by: :airtable_id, on_duplicate: ON_DUPLICATE, record_timestamps: false)
      rows.size
    end

    def remove_missing(since:)
      YswsProjectEntry.active.where("synced_at IS NULL OR synced_at < ?", since)
        .update_all([ "deleted_at = :now, updated_at = :now, changed_at = CURRENT_TIMESTAMP, change_seq = #{NEXT_SEQ}", { now: Time.current } ])
    end

    # Marks a person's ships as changed after their public profile did.
    def touch(email)
      YswsProjectEntry.active.where(email: email).update_all("changed_at = CURRENT_TIMESTAMP, change_seq = #{NEXT_SEQ}")
    end

    private

    def row(record)
      fields = record["fields"]
      row = {
        airtable_id: record["id"],
        ysws: Array(fields["YSWS Name - Lookup"]).first,
        email: fields["Email"],
        approved_at: fields["Approved At"],
        playable_url: fields["Playable URL"],
        code_url: fields["Code URL"],
        description: fields["Description"].to_s.strip.presence,
        # already includes the override, and is a list when it comes from the program's default
        hours_spent: Array(fields["Hours Spent"]).first,
        hours_spent_actual: Array(fields["Override Hours Spent"]).first,
        archived_demo: fields["Archive - Live URL"],
        archived_repo: fields["Archive - Code URL"],
        country: fields["Country"],
        github_username: fields["GitHub Username"],
        github_stars: fields["Repo - Star Count"]&.to_i,
        screenshot_url: HackclubAirtable.screenshot_url(record),
        screenshots: Array(fields["Screenshot"]).map { |file| file.slice("id", "width", "height") }
      }.transform_values { |value| value.is_a?(String) ? value.delete("\x00") : value }

      row.merge(YswsProjectEntry.derived_columns(row))
    end
  end
end
