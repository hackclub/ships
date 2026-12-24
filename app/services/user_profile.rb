# What a person has shipped, from the entries that belong to them.
class UserProfile
  def self.for(entries)
    totals = ShipStats.totals(entries)
    return if totals[:ships].zero?

    accounts = slack_accounts(entries)
    # repos are often shared, so only name one person when there is nobody else it could be
    account = accounts.sole if accounts.one?
    {
      slack_id: account&.fetch(:slack_id),
      display_name: account&.fetch(:display_name),
      ambiguous: accounts.many?,
      slack_accounts: accounts,
      github_usernames: entries.where.not(github_login: nil).group(:github_login).order(Arel.sql("COUNT(*) DESC, github_login")).limit(50).pluck(:github_login),
      programs: ShipStats.programs(entries).map { |program| program.slice(:id, :name, :ships, :hours) },
      totals: totals.slice(:ships, :hours, :github_stars),
      first_approved_at: ShipSerializer.time(entries.minimum(:approved_at)),
      last_approved_at: ShipSerializer.time(entries.maximum(:approved_at))
    }
  end

  def self.slack_accounts(entries)
    entries.joins("JOIN users ON users.email = ysws_project_entries.email").where.not(users: { slack_id: [ nil, "" ] })
      .group("users.slack_id").order(Arel.sql("COUNT(*) DESC, users.slack_id")).limit(50)
      .pluck(Arel.sql("users.slack_id, MAX(users.display_name_from_slack), COUNT(DISTINCT ysws_project_entries.id)"))
      .map { |slack_id, name, ships| { slack_id: slack_id, display_name: name.presence, ships: ships } }
  end
  private_class_method :slack_accounts
end
