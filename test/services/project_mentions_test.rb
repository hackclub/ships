require "test_helper"
require "mentions_test_helper"

class ProjectMentionsTest < ActiveSupport::TestCase
  include MentionsTestHelper

  self.fixture_table_names = []

  setup { @entry = YswsProjectEntry.create!(airtable_id: "rec1", ysws: "Ships") }

  test "only asks for the project's own mentions, in batches" do
    with_memory_cache do
      requests = load_mentions(Array.new(101) { |i| { "Headline" => i.to_s, "Engagement Count" => i } })
      formulas = requests.map { |url| URI.decode_www_form(url.query).to_h["filterByFormula"] }
      assert_equal "OR(RECORD_ID()='rec1')", formulas.first
      assert_equal [ 1, 100, 1 ], formulas.map { |formula| formula.scan("RECORD_ID()").size }

      found = ProjectMentions.cached(@entry)
      assert_equal [ 101, "100", 5050 ], [ found[:mentions].size, found[:mentions].first["Headline"], found[:total_engagement] ]
    end
  end

  test "a project without mentions" do
    with_memory_cache do
      assert_equal 1, with_airtable([ 200, { records: [ { fields: {} } ] } ]) { ProjectMentions.load(@entry) }.size
      assert_empty ProjectMentions.cached(@entry)[:mentions]
    end
  end

  test "remembers a failure" do
    with_memory_cache do
      assert_raises(HackclubAirtable::Error) { with_airtable([ 403, {} ]) { ProjectMentions.load(@entry) } }
      assert_equal({ failed: true }, ProjectMentions.cached(@entry))
    end
  end
end
