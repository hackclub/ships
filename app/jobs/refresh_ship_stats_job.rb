class RefreshShipStatsJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "stats", duration: 10.minutes, on_conflict: :discard

  def perform
    ShipStats.refresh if SyncState.ready?
  end
end
