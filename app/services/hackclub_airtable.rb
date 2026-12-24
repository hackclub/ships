# Service class for interacting with the Airtable API directly.
# Uses https://api.airtable.com/v0/ with Bearer token authentication.
class HackclubAirtable
  class Error < StandardError; end

  BASE_URL = "https://api.airtable.com/v0".freeze
  OPEN_TIMEOUT = 60
  TIMEOUT = 300
  MAX_ATTEMPTS = 4
  # airtable rejects everything for 30 seconds after a 429
  RETRY_WAIT = 30

  class << self
    # Yields each page of up to 100 records, raising if any page can't be fetched.
    #
    # @param table_name [String] The table name.
    # @param fields [Array<String>, nil] Only fetch these fields.
    # @param params [Hash] More query parameters, like a sort order.
    def each_page(table_name, fields: nil, params: {})
      offset = nil

      loop do
        body = get_page(table_name, { **params, fields: fields, offset: offset }.compact)
        yield body["records"] || []
        offset = body["offset"]
        break if offset.blank?
      end
    end

    # Fetches all records from a table. Only for small tables, see each_page.
    #
    # @param table_name [String] The table name.
    # @return [Array<Hash>] Array of record hashes.
    def records(table_name)
      [].tap { |all| each_page(table_name) { |records| all.concat(records) } }
    end

    # Fetches a single record by ID.
    #
    # @param table_name [String] The table name.
    # @param record_id [String] The Airtable record ID.
    # @return [Hash, nil] Record hash or nil if not found.
    def find(table_name, record_id)
      response = get("#{build_url(table_name)}/#{record_id}")

      unless response.success?
        Rails.logger.error "[HackclubAirtable] Failed to fetch record #{record_id}: #{response.status}"
        return nil
      end

      JSON.parse(response.body)
    rescue Faraday::Error, JSON::ParserError => e
      Rails.logger.error "[HackclubAirtable] Error fetching record: #{e.message}"
      nil
    end

    # @param record [Hash, nil] An "Approved Projects" record.
    # @return [String, nil] The first screenshot's temporary URL.
    def screenshot_url(record)
      Array(record&.dig("fields", "Screenshot")).first&.dig("url")
    end

    private

    def get_page(table_name, params)
      attempts = 0

      begin
        attempts += 1
        response = get(build_url(table_name), params)
        raise Error, "Airtable returned #{response.status} for #{table_name}" unless response.success?

        JSON.parse(response.body)
      rescue Error, Faraday::Error, JSON::ParserError => e
        raise if attempts >= MAX_ATTEMPTS || (response && response.status.in?(400..428))

        Rails.logger.warn "[HackclubAirtable] #{e.message}, retrying"
        sleep RETRY_WAIT
        retry
      end
    end

    def get(url, params = {})
      connection.get(url, params, "Authorization" => "Bearer #{auth_key}")
    end

    def build_url(table_name)
      "#{BASE_URL}/#{base_id}/#{ERB::Util.url_encode(table_name)}"
    end

    def connection
      @connection ||= Faraday.new do |f|
        f.request :url_encoded
        f.options.open_timeout = OPEN_TIMEOUT
        f.options.timeout = TIMEOUT
        f.adapter Faraday.default_adapter
      end
    end

    def base_id
      Rails.application.credentials.dig(:airtable, :base_id)
    end

    def auth_key
      Rails.application.credentials.dig(:airtable, :api_key) || ENV["HACKCLUB_API_AUTH_KEY"]
    end
  end
end
