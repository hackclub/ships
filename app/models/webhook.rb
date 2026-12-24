class Webhook < ApplicationRecord
  EVENTS = %w[ship.approved ship.updated ship.removed].freeze
  LIMIT = 10

  belongs_to :user
  has_many :deliveries, class_name: "WebhookDelivery", dependent: :delete_all

  has_encrypted :secret

  scope :active, -> { where(active: true) }

  validates :scope, inclusion: { in: %w[mine all] }
  validates :events, presence: true
  validate { errors.add(:events, "can only be #{EVENTS.to_sentence}") if (events - EVENTS).any? }
  validate { errors.add(:base, "Set either url or slack_dm") unless url.present? ^ slack_dm? }
  validate { errors.add(:slack_dm, "only works with the scope mine") if slack_dm? && scope != "mine" }
  validate :url_must_be_public, if: -> { url.present? && url_changed? }
  validate(on: :create) { errors.add(:base, "You can have up to #{LIMIT} webhooks") if user && user.webhooks.count >= LIMIT }

  before_create { self.secret = "whsec_#{SecureRandom.alphanumeric(40)}" }

  def wants?(event, entry)
    events.include?(event) && (program_slug.nil? || program_slug == entry.program_slug) &&
      (scope == "all" || (user.email.present? && user.email == entry.email))
  end

  private

  def url_must_be_public
    WebhookUrl.new(url).verify!
  rescue WebhookUrl::Unsafe => e
    errors.add(:url, e.message)
  end
end
