# Global project statistics, shared by the stats page and the API.
class ProjectStats
  def self.fetch
    Rails.cache.fetch("project_stats", expires_in: 15.minutes) do
      entries = YswsProjectEntry.active

      {
        total_projects: entries.count,
        total_hours: entries.sum(:hours_spent).to_f.round,
        total_stars: entries.sum(:github_stars).to_i,
        viral_projects: entries.where("github_stars > 5").count,
        projects_by_country: YswsProjectEntry.group_by_normalized_country(entries).first(15).to_h,
        projects_by_ysws: entries.where.not(ysws: [ nil, "" ]).group(:ysws).count.sort_by { |_, count| -count }.to_h,
        top_starred: entries.where.not(github_stars: nil).order(github_stars: :desc).limit(10).to_a,
        recent_projects: entries.where.not(approved_at: nil).order(approved_at: :desc).limit(10).to_a
      }
    end
  end
end
