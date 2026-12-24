module Api
  module V2
    class ProgramsController < BaseController
      requires_sync

      def index
        render_data cached("programs") { ShipStats.programs }
      end

      def show
        program = cached("programs") { ShipStats.programs }.find { |item| item[:id] == params[:id] } || raise(ActiveRecord::RecordNotFound)
        countries = cached("programs/#{program[:id]}") { ShipStats.countries(YswsProjectEntry.active.where(program_slug: program[:id])) }
        render_data program.merge(countries: countries)
      end
    end
  end
end
