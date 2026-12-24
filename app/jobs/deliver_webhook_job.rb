class DeliverWebhookJob < ApplicationJob
  queue_as :webhooks

  RETRY_AFTER = [ 1.minute, 5.minutes, 30.minutes, 2.hours, 6.hours, 15.hours ].freeze

  def perform(delivery_id)
    delivery = WebhookDelivery.includes(webhook: :user).find_by(id: delivery_id)
    return unless delivery&.status == "pending"
    return delivery.update!(status: "failed", error: "The webhook was turned off") unless delivery.webhook.active?

    code, error = attempt(delivery)
    retry_after = RETRY_AFTER[delivery.attempts] if error
    status = error ? (retry_after ? "pending" : "failed") : "succeeded"
    delivery.update!(status: status, attempts: delivery.attempts + 1, response_code: code, error: error, last_attempt_at: Time.current)
    self.class.set(wait: retry_after).perform_later(delivery.id) if retry_after
  end

  private

  # @return [Array(Integer, String)] The response code, and what went wrong if anything did.
  def attempt(delivery)
    webhook = delivery.webhook
    return [ nil, SlackDm.deliver(webhook.user.slack_id, slack_text(delivery)) ] if webhook.slack_dm?

    body = delivery.payload.to_json
    code = WebhookUrl.new(webhook.url).post(body, "Ships-Event" => delivery.event, "Ships-Delivery" => delivery.event_id,
                                                  "Ships-Signature" => delivery.signature(body))
    [ code, ("The server answered #{code}" unless code.between?(200, 299)) ]
  rescue WebhookUrl::Unsafe => e
    [ nil, "URL #{e.message}" ]
  rescue *WebhookUrl::CONNECTION_ERRORS => e
    [ nil, e.message.truncate(200) ]
  end

  def slack_text(delivery)
    ship = delivery.payload.dig("data", "ship") || {}
    name = SlackDm.escape(ship["name"] || ship.dig("program", "name") || ship["id"])
    case delivery.event
    when "ship.approved" then "Your project *#{name}* has been approved!"
    when "ship.updated" then "Your project *#{name}* was updated."
    when "ship.removed" then "Your project *#{name}* was removed from the ships database."
    else "This is a test message from Ships."
    end
  end
end
