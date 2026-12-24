module Api
  module V2
    class StatsController < BaseController
      accepts timeseries: %w[interval program]
      requires_sync except: :sync_status

      def index
        render_data ShipStats.cached_overview
      end

      def timeseries
        interval = choice_param(:interval, ShipStats::INTERVALS, "month")
        program = YswsProjectEntry.program_slug(text_param(:program)) if params.key?(:program)
        scope = program ? YswsProjectEntry.active.where(program_slug: program) : YswsProjectEntry.active
        raise ActiveRecord::RecordNotFound if program && !scope.exists?

        return render_data(ShipStats.cached("timeseries/#{interval}") { ShipStats.timeseries(scope, interval) }) unless program

        render_data ShipStats.cached("timeseries/#{interval}/#{program}", expires_in: 15.minutes) { ShipStats.timeseries(scope, interval) }
      end

      def sync_status
        render_data({
          ready: SyncState.ready?,
          last_synced_at: ShipSerializer.time(SyncState.last_synced_at),
          last_full_sync_at: ShipSerializer.time(SyncState.find_by(name: "full")&.finished_at),
          ships: SyncState.ready? ? ShipStats.cached_overview[:totals][:ships] : YswsProjectEntry.active.count
        })
      end
    end
  end
end
