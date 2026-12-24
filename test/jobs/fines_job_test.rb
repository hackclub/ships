require "test_helper"

class FinesJobTest < ActiveJob::TestCase
  self.fixture_table_names = []

  test "reads the program from hand typed memos" do
    {
      "Transfer from YSWS - Haven" => "haven", "Transfer from Fines to YSWS \u2013 FuseRing" => "fusering", "Transfer from Snowglobe - YSWS" => "snowglobe",
      "Transfer from YSWS Cubed" => "yswscubed", "Transfer from YSWS - The Carnival" => "carnival", "Transfer from YSWS - 8-pin-grant" => "8pingrant", "Something else" => ""
    }.each { |memo, key| assert_equal key, FinesJob.program_key(memo), memo }
  end

  test "stores each settled transaction once and matches programs" do
    YswsProjectEntry.create!(airtable_id: "rec1", ysws: "Off-Track")
    transactions = [ { "id" => "txn_1", "amount_cents" => 500, "memo" => "Transfer from off track", "date" => "2026-12-01", "pending" => false },
                     { "id" => "txn_2", "amount_cents" => 500, "memo" => "Transfer from Nobody", "date" => "2026-12-01", "pending" => false },
                     { "id" => "txn_3", "amount_cents" => 500, "memo" => "x", "date" => "2026-12-01", "pending" => true } ]
    job = FinesJob.new
    job.define_singleton_method(:fetch) { |_page| transactions }
    2.times { job.perform }
    assert_equal [ [ "txn_1", "off-track", "Off-Track" ], [ "txn_2", nil, nil ] ], Fine.order(:transaction_id).pluck(:transaction_id, :program_slug, :program_name)
  end
end
