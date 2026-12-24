class RefreshYswsEntriesExportJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "refresh", duration: 10.minutes, on_conflict: :discard

  def perform
    [ true, false ].each { |boba| YswsEntriesExport.new(all: true, boba: boba).refresh }
    ShipsExport.refresh if SyncState.ready?
  end
end
