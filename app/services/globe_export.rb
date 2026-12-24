# The last 3 months of entries with only what the homepage globe draws.
class GlobeExport < YswsEntriesExport
  DESCRIPTION_LENGTH = 100

  def initialize
    super(all: false, boba: true)
  end

  private

  def cache_key
    "globe_export"
  end

  def serialize(row, _user)
    {
      id: row[:airtable_id],
      ysws: row[:ysws],
      approved_at: row[:approved_at]&.to_i,
      code_url: row[:code_url],
      demo_url: row[:playable_url],
      country: row[:country],
      description: row[:description]&.truncate(DESCRIPTION_LENGTH),
      hours: hours(row),
      screenshot: row[:screenshot_url].present?
    }.compact
  end
end
