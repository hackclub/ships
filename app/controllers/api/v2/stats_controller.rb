module Api
  module V2
    class StatsController < BaseController
      accepts timeseries: %w[interval program]
      requires_sync except: :sync_status

      def index
        render_data(cached("stats") { { totals: ShipStats.totals, programs: ShipStats.programs, countries: ShipStats.countries } })
      end

      def timeseries
        interval = choice_param(:interval, %w[day week month], "month")
        program = YswsProjectEntry.program_slug(text_param(:program)) if params.key?(:program)
        scope = program ? YswsProjectEntry.active.where(program_slug: program) : YswsProjectEntry.active
        raise ActiveRecord::RecordNotFound if program && !scope.exists?

        render_data cached("timeseries/#{interval}/#{program}") { ShipStats.timeseries(scope, interval) }
      end

      def sync_status
        render_data({
          ready: SyncState.ready?,
          last_synced_at: ShipSerializer.time(SyncState.last_synced_at),
          last_full_sync_at: ShipSerializer.time(SyncState.find_by(name: "full")&.finished_at),
          ships: YswsProjectEntry.active.count
        })
      end
    end
  end
end
