# Online mentions of a project, from the "YSWS Project Mentions" Airtable table.
# Popular projects have thousands, so web requests only read the cache and LoadMentionsJob fills it.
class ProjectMentions
  FIELDS = [ "Source", "Date", "Headline", "URL", "Engagement Count", "Engagement Type" ].freeze
  LINKS = "Project Mentions - Links"
  # keeps the formula under airtable's 16,000 character url limit
  BATCH = 100
  KEPT_FOR = 6.hours
  FAILURE_KEPT_FOR = 1.minute

  class << self
    # @param entry [YswsProjectEntry] The project entry.
    # @return [Hash, nil] The project's mentions, or { failed: true }. Nil while they're being loaded.
    def cached(entry)
      found = Rails.cache.read(key(entry))
      LoadMentionsJob.perform_later(entry) unless found
      found
    end

    # Fetches a project's mentions into the cache. Slow, only for jobs.
    def load(entry)
      Rails.cache.write(key(entry), self.for(entry).merge(fetched_at: Time.current), expires_in: KEPT_FOR)
    rescue StandardError
      Rails.cache.write(key(entry), { failed: true }, expires_in: FAILURE_KEPT_FOR)
      raise
    end

    def forget(entry)
      Rails.cache.delete(key(entry))
    end

    # Fetches a project's mentions from Airtable. Slow, only for jobs.
    #
    # @param entry [YswsProjectEntry] The project entry.
    # @return [Hash] The project's mentions, most engagement first, and their total engagement.
    def for(entry)
      mentions = fetch(ShipSync::TABLE, [ entry.airtable_id ], [ LINKS ])
        .flat_map { |project| Array(project[LINKS]) }
        .each_slice(BATCH).flat_map { |ids| fetch("YSWS Project Mentions", ids, FIELDS) }
        .sort_by { |mention| -mention["Engagement Count"].to_i }
      { mentions: mentions, total_engagement: mentions.sum { |mention| mention["Engagement Count"].to_i } }
    end

    private

    def key(entry)
      "project_mentions/#{entry.airtable_id}"
    end

    def fetch(table, ids, fields)
      formula = "OR(#{ids.map { |id| "RECORD_ID()='#{id}'" }.join(",")})"
      [].tap do |found|
        HackclubAirtable.each_page(table, fields: fields, params: { filterByFormula: formula }) { |records| found.concat(records.pluck("fields")) }
      end
    end
  end
end
