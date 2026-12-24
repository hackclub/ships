require "test_helper"
require "webhook_test_helper"

class WebhookSubscriptionTest < ActiveSupport::TestCase
  include WebhookTestHelper

  self.fixture_table_names = []

  setup { @user = User.create!(provider: "test", uid: "1", email: "a@example.com") }

  test "rejects private urls" do
    with_dns("10.0.0.1") do
      subscription = @user.webhook_subscriptions.build(event_type: "entry.created", url: "https://internal.example.com")
      assert_not subscription.valid?
      assert_equal [ "Url must not point to a private address" ], subscription.errors.full_messages
    end
  end

  test "an old url can still be turned off" do
    subscription = @user.webhook_subscriptions.build(event_type: "entry.created", url: "http://old.example.com")
    subscription.save!(validate: false)
    assert subscription.update(active: false)
  end

  test "slack only needs no url" do
    assert @user.webhook_subscriptions.build(event_type: "entry.created", slack_dm: true).valid?
  end
end
