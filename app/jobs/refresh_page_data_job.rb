# Rebuilds what the public pages read, so that no visitor has to wait for it.
class RefreshPageDataJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "refresh", duration: 10.minutes, on_conflict: :discard

  def perform
    ProjectStats.refresh
    GlobeExport.new.refresh
    [ true, false ].each { |boba| YswsEntriesExport.new(all: false, boba: boba).refresh }
  end
end
