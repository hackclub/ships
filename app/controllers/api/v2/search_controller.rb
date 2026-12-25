module Api
  module V2
    class SearchController < BaseController
      MAX_PAGE = 100

      accepts index: %w[q page per_page] + ShipFilter::PARAMS, autocomplete: %w[q type limit]
      requires_sync

      def index
        page = number_param(:page, 1, 1..MAX_PAGE)
        per_page = number_param(:per_page, 20, 1..MAX_LIMIT)
        results, scores, total = ShipSearch.new(text_param(:q)).results(ShipFilter.apply(YswsProjectEntry.active, request.query_parameters), page: page, per_page: per_page)
        ships = ShipSerializer.many(results)

        render_data(ships.zip(scores).map { |ship, score| ship.merge(score: score.to_f.round(4)) }, pagination: { page: page, per_page: per_page, total: total })
      end

      def autocomplete
        type = choice_param(:type, ShipSearch::SUGGESTIONS.keys)
        render_data ShipSearch.new(text_param(:q, max: 64)).suggest(type, number_param(:limit, 10, 1..25))
      end
    end
  end
end
