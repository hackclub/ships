class WebhookDelivery < ApplicationRecord
  KEPT_FOR = 7.days

  belongs_to :webhook

  # @return [Hash] Columns for a new delivery.
  def self.build_attributes(webhook, event, data)
    id = SecureRandom.uuid
    payload = { id: id, type: event, created_at: Time.current.utc.iso8601, data: data }
    { webhook_id: webhook.id, event_id: id, event: event, payload: payload }
  end

  # @return [String] The signature header, which covers the time so old deliveries can't be replayed.
  def signature(body, at: Time.current.to_i)
    "t=#{at},v1=#{OpenSSL::HMAC.hexdigest("SHA256", webhook.secret, "#{at}.#{body}")}"
  end
end
