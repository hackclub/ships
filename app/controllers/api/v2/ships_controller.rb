module Api
  module V2
    class ShipsController < BaseController
      SORTS = ShipFilter::RANGES
      MAX_LOOKUPS = 100
      MAX_URL_LENGTH = 100_000
      MAX_RELATED = 20
      MAX_MATCHES = 100

      accepts index: %w[limit cursor sort order] + ShipFilter::PARAMS, changes: %w[limit cursor], lookup: %w[code_url], lookup_many: %w[code_urls], screenshot: %w[size]
      requires_sync
      requires_key "read", only: %i[lookup_many mentions]

      def index
        order = choice_param(:order, %w[asc desc], "desc")
        column = SORTS.fetch(choice_param(:sort, SORTS.keys, "approved_at"))
        render_page(ShipFilter.apply(YswsProjectEntry.active, request.query_parameters), column, order) { |entries| ShipSerializer.many(entries) }
      end

      def show
        render_data ShipSerializer.one(entry)
      end

      def changes
        limit = number_param(:limit, DEFAULT_LIMIT, 1..MAX_LIMIT)
        cursor = change_cursor
        rows = YswsProjectEntry.changed_since(cursor).order(:change_seq).limit(limit + 1).to_a
        more = rows.size > limit
        rows = rows.first(limit)
        ships = ShipSerializer.many(rows.reject(&:deleted_at)).index_by { |ship| ship[:id] }

        render_data(
          rows.map { |row| (ship = ships[row.airtable_id]) ? { type: "upsert", id: row.airtable_id, ship: ship } : { type: "remove", id: row.airtable_id } },
          pagination: { next_cursor: (rows.last&.change_seq || cursor).to_s, has_more: more }
        )
      end

      def lookup
        render_data find_by_code_urls([ text_param(:code_url, max: MAX_URL_LENGTH) ]).first
      end

      def lookup_many
        urls = params[:code_urls]
        unless urls.is_a?(Array) && urls.size.between?(1, MAX_LOOKUPS) && urls.all? { |url| url.is_a?(String) && url.length <= MAX_URL_LENGTH }
          invalid(:code_urls, "code_urls must be a list of 1 to #{MAX_LOOKUPS} URLs")
        end
        render_data find_by_code_urls(urls)
      end

      def screenshot
        size = choice_param(:size, AirtableScreenshots::SIZES) if params.key?(:size)
        url = AirtableScreenshots.url(entry, Integer(params[:index], 10), size)
        raise ActiveRecord::RecordNotFound unless url

        expires_in 30.minutes
        redirect_to url, allow_other_host: true
      end

      def mentions
        raise Error.new(:forbidden, "You can only see mentions of your own ships") unless entry.email.present? && entry.email == current_user.email

        found = ProjectMentions.cached(entry)
        unless found&.key?(:mentions)
          response.headers["Retry-After"] = found ? "60" : "5"
          raise Error.new(:unavailable, found ? "Mentions couldn't be loaded, try again in a minute" : "Mentions are being loaded, try again in a few seconds")
        end

        render_data(found[:mentions].map do |mention|
          {
            source: mention["Source"], date: mention["Date"], headline: mention["Headline"], url: mention["URL"],
            engagement_count: mention["Engagement Count"], engagement_type: mention["Engagement Type"]
          }
        end)
      end

      private

      def entry
        @entry ||= YswsProjectEntry.active.find_by!(airtable_id: params[:id])
      end

      def change_cursor
        return 0 unless params.key?(:cursor)

        cursor = Integer(params[:cursor].to_s, 10, exception: false)
        cursor&.between?(0, 2**62) ? cursor : invalid(:cursor, "cursor must be a next_cursor from this endpoint")
      end

      def find_by_code_urls(urls)
        parsed = urls.map { |url| CodeUrl.new(url) }
        parsed.zip(urls) { |code_url, url| invalid(params.key?(:code_urls) ? :code_urls : :code_url, "#{url.truncate(100)} isn't a URL") unless code_url.canonical }

        synced_at = ShipSerializer.time(SyncState.last_synced_at)
        ships = entries_by_position(parsed, "canonical_code_url = wanted.canonical", MAX_MATCHES)
        related = entries_by_position(parsed, "repo_key = wanted.repo_key AND canonical_code_url != wanted.canonical", MAX_RELATED)
        found = parsed.each_index.map { |index| [ ships.fetch(index + 1, []), related.fetch(index + 1, []) ] }
        serialized = ShipSerializer.many(found.flatten.uniq).index_by { |ship| ship[:id] }

        urls.zip(parsed, found).map do |url, code_url, (ships, related)|
          {
            code_url: url, canonical_code_url: code_url.canonical, exists: ships.any?,
            ships: serialized.values_at(*ships.map(&:airtable_id)), related: serialized.values_at(*related.map(&:airtable_id)),
            synced_at: synced_at
          }
        end
      end

      # positions count from 1
      def entries_by_position(code_urls, condition, limit)
        matches = YswsProjectEntry.active.where(condition).order(Arel.sql("approved_at DESC NULLS LAST, id DESC")).limit(limit)
        YswsProjectEntry.find_by_sql([ <<~SQL, code_urls.map(&:canonical), code_urls.map(&:repo_key) ]).group_by(&:position)
          SELECT wanted.position, ships.*
          FROM unnest(ARRAY[?]::text[], ARRAY[?]::text[]) WITH ORDINALITY AS wanted(canonical, repo_key, position)
          CROSS JOIN LATERAL (#{matches.to_sql}) AS ships
          ORDER BY wanted.position, ships.approved_at DESC NULLS LAST, ships.id DESC
        SQL
      end
    end
  end
end
