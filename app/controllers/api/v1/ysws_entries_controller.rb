module Api
  module V1
    class YswsEntriesController < ApplicationController
      # GET /api/v1/ysws_entries
      # Returns YSWS project entries from the last 3 months as JSON, cached for 10 minutes.
      # Use ?all=true to get all entries (slower).
      # Use ?boba=false to exclude "Boba Drops" entries.
      def index
        if params[:all] == "true"
          response.headers["Retry-After"] = "3600"
          return render json: { error: "all=true is temporarily unavailable" }, status: :service_unavailable
        end

        cache_scope = params[:all] == "true" ? "all" : "recent"
        exclude_boba = params[:boba] == "false"
        boba_key = exclude_boba ? "no_boba" : "boba"
        cache_key = "api/v1/ysws_entries/#{cache_scope}/#{boba_key}"

        entries = Rails.cache.fetch(cache_key, expires_in: 10.minutes) do
          scope = YswsProjectEntry.active
            .select(:airtable_id, :ysws, :approved_at, :code_url, :country, :playable_url,
                    :description, :github_username, :hours_spent, :hours_spent_actual,
                    :screenshot_url, :github_stars, :email, :archived_demo, :archived_repo)

          scope = scope.where.not(ysws: "Boba Drops") if exclude_boba

          scope = scope.where("approved_at >= ?", 3.months.ago) unless params[:all] == "true"

          entries_list = scope.to_a
          emails = entries_list.map(&:email).compact.uniq
          users_by_email = User.where(email: emails).index_by(&:email)

           entries_list.map do |entry|
             user = users_by_email[entry.email]
             {
              id: entry.airtable_id,
              ysws: entry.ysws,
              approved_at: entry.approved_at&.to_i || "null",
              code_url: entry.code_url || "null",
              country: entry.country || "null",
              demo_url: entry.playable_url || "null",
              description: entry.description || "null",
              github_username: entry.github_username || "null",
              hours: (entry.hours_spent_actual || entry.hours_spent)&.to_f&.round || "null",
              screenshot_url: entry.screenshot_url || "null",
              github_stars: entry.github_stars || 0,
              display_name: user&.display_name || "null",
              slack_id: user&.slack_id || "null",
              archived_demo: entry.archived_demo || "null",
              archived_repo: entry.archived_repo || "null"
             }
           end
        end

        # Set HTTP caching headers for CDN/browser caching
        expires_in 10.minutes, public: true
        render json: entries
      end
    end
  end
end
