module Api
  module V2
    class ProgramsController < BaseController
      requires_sync

      def index
        render_data ShipStats.cached_overview[:programs]
      end

      def show
        program = ShipStats.cached_overview[:programs].find { |item| item[:id] == params[:id] } || raise(ActiveRecord::RecordNotFound)
        countries = ShipStats.cached("programs/#{program[:id]}", expires_in: 15.minutes) { ShipStats.countries(YswsProjectEntry.active.where(program_slug: program[:id])) }
        render_data program.merge(countries: countries)
      end
    end
  end
end
