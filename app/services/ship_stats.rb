class ShipStats
  SHIPS = "COUNT(*)".freeze
  HOURS = "COALESCE(SUM(hours_spent), 0)".freeze
  SHIPPERS = "COUNT(DISTINCT LOWER(email))".freeze

  INTERVALS = %w[day week month].freeze
  # refreshed after every sync, so this only matters when syncs stop
  EXPIRES_IN = 1.day

  class << self
    # Computes everything that is slow to ask for, so no request has to wait for it.
    def refresh
      cached("stats", force: true) { overview }
      INTERVALS.each { |interval| cached("timeseries/#{interval}", force: true) { timeseries(YswsProjectEntry.active, interval) } }
    end

    def cached(name, expires_in: EXPIRES_IN, **options, &)
      Rails.cache.fetch("v2/#{name}", expires_in: expires_in, **options, &)
    end

    def cached_overview
      cached("stats") { overview }
    end

    def overview
      { totals: totals, programs: programs, countries: countries }
    end

    def totals(scope = YswsProjectEntry.active)
      ships, hours, stars, shippers, programs, countries = scope.pick(Arel.sql(
        "#{SHIPS}, #{HOURS}, COALESCE(SUM(github_stars), 0), #{SHIPPERS}, COUNT(DISTINCT program_slug), COUNT(DISTINCT country_code)"
      ))
      { ships: ships, hours: hours.to_f.round(1), github_stars: stars, shippers: shippers, programs: programs, countries: countries }
    end

    def programs(scope = YswsProjectEntry.active)
      # names that only differ in case or punctuation are one program, shown under its most common name
      rows = scope.where.not(program_slug: nil).group(:program_slug)
        .pluck(Arel.sql("program_slug, mode() WITHIN GROUP (ORDER BY ysws), #{SHIPS}, #{HOURS}, #{SHIPPERS}, MIN(approved_at), MAX(approved_at)"))
      rows.map do |slug, name, ships, hours, shippers, first, last|
        {
          id: slug, name: name, ships: ships, hours: hours.to_f.round(1), shippers: shippers,
          first_approved_at: ShipSerializer.time(first), last_approved_at: ShipSerializer.time(last)
        }
      end.sort_by { |program| [ -program[:ships], program[:id] ] }
    end

    def countries(scope = YswsProjectEntry.active)
      scope.where.not(country_code: nil).group(:country_code).pluck(Arel.sql("country_code, #{SHIPS}, #{HOURS}, #{SHIPPERS}"))
        .map { |code, ships, hours, shippers| { code: code, name: Country::NAMES[code], ships: ships, hours: hours.to_f.round(1), shippers: shippers } }
        .sort_by { |country| [ -country[:ships], country[:code] ] }
    end

    def timeseries(scope, interval)
      period = "date_trunc(#{scope.connection.quote(interval)}, approved_at)"
      scope.where.not(approved_at: nil).group(Arel.sql(period)).order(Arel.sql(period)).pluck(Arel.sql("#{period}, #{SHIPS}, #{HOURS}, #{SHIPPERS}"))
        .map { |start, ships, hours, shippers| { period: start.to_date.iso8601, ships: ships, hours: hours.to_f.round(1), shippers: shippers } }
    end
  end
end
