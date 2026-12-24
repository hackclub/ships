# Turns changes to ships into webhook deliveries.
class ShipEventsJob < ApplicationJob
  queue_as :default
  limits_concurrency to: 1, key: "events", duration: 30.minutes, on_conflict: :discard
  # a sync can be writing the same ships
  retry_on ActiveRecord::Deadlocked, wait: 10.seconds, attempts: 5

  # the change feed holds back the last minute
  DELAY = 90.seconds
  BATCH_SIZE = 500
  # a bulk edit in airtable shouldn't turn into a flood, subscribers can read /ships/changes instead
  FLOOD = 2000

  def perform
    return unless SyncState.ready?

    state = SyncState.find_or_initialize_by(name: "events")
    return start_from_now(state) unless state.cursor

    flood = YswsProjectEntry.changed_since(state.cursor).count > FLOOD
    webhooks = Webhook.active.includes(:user).reject { |webhook| flood && webhook.scope == "all" }

    loop do
      entries = YswsProjectEntry.changed_since(state.cursor).order(:change_seq).limit(BATCH_SIZE).to_a
      break if entries.empty?

      deliver(entries, webhooks, state)
    end
  end

  private

  def start_from_now(state)
    cursor = YswsProjectEntry.last_settled_change_seq
    YswsProjectEntry.active.where(change_seq: ..cursor, announced: false).in_batches(of: BATCH_SIZE).update_all(announced: true)
    state.update!(cursor: cursor)
  end

  def deliver(entries, webhooks, state)
    ships = ShipSerializer.many(entries).index_by { |ship| ship[:id] }
    rows = entries.flat_map do |entry|
      next [] unless (event = event_for(entry))

      ship = event == "ship.removed" ? { id: entry.airtable_id } : ships[entry.airtable_id]
      webhooks.select { |webhook| webhook.wants?(event, entry) }.map { |webhook| WebhookDelivery.build_attributes(webhook, event, { ship: ship }) }
    end

    ids = WebhookDelivery.transaction do
      removed, kept = entries.partition(&:deleted_at)
      YswsProjectEntry.where(id: kept).update_all(announced: true)
      YswsProjectEntry.where(id: removed).update_all(announced: false)
      state.update!(cursor: entries.last.change_seq)
      rows.any? ? WebhookDelivery.insert_all!(rows).rows.flatten : []
    end
    ActiveJob.perform_all_later(ids.map { |id| DeliverWebhookJob.new(id) })
  end

  def event_for(entry)
    return ("ship.removed" if entry.announced?) if entry.deleted_at

    entry.announced? ? "ship.updated" : "ship.approved"
  end
end
