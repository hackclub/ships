require "airtable_test_helper"

module MentionsTestHelper
  include AirtableTestHelper

  def with_memory_cache
    original, Rails.cache = Rails.cache, ActiveSupport::Cache::MemoryStore.new
    yield
  ensure
    Rails.cache = original
  end

  # Loads the given mentions into the cache of the last project.
  def load_mentions(mentions)
    with_airtable(
      [ 200, { records: [ { fields: { "Project Mentions - Links" => mentions.map.with_index { |_, i| "rec#{i}" } } } ] } ],
      *mentions.each_slice(100).map { |batch| [ 200, { records: batch.map { |fields| { fields: fields } } } ] }
    ) { LoadMentionsJob.perform_now(YswsProjectEntry.last) }
  end
end
