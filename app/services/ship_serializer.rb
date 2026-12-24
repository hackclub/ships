# The one public shape of a ship. Never add email, address or coordinates here.
class ShipSerializer
  BASE_URL = ENV.fetch("APP_URL", "https://ships.hackclub.com").delete_suffix("/").freeze

  def self.many(entries)
    users = User.where(email: entries.filter_map(&:email).uniq).select(:id, :email, :slack_id, :display_name_from_slack).index_by(&:email)
    entries.map { |entry| new(entry, users[entry.email]).as_json }
  end

  def self.one(entry)
    many([ entry ]).first
  end

  def self.program(slug, name)
    { id: slug, name: name } if slug
  end

  def self.time(value)
    value&.utc&.iso8601
  end

  def initialize(entry, user)
    @entry = entry
    @user = user
  end

  def as_json
    {
      id: @entry.airtable_id,
      name: @entry.repo_name,
      description: @entry.description.presence,
      program: self.class.program(@entry.program_slug, @entry.ysws),
      code_url: @entry.code_url.presence,
      canonical_code_url: @entry.canonical_code_url,
      demo_url: @entry.playable_url.presence,
      archive: { code_url: @entry.archived_repo.presence, demo_url: @entry.archived_demo.presence },
      screenshots: screenshots,
      author: author,
      country: Country.describe(@entry.country_code, @entry.country),
      hours: @entry.hours_spent&.to_f,
      github_stars: @entry.github_stars || 0,
      approved_at: self.class.time(@entry.approved_at),
      created_at: self.class.time(@entry.created_at),
      updated_at: self.class.time(@entry.changed_at)
    }
  end

  private

  def screenshots
    @entry.screenshots.each_with_index.map do |file, index|
      { url: "#{BASE_URL}/api/v2/ships/#{@entry.airtable_id}/screenshots/#{index}", width: file["width"], height: file["height"] }
    end
  end

  def author
    username, source = @entry.github_author
    {
      # not User#display_name, which falls back to part of the email address
      display_name: @user&.display_name_from_slack.presence,
      slack_id: @user&.slack_id.presence,
      github_username: username,
      github_username_source: source
    }
  end
end
