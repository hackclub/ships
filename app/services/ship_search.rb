# Full text search, with trigram matching so typos still find something.
class ShipSearch
  FILTERS = { "user" => "github_username", "slack" => "slack_id" }.freeze
  SUGGESTIONS = { "user" => :suggest_users, "program" => :suggest_programs, "project" => :suggest_projects }.freeze

  def initialize(query)
    @filters = {}
    @query = query.gsub(/\b(user|slack):(\S+)/) { @filters[FILTERS[$1]] = $2; "" }.squish
  end

  # @return [Array(Array<YswsProjectEntry>, Array<Numeric>, Integer)] One page of ships, their scores, and how many match in total.
  def results(scope, page:, per_page:)
    scope = ShipFilter.apply(scope, @filters)
    scope = scope.merge(matches) if @query.present?
    hits = page_of_hits(scope.select(:id, :approved_at, score), per_page, (page - 1) * per_page)
    total = hits.first&.last || (page > 1 ? scope.count : 0)
    [ YswsProjectEntry.in_order_of(:id, hits.map(&:first)).to_a, hits.map(&:second), total ]
  end

  def suggest(type, limit)
    send(SUGGESTIONS.fetch(type), limit)
  end

  private

  def page_of_hits(matched, limit, offset)
    YswsProjectEntry.transaction do
      # at the default cost postgres skips the indexes and unpacks every ship's search_vector
      YswsProjectEntry.connection.execute("SET LOCAL random_page_cost = 1.1")
      YswsProjectEntry.with(matches: matched).from("matches").order(Arel.sql("score DESC, approved_at DESC NULLS LAST, id DESC")).limit(limit).offset(offset)
        .pluck(Arel.sql("id"), Arel.sql("score"), Arel.sql("(SELECT COUNT(*) FROM matches)"))
    end
  end

  def sql(template)
    YswsProjectEntry.sanitize_sql([ template, { q: @query, like: "%#{YswsProjectEntry.sanitize_sql_like(@query)}%", prefix: "#{YswsProjectEntry.sanitize_sql_like(@query)}%" } ])
  end

  def matches
    # looked up separately, a subquery inside the OR makes postgres scan every ship
    emails = User.where(sql("display_name_from_slack % :q")).where.not(email: nil).pluck(:email)
    YswsProjectEntry.where(sql("search_vector @@ websearch_to_tsquery('english', :q) OR repo_name % :q OR repo_name ILIKE :like OR github_login % :q"))
      .or(YswsProjectEntry.where(email: emails))
  end

  def score
    return Arel.sql("0 AS score") if @query.blank?

    Arel.sql(sql(<<~SQL.squish))
      (ts_rank_cd(search_vector, websearch_to_tsquery('english', :q), 32) + similarity(COALESCE(repo_name, ''), :q) +
        similarity(COALESCE(github_login, ''), :q) / 2 + CASE WHEN LOWER(repo_name) = LOWER(:q) THEN 1 ELSE 0 END) AS score
    SQL
  end

  def suggest_users(limit)
    entries = YswsProjectEntry.active
    github = entries.where(sql("github_login ILIKE :like")).group(:github_login).order(Arel.sql(ranking("github_login"))).limit(limit)
      .pluck(Arel.sql("github_login, COUNT(*)")).map { |login, ships| suggestion("github_username", login, login, ships) }
    slack = entries.joins("JOIN users ON users.email = ysws_project_entries.email").where(sql("users.display_name_from_slack ILIKE :like")).where.not(users: { slack_id: [ nil, "" ] })
      .group("users.slack_id").order(Arel.sql(ranking("MAX(users.display_name_from_slack)"))).limit(limit)
      .pluck(Arel.sql("users.slack_id, MAX(users.display_name_from_slack), COUNT(*)")).map { |id, name, ships| suggestion("slack_id", id, name, ships) }
    (github + slack).sort_by { |item| [ item[:label].downcase.start_with?(@query.downcase) ? 0 : 1, -item[:ships] ] }.first(limit)
  end

  def suggest_programs(limit)
    YswsProjectEntry.active.where(sql("ysws ILIKE :like")).where.not(program_slug: nil).group(:program_slug).order(Arel.sql(ranking("MAX(ysws)"))).limit(limit)
      .pluck(Arel.sql("program_slug, mode() WITHIN GROUP (ORDER BY ysws), COUNT(*)")).map { |slug, name, ships| suggestion("program", slug, name, ships) }
  end

  def suggest_projects(limit)
    YswsProjectEntry.active.where(sql("repo_name ILIKE :like")).group(:canonical_code_url).order(Arel.sql(ranking("MAX(repo_name)"))).limit(limit)
      .pluck(Arel.sql("canonical_code_url, MAX(repo_name), COUNT(*)")).map { |url, name, ships| suggestion("canonical_code_url", url, name, ships) }
  end

  def ranking(column)
    sql("CASE WHEN #{column} ILIKE :prefix THEN 0 ELSE 1 END, COUNT(*) DESC, 1")
  end

  def suggestion(type, value, label, ships)
    { type: type, value: value, label: label, ships: ships }
  end
end
