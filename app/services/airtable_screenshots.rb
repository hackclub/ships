# Fresh, short-lived Airtable URLs for a ship's screenshots.
class AirtableScreenshots
  HOSTS = %w[airtableusercontent.com airtable.com].freeze
  SIZES = %w[small large full].freeze
  # airtable's urls work for about 2 hours
  EXPIRES_IN = 1.hour

  class << self
    # @return [String, nil] A URL on one of Airtable's own hosts.
    def url(entry, index, size = nil)
      files = Rails.cache.read(key(entry.airtable_id)) || load(entry)
      file = files&.at(index)
      url = file && (file[size] || file["original"])
      url if url && on_airtable?(url)
    end

    private

    def key(airtable_id)
      "screenshots/#{airtable_id}"
    end

    # Also loads the owner's other ships, which are usually on the same page.
    def load(entry)
      ids = [ entry.airtable_id ]
      if entry.email.present?
        others = YswsProjectEntry.active.where(email: entry.email).where.not(id: entry.id).where.not(screenshot_url: [ nil, "" ])
        ids += others.order(approved_at: :desc).limit(HackclubAirtable::PAGE_SIZE - 1).pluck(:airtable_id)
      end

      found = HackclubAirtable.find_many(ShipSync::TABLE, ids, fields: [ "Screenshot" ]).to_h { |record| [ record["id"], files(record) ] }
      Rails.cache.write_multi(found.transform_keys { |id| key(id) }, expires_in: EXPIRES_IN)
      found[entry.airtable_id]
    end

    def files(record)
      Array(record.dig("fields", "Screenshot")).map do |file|
        { "original" => file["url"], **SIZES.index_with { |name| file.dig("thumbnails", name, "url") } }
      end
    end

    def on_airtable?(url)
      uri = URI.parse(url)
      uri.is_a?(URI::HTTPS) && HOSTS.any? { |host| uri.host == host || uri.host.end_with?(".#{host}") }
    rescue URI::InvalidURIError
      false
    end
  end
end
