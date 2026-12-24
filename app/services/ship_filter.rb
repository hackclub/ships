# Applies the public ship filters to a scope.
class ShipFilter
  RANGES = { "approved_at" => :approved_at, "updated_at" => :changed_at, "hours" => :hours_spent, "github_stars" => :github_stars }.freeze
  PARAMS = %w[program country slack_id github_username code_host has_demo has_screenshot].concat(RANGES.keys).freeze
  OPERATORS = { "gte" => :gteq, "gt" => :gt, "lte" => :lteq, "lt" => :lt }.freeze

  def self.apply(scope, params)
    new(params).apply(scope)
  end

  # @param name [String] The parameter, for error messages.
  # @param type [Symbol] :date, :datetime, :integer or :decimal.
  def self.range(scope, name, column, value, type)
    conditions = value.is_a?(Hash) ? value : { nil => value }
    conditions.reduce(scope) do |result, (operator, raw)|
      predicate = operator.nil? ? :eq : OPERATORS.fetch(operator) { invalid(name, "#{name}[#{operator}] isn't supported, use #{OPERATORS.keys.to_sentence(last_word_connector: " or ")}") }
      result.where(result.klass.arel_table[column].public_send(predicate, cast(name, raw, type)))
    end
  end

  def self.cast(name, raw, type)
    invalid(name, "#{name} must be a single value") unless raw.is_a?(String)

    case type
    when :date then Date.iso8601(raw)
    when :datetime then Time.iso8601(raw.match?(/\A\d{4}-\d\d-\d\d\z/) ? "#{raw}T00:00:00Z" : raw)
    when :integer then Integer(raw, 10).tap { |number| raise ArgumentError unless number.abs < 2**31 }
    when :decimal then BigDecimal(raw).tap { |number| raise ArgumentError unless number.finite? && number.abs < 1e9 }
    end
  rescue ArgumentError
    invalid(name, "#{name} must be #{{ date: "a date like 2026-12-24", datetime: "an ISO 8601 date or time", integer: "a whole number", decimal: "a number" }[type]}")
  end

  def self.invalid(name, message)
    raise Api::V2::Error.new(:invalid_parameter, message, param: name)
  end

  def initialize(params)
    @params = params
  end

  def apply(scope)
    scope = programs(scope)
    scope = scope.where(country_code: list("country").map(&:upcase)) if given?("country")
    scope = scope.where(github_login: list("github_username").map(&:downcase)) if given?("github_username")
    scope = scope.where(email: User.where(slack_id: list("slack_id").map(&:upcase)).where.not(email: nil).select(:email)) if given?("slack_id")
    scope = scope.where("split_part(canonical_code_url, '/', 1) IN (?)", list("code_host").map(&:downcase)) if given?("code_host")
    scope = presence(scope, "has_demo", scope.where.not(playable_url: [ nil, "" ]), scope.where(playable_url: [ nil, "" ]))
    scope = presence(scope, "has_screenshot", scope.where("screenshots <> '[]'"), scope.where("screenshots = '[]'"))
    RANGES.reduce(scope) do |result, (name, column)|
      next result unless given?(name)

      type = { hours_spent: :decimal, github_stars: :integer }.fetch(column, :datetime)
      self.class.range(result, name, column, @params[name], type)
    end
  end

  private

  def given?(name)
    @params.key?(name)
  end

  def list(name)
    value = @params[name]
    self.class.invalid(name, "#{name} must be text") unless value.is_a?(String)
    value.split(",").map(&:strip).compact_blank.presence || self.class.invalid(name, "#{name} can't be empty")
  end

  def programs(scope)
    return scope unless given?("program")

    excluded, included = list("program").partition { |name| name.start_with?("-") }
    excluded.map! { |name| YswsProjectEntry.program_slug(name.delete_prefix("-")) }
    included.map! { |name| YswsProjectEntry.program_slug(name) }
    scope = scope.where(program_slug: included) if included.any?
    excluded.any? ? scope.where("program_slug IS NULL OR program_slug NOT IN (?)", excluded) : scope
  end

  def presence(scope, name, present, blank)
    return scope unless given?(name)

    case @params[name]
    when "true" then present
    when "false" then blank
    else self.class.invalid(name, "#{name} must be true or false")
    end
  end
end
