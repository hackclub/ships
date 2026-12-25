class LoadMentionsJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: ->(entry) { entry.id }, duration: 5.minutes, on_conflict: :discard

  def perform(entry)
    ProjectMentions.load(entry)
  end
end
