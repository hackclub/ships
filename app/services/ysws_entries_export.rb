require "zlib"

# Builds the public entries JSON as a gzipped string, one batch at a time.
class YswsEntriesExport
  BATCH_SIZE = 1000
  COLUMNS = %i[
    airtable_id ysws approved_at code_url country playable_url description github_username
    hours_spent hours_spent_actual screenshot_url github_stars email archived_demo archived_repo
  ].freeze

  def initialize(all:, boba:)
    @all = all
    @boba = boba
  end

  def read
    Rails.cache.read(cache_key)
  end

  def refresh
    build.tap { |gzip| Rails.cache.write(cache_key, gzip, expires_in: (10.minutes unless @all), compress: false) }
  end

  private

  def cache_key
    "ysws_entries_export/#{@all ? "all" : "recent"}/#{@boba ? "boba" : "no_boba"}"
  end

  def scope
    scope = YswsProjectEntry.active
    scope = scope.where.not(ysws: "Boba Drops") unless @boba
    scope = scope.where("approved_at >= ?", 3.months.ago) unless @all
    scope
  end

  def build
    io = StringIO.new("".b)
    gzip = Zlib::GzipWriter.new(io)
    separator = "["

    scope.in_batches(of: BATCH_SIZE) do |batch|
      rows = batch.pluck(*COLUMNS).map { |values| COLUMNS.zip(values).to_h }
      users = User.where(email: rows.filter_map { |row| row[:email] }.uniq)
                  .select(:id, :email, :display_name_from_slack, :slack_id).index_by(&:email)

      gzip << separator << rows.map { |row| serialize(row, users[row[:email]]).to_json }.join(",")
      separator = ","
    end

    gzip << "[" if separator == "["
    gzip << "]"
    gzip.finish
    io.string
  end

  def hours(row)
    (row[:hours_spent_actual] || row[:hours_spent])&.to_f&.round
  end

  def serialize(row, user)
    {
      id: row[:airtable_id],
      ysws: row[:ysws],
      approved_at: row[:approved_at]&.to_i || "null",
      code_url: row[:code_url] || "null",
      country: row[:country] || "null",
      demo_url: row[:playable_url] || "null",
      description: row[:description] || "null",
      github_username: row[:github_username] || "null",
      hours: hours(row) || "null",
      screenshot_url: row[:screenshot_url] || "null",
      github_stars: row[:github_stars] || 0,
      display_name: user&.display_name || "null",
      slack_id: user&.slack_id || "null",
      archived_demo: row[:archived_demo] || "null",
      archived_repo: row[:archived_repo] || "null"
    }
  end
end
