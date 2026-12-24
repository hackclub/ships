require "test_helper"
require "api_v2_test_helper"
require "webhook_test_helper"

class DeliverWebhookJobTest < ActiveJob::TestCase
  include ApiV2TestHelper
  include WebhookTestHelper

  setup do
    @webhook = with_dns("1.1.1.1") { create_user.webhooks.create!(url: "https://example.com", events: %w[ship.approved]) }
    @delivery = @webhook.deliveries.create!(WebhookDelivery.build_attributes(@webhook, "ping", {}))
  end

  test "signs what it sends" do
    sent = nil
    answer(->(body, headers) { sent = [ body, headers ]; 204 }) { DeliverWebhookJob.perform_now(@delivery.id) }
    body, headers = sent
    time, signature = headers["Ships-Signature"].match(/\At=(\d+),v1=(\h+)\z/).captures
    assert_equal OpenSSL::HMAC.hexdigest("SHA256", @webhook.secret, "#{time}.#{body}"), signature
    assert_equal [ "ping", @delivery.event_id ], JSON.parse(body).values_at("type", "id")
    assert_equal [ "succeeded", 1, 204 ], @delivery.reload.values_at(:status, :attempts, :response_code)
    assert_no_enqueued_jobs
  end

  test "retries, then gives up" do
    answer(->(*) { 500 }) do
      6.times { assert_enqueued_jobs(1, only: DeliverWebhookJob) { DeliverWebhookJob.perform_now(@delivery.id) } }
      assert_equal "pending", @delivery.reload.status
      assert_no_enqueued_jobs(only: DeliverWebhookJob) { DeliverWebhookJob.perform_now(@delivery.id) }
    end
    assert_equal [ "failed", 7, "The server answered 500" ], @delivery.reload.values_at(:status, :attempts, :error)
  end

  test "connection problems and private addresses are recorded" do
    answer(->(*) { raise Errno::ECONNREFUSED }) { DeliverWebhookJob.perform_now(@delivery.id) }
    assert_match(/refused/, @delivery.reload.error)
    with_dns("10.0.0.1") { DeliverWebhookJob.perform_now(@delivery.id) }
    assert_match(/private address/, @delivery.reload.error)
  end

  private

  def answer(response)
    original = WebhookUrl.instance_method(:post)
    WebhookUrl.define_method(:post) { |body, headers = {}| response.call(body, headers) }
    yield
  ensure
    WebhookUrl.define_method(:post, original)
  end
end
