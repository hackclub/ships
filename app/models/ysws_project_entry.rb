class YswsProjectEntry < ApplicationRecord
  include CountryNormalizer

  has_encrypted :map_lat
  has_encrypted :map_long

  # large, and only ever used inside queries
  self.ignored_columns += [ "search_vector" ]

  scope :active, -> { where(deleted_at: nil) }
  scope :deleted, -> { where.not(deleted_at: nil) }

  has_many :elo_matches_as_winner, class_name: "EloMatch", foreign_key: :winner_project_id, dependent: :destroy
  has_many :elo_matches_as_loser, class_name: "EloMatch", foreign_key: :loser_project_id, dependent: :destroy
  has_many :project_ratings, foreign_key: :project_id, dependent: :destroy

  before_save { assign_attributes(self.class.derived_columns(attributes.symbolize_keys)) }

  GITHUB_USERNAME = /\A[a-z\d][a-z\d-]{0,38}\z/i

  # Columns worked out from what Airtable gives us.
  def self.derived_columns(row)
    url = CodeUrl.new(row[:code_url])
    {
      canonical_code_url: url.canonical,
      repo_key: url.repo_key,
      repo_name: url.repo,
      github_login: github_author(row[:github_username], url).first&.downcase,
      program_slug: program_slug(row[:ysws]),
      country_code: Country.code(row[:country])
    }
  end

  # @return [Array(String, String), Array(nil, nil)] The username and where it came from.
  def self.github_author(username, url)
    username = username.to_s.strip.sub(%r{\A(?:https?://)?(?:www\.)?github\.com/}i, "").delete_prefix("@").delete_suffix("/")
    return [ username, "airtable" ] if username.match?(GITHUB_USERNAME)

    url.github_owner&.match?(GITHUB_USERNAME) ? [ url.github_owner, "code_url" ] : [ nil, nil ]
  end

  def self.program_slug(name)
    name.presence && (name.parameterize.presence || name.strip.downcase)
  end

  # Later changes can still commit below this, so readers of the change feed must stop before it.
  def self.unsettled_change_seq
    where("changed_at > CURRENT_TIMESTAMP - INTERVAL '1 minute'").minimum(:change_seq)
  end

  def self.changed_since(cursor)
    scope = where("change_seq > ?", cursor)
    (limit = unsettled_change_seq) ? scope.where("change_seq < ?", limit) : scope
  end

  def self.last_settled_change_seq
    changed_since(0).maximum(:change_seq) || 0
  end

  # Two random projects for a user to compare.
  def self.matchup_for(user)
    projects = active.where.not(ysws: "Boba Drops").where.not(email: user.email).where("elo_matches_count < 100")
    # shuffling the whole table is slow, so try a random 1% of it first
    sample = projects.from("#{quoted_table_name} TABLESAMPLE SYSTEM (1)")
    [ sample, projects ].each do |scope|
      pair = scope.order(Arel.sql("RANDOM()")).limit(2).to_a
      return pair if pair.size == 2
    end
    []
  end

  def github_author
    self.class.github_author(github_username, CodeUrl.new(code_url))
  end

  # Extracts owner/repo from a GitHub URL.
  #
  # @return [String, nil] The owner/repo string or nil if not a valid GitHub URL.
  def github_repo_path
    return nil unless code_url.present?

    match = code_url.match(%r{github\.com/([^/]+/[^/]+)})
    match ? match[1].gsub(/\.git$/, "") : nil
  end
  # Extracts the repository name from the GitHub URL.
  #
  # @return [String, nil] The repository name or nil if not a valid GitHub URL.
  def name
    return nil unless code_url.present?

    match = code_url.match(%r{github\.com/[^/]+/([^/?#]+)})
    match ? match[1].gsub(/\.git$/, "") : nil
  end

  # Checks if the project has more than 5 stars.
  #
  # @return [Boolean] True if stars > 5.
  def viral?
    github_stars.present? && github_stars > 5
  end
end
