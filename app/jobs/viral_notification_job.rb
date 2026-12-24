class ViralNotificationJob < ApplicationJob
  queue_as :default

  MAX_PREVIEWS = 15

  # Checks for projects with >5 stars that have mentions and notifies their owners.
  def perform
    slack_token = Rails.application.credentials.dig(:slack, :bot_token)
    unless slack_token.present?
      Rails.logger.warn "[ViralNotificationJob] SLACK_BOT_TOKEN not configured, skipping"
      return
    end

    entries = YswsProjectEntry.where("github_stars > 5").where(viral_notified: false)
    users = User.where(email: entries.select(:email)).index_by(&:email)

    entries.where(email: users.keys).find_each do |entry|
      mentions = ProjectMentions.for(entry)
      notify_user(entry, users[entry.email], mentions, slack_token) if mentions[:mentions].any?

      # Mark as notified regardless (so we don't keep checking)
      entry.update_column(:viral_notified, true)
    rescue StandardError => e
      Rails.logger.error "[ViralNotificationJob] Failed for #{entry.airtable_id}: #{e.message}"
    end
  end

  private

  # Sends a Slack DM to the project owner with their mentions.
  #
  # @param entry [YswsProjectEntry] The project entry.
  # @param user [User] The project owner.
  # @param mentions_data [Hash] The mentions data from Airtable.
  # @param slack_token [String] The Slack bot token.
  def notify_user(entry, user, mentions_data, slack_token)
    unless user.slack_id.present?
      Rails.logger.info "[ViralNotificationJob] No Slack ID for #{user.email}, skipping DM"
      return
    end

    message = build_message(entry, mentions_data)

    response = Faraday.post("https://slack.com/api/chat.postMessage") do |req|
      req.headers["Authorization"] = "Bearer #{slack_token}"
      req.headers["Content-Type"] = "application/json"
      req.body = {
        channel: user.slack_id,
        text: message,
        unfurl_links: false
      }.to_json
    end

    result = JSON.parse(response.body)
    if result["ok"]
      Rails.logger.info "[ViralNotificationJob] Notified #{user.email} about #{entry.name} mentions"
    else
      Rails.logger.error "[ViralNotificationJob] Slack error: #{result['error']}"
    end
  end

  # Builds a message with project mentions for the user.
  #
  # @param entry [YswsProjectEntry] The project entry.
  # @param mentions_data [Hash] The mentions data.
  # @return [String] The formatted Slack message.
  def build_message(entry, mentions_data)
    project_name = entry.name || entry.ysws || "Your project"
    mentions = mentions_data[:mentions]
    total_engagement = mentions_data[:total_engagement]

    lines = [
      "Hey! Your project *#{project_name}* has been getting some attention!",
      "",
      "⭐ *#{entry.github_stars} GitHub stars*",
      "📢 *#{mentions.count} mention#{mentions.count == 1 ? '' : 's'}* found online",
      total_engagement > 0 ? "💬 *#{total_engagement} total engagement*" : nil,
      ""
    ].compact

    mentions.first(MAX_PREVIEWS).each do |mention|
      source = mention["Source"] || "Unknown"
      headline = mention["Headline"]&.truncate(60) || "No headline"
      url = mention["URL"]

      if url.present?
        lines << "• *#{source}*: #{headline}\n  #{url}"
      else
        lines << "• *#{source}*: #{headline}"
      end
    end

    remaining = mentions.count - MAX_PREVIEWS
    if remaining.positive?
      lines << ""
      lines << "_...and #{remaining} more mention#{remaining == 1 ? '' : 's'}_"
    end

    lines << ""
    lines << "Check out all your stats at #{ENV.fetch('APP_URL', 'https://ships.hackclub.com')}/dash "

    lines.join("\n")
  end
end
