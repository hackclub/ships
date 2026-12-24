# Copies the public HCB fines ledger and works out which program each fine belongs to.
class FinesJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "fines", duration: 10.minutes, on_conflict: :discard

  URL = "https://hcb.hackclub.com/api/v3/organizations/org_NOuVez/transactions".freeze
  PER_PAGE = 100
  MAX_PAGES = 100

  def perform
    (1..MAX_PAGES).each do |page|
      transactions = fetch(page)
      settled = transactions.reject { |transaction| transaction["pending"] || transaction["amount_cents"].zero? }
      rows = settled.map { |t| { transaction_id: t["id"], amount_cents: t["amount_cents"], memo: t["memo"], date: t["date"] } }
      added = rows.any? ? Fine.insert_all(rows, unique_by: :transaction_id).rows.size : 0
      break if transactions.size < PER_PAGE || added.zero?
    end
    match_programs
  end

  # Memos are typed by hand: "Transfer from YSWS - Haven", "Transfer from Fines to Haven - YSWS".
  def self.program_key(memo)
    name = memo.to_s[/\ATransfer from (?:Fines to )?(.+)\z/i, 1].to_s
    normalize(name.sub(/\AYSWS\s*[-\u2013]\s*/i, "").sub(/\s*[-\u2013]\s*YSWS\z/i, ""))
  end

  def self.normalize(name)
    name.downcase.gsub(/[^a-z0-9]/, "").delete_prefix("the")
  end

  private

  def fetch(page)
    response = Faraday.get(URL, { per_page: PER_PAGE, page: page }) { |request| request.options.timeout = 30 }
    raise "HCB returned #{response.status}" unless response.success?

    JSON.parse(response.body)
  end

  def match_programs
    programs = YswsProjectEntry.where.not(program_slug: nil).group(:program_slug).pluck(:program_slug, Arel.sql("mode() WITHIN GROUP (ORDER BY ysws)"))
      .to_h { |slug, name| [ self.class.normalize(name), { program_slug: slug, program_name: name } ] }
    Fine.find_each { |fine| fine.update!(programs.fetch(self.class.program_key(fine.memo), { program_slug: nil, program_name: nil })) }
  end
end
