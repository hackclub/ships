# Fresh, short-lived Airtable URLs for a ship's screenshots.
class AirtableScreenshots
  HOSTS = %w[airtableusercontent.com airtable.com].freeze
  SIZES = %w[small large full].freeze

  # @return [String, nil] A URL on one of Airtable's own hosts.
  def self.url(airtable_id, index, size = nil)
    # airtable's urls work for about 2 hours
    files = Rails.cache.fetch("screenshots/#{airtable_id}", expires_in: 1.hour, skip_nil: true) do
      record = HackclubAirtable.find(ShipSync::TABLE, airtable_id)
      record && Array(record.dig("fields", "Screenshot")).map do |file|
        { "original" => file["url"], **SIZES.index_with { |name| file.dig("thumbnails", name, "url") } }
      end
    end
    file = files&.at(index)
    url = file && (file[size] || file["original"])
    url if url && on_airtable?(url)
  end

  def self.on_airtable?(url)
    uri = URI.parse(url)
    uri.is_a?(URI::HTTPS) && HOSTS.any? { |host| uri.host == host || uri.host.end_with?(".#{host}") }
  rescue URI::InvalidURIError
    false
  end
  private_class_method :on_airtable?
end
