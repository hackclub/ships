class SlackDm
  # @return [String, nil] What went wrong, if anything did.
  def self.deliver(slack_id, text)
    token = Rails.application.credentials.dig(:slack, :bot_token)
    return "Slack isn't set up" if token.blank?
    return "No Slack account is connected" if slack_id.blank?

    response = Faraday.post("https://slack.com/api/chat.postMessage", { channel: slack_id, text: text, unfurl_links: false }.to_json,
                            "Authorization" => "Bearer #{token}", "Content-Type" => "application/json; charset=utf-8")
    result = JSON.parse(response.body)
    "Slack answered #{result["error"]}" unless result["ok"]
  rescue Faraday::Error, JSON::ParserError => e
    e.message.truncate(200)
  end

  def self.escape(text)
    text.to_s.gsub("&", "&amp;").gsub("<", "&lt;").gsub(">", "&gt;")
  end
end
