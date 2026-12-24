class ApiKey < ApplicationRecord
  SCOPES = %w[read webhooks].freeze
  PREFIX = "ships_".freeze
  LIMIT = 10

  belongs_to :user

  # only there right after creation, we store just the digest
  attr_reader :token

  validates :name, presence: true, length: { maximum: 100 }
  validates :scopes, presence: true
  validate { errors.add(:scopes, "can only be #{SCOPES.to_sentence}") if (scopes - SCOPES).any? }
  validate(on: :create) { errors.add(:base, "You can have up to #{LIMIT} keys") if user && user.api_keys.count >= LIMIT }

  before_validation(on: :create) do
    @token = PREFIX + SecureRandom.alphanumeric(40)
    self.token_digest = self.class.digest(@token)
    self.last_four = @token.last(4)
  end

  def self.digest(token)
    Digest::SHA256.hexdigest(token)
  end

  # Looks the key up once per request, for the rate limiter and the controller.
  def self.from_request(request)
    request.env.fetch("ships.api_key") do
      token = request.env["HTTP_AUTHORIZATION"].to_s[/\ABearer (#{PREFIX}\w+)\z/, 1]
      key = token && where("expires_at IS NULL OR expires_at > ?", Time.current).find_by(token_digest: digest(token))
      request.env["ships.api_key"] = key
    end
  end

  def used!
    update_column(:last_used_at, Time.current) unless last_used_at&.after?(1.hour.ago)
  end
end
