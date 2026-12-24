# Online mentions of a project, from the "YSWS Project Mentions" Airtable table.
class ProjectMentions
  FIELDS = [ "Source", "Date", "Headline", "URL", "Engagement Count", "Engagement Type" ].freeze

  # @param entry [YswsProjectEntry] The project entry.
  # @return [Hash] The project's mentions and their total engagement.
  def self.for(entry)
    mentions = by_project.fetch(entry.airtable_id, [])
    { mentions: mentions, total_engagement: mentions.sum { |mention| mention["Engagement Count"].to_i } }
  end

  def self.by_project
    Rails.cache.fetch("airtable:mentions_by_project", expires_in: 6.hours) do
      grouped = {}
      HackclubAirtable.each_page("YSWS Project Mentions", fields: [ *FIELDS, "YSWS Approved Project" ]) do |records|
        records.each do |record|
          Array(record["fields"]["YSWS Approved Project"]).each do |airtable_id|
            (grouped[airtable_id] ||= []) << record["fields"].slice(*FIELDS)
          end
        end
      end
      grouped
    end
  end
  private_class_method :by_project
end
