require "test_helper"
require "api_v2_test_helper"
require "webhook_test_helper"

class Api::V2::WebhooksTest < ActionDispatch::IntegrationTest
  include ActiveJob::TestHelper
  include ApiV2TestHelper
  include WebhookTestHelper

  setup do
    @user = create_user
    @key = create_key(@user, "webhooks")
  end

  test "create, change and delete" do
    create_ship("rec1")
    webhook = with_dns("1.1.1.1") { api(:post, "/webhooks", { url: "https://example.com/hook", events: %w[ship.approved], scope: "all", program: "High Seas" }, key: @key, status: 201) }
    assert_match(/\Awhsec_/, webhook["secret"])
    assert_equal "high-seas", webhook["program"]
    assert_not_includes Webhook.connection.select_all("SELECT * FROM webhooks").to_a.to_json, webhook["secret"]

    path = "/webhooks/#{webhook["id"]}"
    assert_nil api(:get, path, key: @key)["secret"]
    updated = api(:patch, path, { active: false, program: nil }, key: @key)
    assert_equal [ false, nil, %w[ship.approved] ], updated.values_at("active", "program", "events")

    stranger = create_key(create_user("eve"), "webhooks")
    assert_empty api(:get, "/webhooks", key: stranger)
    api(:get, path, key: stranger, status: 404)
    api(:delete, path, key: stranger, status: 404)

    api(:delete, path, key: @key, status: 204)
    assert_empty api(:get, "/webhooks", key: @key)
  end

  test "invalid webhooks" do
    with_dns("10.0.0.1") { api(:post, "/webhooks", { url: "https://internal.example.com", events: %w[ship.approved] }, key: @key, status: 422) }
    assert_api_error "validation_failed", "url"
    [ { events: %w[ship.approved] }, { slack_dm: true, events: [] }, { slack_dm: true, events: %w[nope] }, { slack_dm: true, scope: "all", events: %w[ship.approved] } ].each do |body|
      api(:post, "/webhooks", body, key: @key, status: 422)
    end
    [ { slack_dm: "yes" }, { slack_dm: true, events: "ship.approved" }, { slack_dm: true, program: "Nope" }, { url: { a: 1 } }, { secret: "mine" }, { user_id: 1 } ].each do |body|
      api(:post, "/webhooks", body, key: @key, status: 400)
    end
    assert_empty Webhook.all
  end

  test "a ping can be sent and seen" do
    webhook = @user.webhooks.create!(slack_dm: true, events: %w[ship.approved])
    assert_enqueued_with(job: DeliverWebhookJob) { api(:post, "/webhooks/#{webhook.id}/test", key: @key, status: 202) }
    deliveries = api(:get, "/webhooks/#{webhook.id}/deliveries", key: @key)
    assert_equal [ [ "ping", "pending" ] ], deliveries.map { |delivery| delivery.values_at("event", "status") }
  end
end
