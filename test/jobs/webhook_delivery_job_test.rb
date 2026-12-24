require "test_helper"
require "webhook_test_helper"

class WebhookDeliveryJobTest < ActiveJob::TestCase
  include WebhookTestHelper

  self.fixture_table_names = []

  test "never connects to a private address" do
    user = User.create!(provider: "test", uid: "1", email: "a@example.com")
    subscription = user.webhook_subscriptions.build(event_type: "entry.created", url: "https://internal.example.com")
    subscription.save!(validate: false)

    original = TCPSocket.method(:open)
    TCPSocket.define_singleton_method(:open) { |*| raise "connected" }
    with_dns("10.0.0.1") { assert_nothing_raised { WebhookDeliveryJob.perform_now(subscription.id, { event_type: "entry.created" }) } }
  ensure
    TCPSocket.define_singleton_method(:open, original)
  end
end
