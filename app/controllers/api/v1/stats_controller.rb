module Api
  module V1
    # Provides global statistics for YSWS project entries.
    class StatsController < ApplicationController
      # GET /api/v1/stats
      # Returns aggregated statistics as JSON.
      def index
        stats = ProjectStats.fetch

        expires_in 15.minutes, public: true
        render json: stats.merge(
          top_starred: stats[:top_starred].map { |e| summary(e).merge(stars: e.github_stars) },
          recent_projects: stats[:recent_projects].map { |e| summary(e).merge(approved_at: e.approved_at&.iso8601) }
        )
      end

      private

      def summary(entry)
        { name: entry.name, ysws: entry.ysws, code_url: entry.code_url }
      end
    end
  end
end
