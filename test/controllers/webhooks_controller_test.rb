require "test_helper"

class WebhooksControllerTest < ActionDispatch::IntegrationTest
  self.fixture_table_names = []

  setup { @original_secret = ENV["AIRTABLE_WEBHOOK_SECRET"] }
  teardown { ENV["AIRTABLE_WEBHOOK_SECRET"] = @original_secret }

  test "is closed when no secret is configured" do
    ENV["AIRTABLE_WEBHOOK_SECRET"] = nil
    assert_equal 401, call_webhook("")
  end

  test "needs the right secret" do
    ENV["AIRTABLE_WEBHOOK_SECRET"] = "right"
    assert_equal 401, call_webhook("wrong")
    assert_equal 200, call_webhook("right")
  end

  private

  def call_webhook(secret)
    post "/webhooks/airtable", params: "{}", headers: { "X-Airtable-Webhook-Secret" => secret, "Content-Type" => "application/json" }
  end
end
