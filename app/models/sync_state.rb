# When each background sync last finished, and how far it got.
class SyncState < ApplicationRecord
  def self.finish(name, at)
    upsert({ name: name, finished_at: at }, unique_by: :name)
  end

  # nothing can be looked up reliably until every entry has been synced once
  def self.ready?
    exists?(name: "full")
  end

  def self.last_synced_at
    where(name: %w[full recent]).maximum(:finished_at)
  end
end
