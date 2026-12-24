require "net/http"

# A user supplied URL that is only ever contacted over https at a public address.
class WebhookUrl
  class Unsafe < StandardError; end

  CONNECTION_ERRORS = [
    SystemCallError, SocketError, IOError, Timeout::Error, OpenSSL::SSL::SSLError, Net::ProtocolError, Net::HTTPBadResponse
  ].freeze
  OPEN_TIMEOUT = 5
  TIMEOUT = 10
  BLOCKED = %w[
    0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24
    192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3
    2001::/23 2001:db8::/32 2002::/16 3fff::/20
  ].map { |range| IPAddr.new(range) }.freeze
  PUBLIC_IPV6 = IPAddr.new("2000::/3")

  def self.resolve(host)
    Addrinfo.getaddrinfo(host, nil, nil, :STREAM).map(&:ip_address).uniq
  rescue SocketError
    []
  end

  def self.public_address?(address)
    ip = IPAddr.new(address)
    (ip.ipv4? || PUBLIC_IPV6.include?(ip)) && BLOCKED.none? { |range| range.include?(ip) }
  rescue IPAddr::Error
    false
  end

  def initialize(url)
    @uri = URI.parse(url.to_s)
  rescue URI::InvalidURIError
    @uri = nil
  end

  # @return [String] The public address to connect to.
  # @raise [Unsafe] If the URL must not be contacted.
  def verify!
    raise Unsafe, "must be an https URL" unless @uri.is_a?(URI::HTTPS) && @uri.hostname.present? && @uri.userinfo.nil?

    addresses = self.class.resolve(@uri.hostname)
    raise Unsafe, "has a host that can't be found" if addresses.empty?
    raise Unsafe, "must not point to a private address" unless addresses.all? { |address| self.class.public_address?(address) }

    addresses.first
  end

  # @return [Integer] The response status. Redirects are not followed.
  def post(body, headers = {})
    address = verify!
    http = Net::HTTP.new(@uri.hostname, @uri.port, nil)
    # connect to the address that was checked, dns can answer differently the second time
    http.ipaddr = address
    http.use_ssl = true
    http.open_timeout = OPEN_TIMEOUT
    http.read_timeout = http.write_timeout = TIMEOUT
    http.max_retries = 0

    request = Net::HTTP::Post.new(@uri, { "Content-Type" => "application/json", "User-Agent" => "Ships-Webhook/1.0" }.merge(headers))
    request.body = body
    # returning from the block leaves the response body unread
    http.start { http.request(request) { |response| return response.code.to_i } }
  end
end
