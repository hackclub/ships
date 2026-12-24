class FetchScreenshotsJob < ApplicationJob
  queue_as :default

  # Fetches screenshot URLs from Airtable for entries missing them.
  #
  # @param entry_ids [Array<Integer>] The IDs of entries to update.
  def perform(entry_ids = nil)
    entries = if entry_ids.present?
      YswsProjectEntry.where(id: entry_ids)
    else
      YswsProjectEntry.active.where(screenshot_url: [ nil, "" ])
    end

    entries.where.not(airtable_id: nil).find_each do |entry|
      screenshot_url = HackclubAirtable.screenshot_url(HackclubAirtable.find("Approved Projects", entry.airtable_id))
      entry.update_column(:screenshot_url, screenshot_url) if screenshot_url.present?
    end
  end
end
