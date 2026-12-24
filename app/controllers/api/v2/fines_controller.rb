module Api
  module V2
    class FinesController < BaseController
      MAX_SHIPS = 25

      accepts index: %w[limit cursor program date]
      requires_sync

      def index
        scope = Fine.all
        scope = scope.where(program_slug: YswsProjectEntry.program_slug(text_param(:program))) if params.key?(:program)
        scope = ShipFilter.range(scope, "date", :date, request.query_parameters["date"], :date) if params.key?(:date)

        render_page(scope, :date, "desc") do |fines|
          removed = removed_ships(fines)
          fines.map do |fine|
            {
              id: fine.transaction_id, amount_cents: fine.amount_cents, memo: fine.memo, date: fine.date.iso8601,
              program: ShipSerializer.program(fine.program_slug, fine.program_name),
              possible_ships: nearby(removed, fine).map { |ship| { id: ship.airtable_id, code_url: ship.code_url, removed_at: ShipSerializer.time(ship.deleted_at) } }
            }
          end
        end
      end

      private

      def removed_ships(fines)
        return {} if fines.empty?

        dates = fines.map(&:date)
        YswsProjectEntry.deleted.where(program_slug: fines.map(&:program_slug).compact.uniq, deleted_at: (dates.min - 1).beginning_of_day..(dates.max + 1).end_of_day)
          .select(:airtable_id, :code_url, :program_slug, :deleted_at).order(:deleted_at, :id).group_by(&:program_slug)
      end

      def nearby(removed, fine)
        removed.fetch(fine.program_slug, []).select { |ship| (ship.deleted_at.to_date - fine.date).abs <= 1 }.first(MAX_SHIPS)
      end
    end
  end
end
