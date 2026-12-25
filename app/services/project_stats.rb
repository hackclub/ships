# Global project statistics, shared by the homepage, the stats page and the API.
class ProjectStats
  CACHE_KEY = "project_stats"
  EXPIRES_IN = 1.hour
  LISTED_COLUMNS = %i[id ysws code_url github_stars approved_at].freeze

  def self.fetch
    Rails.cache.read(CACHE_KEY) || refresh
  end

  def self.refresh
    build.tap { |stats| Rails.cache.write(CACHE_KEY, stats, expires_in: EXPIRES_IN) }
  end

  def self.build
    entries = YswsProjectEntry.active
    listed = entries.select(*LISTED_COLUMNS).limit(10)
    total, hours, stars, viral = entries.pick(Arel.sql(
      "COUNT(*), COALESCE(SUM(hours_spent), 0), COALESCE(SUM(github_stars), 0), COUNT(*) FILTER (WHERE github_stars > 5)"
    ))

    {
      total_projects: total,
      total_hours: hours.to_f.round,
      total_stars: stars.to_i,
      viral_projects: viral,
      projects_by_country: YswsProjectEntry.group_by_normalized_country(entries).first(15).to_h,
      projects_by_ysws: entries.where.not(ysws: [ nil, "" ]).group(:ysws).count.sort_by { |_, count| -count }.to_h,
      top_starred: listed.where.not(github_stars: nil).order(github_stars: :desc).to_a,
      recent_projects: listed.where.not(approved_at: nil).order(approved_at: :desc).to_a
    }
  end
  private_class_method :build
end
