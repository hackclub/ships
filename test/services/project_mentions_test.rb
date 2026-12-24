require "test_helper"
require "airtable_test_helper"

class ProjectMentionsTest < ActiveSupport::TestCase
  include AirtableTestHelper

  self.fixture_table_names = []

  test "groups mentions by project" do
    with_airtable([ 200, { records: [
      { fields: { "Headline" => "A", "Engagement Count" => 3, "YSWS Approved Project" => [ "rec1" ] } },
      { fields: { "Headline" => "B", "Engagement Count" => 4, "YSWS Approved Project" => [ "rec1", "rec2" ] } },
      { fields: { "Headline" => "C" } }
    ] } ]) do
      mentions = ProjectMentions.for(YswsProjectEntry.new(airtable_id: "rec1"))
      assert_equal %w[A B], mentions[:mentions].pluck("Headline")
      assert_equal 7, mentions[:total_engagement]
    end
  end
end
