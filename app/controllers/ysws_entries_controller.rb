class YswsEntriesController < ApplicationController
  before_action :require_login

  # Fetches virality stats from Airtable including linked mentions.
  # Cached for 1 hour to prevent rate limits.
  def fetch_virality
    entry = YswsProjectEntry.active.find(params[:id])

    unless entry.email == current_user.email
      head :forbidden
      return
    end

    cache_key = "virality_stats/#{entry.airtable_id}"
    @entry = entry

    # Allow manual cache refresh
    Rails.cache.delete(cache_key) if params[:refresh].present?

    cached_data = Rails.cache.fetch(cache_key, expires_in: 1.hour) do
      ProjectMentions.for(entry).merge(fetched_at: Time.current)
    end

    @mentions = cached_data[:mentions]
    @total_engagement = cached_data[:total_engagement]
    @cached_at = cached_data[:fetched_at]
  rescue => e
    # SECURITY: Log full error details but show generic message to user.
    Rails.logger.error "[YswsEntriesController#fetch_virality] #{e.class}: #{e.message}\n#{e.backtrace&.first(5)&.join("\n")}"
    redirect_to dash_path, alert: "Mentions could not be loaded. Try again in a few minutes."
  end
end
