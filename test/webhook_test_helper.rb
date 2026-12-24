module WebhookTestHelper
  def with_dns(*addresses)
    original = WebhookUrl.method(:resolve)
    WebhookUrl.define_singleton_method(:resolve) { |_host| addresses }
    yield
  ensure
    WebhookUrl.define_singleton_method(:resolve, original)
  end
end
