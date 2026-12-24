require "test_helper"
require "webhook_test_helper"

class WebhookUrlTest < ActiveSupport::TestCase
  include WebhookTestHelper

  self.fixture_table_names = []

  test "public addresses" do
    %w[1.1.1.1 172.15.0.1 172.32.0.1 2606:4700::1111].each { |ip| assert WebhookUrl.public_address?(ip), ip }
    %w[
      0.0.0.0 10.0.0.1 100.64.0.1 127.0.0.1 169.254.169.254 172.16.0.1 192.168.1.1 224.0.0.1 255.255.255.255
      :: ::1 ::ffff:10.0.0.1 ::ffff:1.1.1.1 64:ff9b::a00:1 fc00::1 fe80::1 2002:a00:1:: 2001:db8::1 nonsense
    ].each { |ip| assert_not WebhookUrl.public_address?(ip), ip }
  end

  test "only https urls are allowed" do
    with_dns("1.1.1.1") do
      assert_equal "1.1.1.1", WebhookUrl.new("https://example.com/hook").verify!
      [ "http://example.com", "ftp://example.com", "https://", "https://a:b@example.com", "example.com", "ht tp://x", nil ].each do |url|
        assert_raises(WebhookUrl::Unsafe, url.inspect) { WebhookUrl.new(url).verify! }
      end
    end
  end

  test "every resolved address has to be public" do
    with_dns("1.1.1.1", "10.0.0.1") { assert_raises(WebhookUrl::Unsafe) { WebhookUrl.new("https://example.com").verify! } }
    with_dns { assert_raises(WebhookUrl::Unsafe) { WebhookUrl.new("https://example.com").verify! } }
  end

  test "ip literals and odd spellings of them are checked" do
    %w[https://127.0.0.1 https://2130706433 https://0x7f.1 https://[::1] https://[::ffff:127.0.0.1] https://localhost].each do |url|
      assert_raises(WebhookUrl::Unsafe, url) { WebhookUrl.new(url).verify! }
    end
  end

  test "post connects to the address it checked" do
    connected = nil
    original = TCPSocket.method(:open)
    TCPSocket.define_singleton_method(:open) { |host, port, *| connected = [ host, port ]; raise Errno::ECONNREFUSED }
    with_dns("1.1.1.1") { assert_raises(Errno::ECONNREFUSED) { WebhookUrl.new("https://example.com:8443/x").post("{}") } }
    assert_equal [ "1.1.1.1", 8443 ], connected
  ensure
    TCPSocket.define_singleton_method(:open, original)
  end
end
