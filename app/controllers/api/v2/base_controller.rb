module Api
  module V2
    class BaseController < ActionController::API
      MAX_LIMIT = 100
      DEFAULT_LIMIT = 50

      wrap_parameters false
      class_attribute :accepted_params, default: {}

      before_action :check_key, :check_params

      rescue_from(StandardError) do |error|
        Rails.error.report(error, handled: false)
        logger.error(error.full_message(highlight: false))
        render_error(Error.new(:internal, "Something went wrong on our side"))
      end
      rescue_from(Error) { |error| render_error(error) }
      rescue_from(ActiveRecord::RecordNotFound) { render_error(Error.new(:not_found, "Not found")) }
      rescue_from(ActiveRecord::RecordInvalid) do |error|
        render_error(Error.new(:validation_failed, error.record.errors.full_messages.to_sentence, param: error.record.errors.first&.attribute))
      end
      rescue_from(ActionDispatch::Http::Parameters::ParseError, ActionController::BadRequest) do
        render_error(Error.new(:invalid_parameter, "The request couldn't be parsed"))
      end
      rescue_from(ActiveModel::RangeError) { render_error(Error.new(:invalid_parameter, "A number is out of range")) }

      class << self
        # Declares which parameters an action takes. Anything else is an error.
        def accepts(**actions)
          self.accepted_params = accepted_params.merge(actions.stringify_keys)
        end

        def requires_key(scope, **options)
          before_action(-> { require_scope(scope) }, **options)
        end

        def requires_sync(**options)
          before_action(:require_sync, **options)
        end
      end

      private

      def api_key
        ApiKey.from_request(request)
      end

      def current_user
        api_key&.user
      end

      def check_key
        api_key&.used!
        raise Error.new(:unauthenticated, "This API key isn't valid") if request.authorization.present? && api_key.nil?
      end

      def require_scope(scope)
        raise Error.new(:unauthenticated, "This needs an API key") unless api_key
        raise Error.new(:forbidden, "This API key needs the #{scope} scope") unless api_key.scopes.include?(scope)
      end

      def require_sync
        return if SyncState.ready?

        response.headers["Retry-After"] = "300"
        raise Error.new(:unavailable, "The first sync hasn't finished yet")
      end

      def check_params
        given = request.query_parameters.merge(request.request_parameters)
        unknown = given.keys - accepted_params.fetch(action_name, [])
        invalid(unknown.first, "#{unknown.first} isn't a parameter of this endpoint") if unknown.any?
        invalid(nil, "Parameters can't contain null bytes") if given.to_json.include?("\\u0000")
      end

      def invalid(param, message)
        raise Error.new(:invalid_parameter, message, param: param)
      end

      def render_data(data, **extra)
        render json: { data: data, **extra }
      end

      def render_error(error)
        render status: error.status, json: {
          error: { code: error.code, message: error.message, param: error.param, request_id: request.request_id }
        }
      end

      def text_param(name, max: 200)
        value = params[name]
        invalid(name, "#{name} is required") unless value.is_a?(String) && value.present?
        invalid(name, "#{name} is too long") if value.length > max
        value.strip
      end

      def number_param(name, default, range)
        return default unless params.key?(name)

        value = Integer(params[name].to_s, 10, exception: false)
        range.cover?(value) ? value : invalid(name, "#{name} must be between #{range.min} and #{range.max}")
      end

      def choice_param(name, choices, default = nil)
        value = params.fetch(name, default)
        choices.include?(value) ? value : invalid(name, "#{name} must be #{choices.to_sentence(two_words_connector: " or ", last_word_connector: " or ")}")
      end

      def cached(name, &)
        Rails.cache.fetch("v2/#{name}", expires_in: 15.minutes, &)
      end

      # Renders one page of a scope, continuing after the last row of the previous one. Blank values sort last.
      def render_page(scope, column, order, &serialize)
        limit = number_param(:limit, DEFAULT_LIMIT, 1..MAX_LIMIT)
        table = scope.klass.quoted_table_name
        sort = "#{table}.#{scope.connection.quote_column_name(column)}"

        if (value, id = decode_cursor(scope.klass, column, order))
          after = order == "desc" ? "<" : ">"
          scope = if value.nil?
            scope.where("#{sort} IS NULL AND #{table}.id #{after} ?", id)
          else
            scope.where("(#{sort}, #{table}.id) #{after} (?, ?) OR #{sort} IS NULL", value, id)
          end
        end

        rows = scope.order(Arel.sql("#{sort} #{order} NULLS LAST, #{table}.id #{order}")).limit(limit + 1).to_a
        more = rows.size > limit
        rows = rows.first(limit)
        render_data(serialize.call(rows), pagination: { next_cursor: (encode_cursor(rows.last, column, order) if more), has_more: more })
      end

      def encode_cursor(row, column, order)
        value = row[column]
        value = value.utc.iso8601(6) if value.is_a?(Time)
        Base64.urlsafe_encode64([ column, order, value&.to_s, row.id ].to_json, padding: false)
      end

      def decode_cursor(model, column, order)
        return unless params.key?(:cursor)

        cursor_column, cursor_order, value, id = JSON.parse(Base64.urlsafe_decode64(params[:cursor].to_s))
        cast = model.type_for_attribute(column).cast(value)
        valid = cursor_column == column.to_s && cursor_order == order && id.is_a?(Integer) && cast.nil? == value.nil?
        valid ? [ cast, id ] : raise(ArgumentError)
      rescue ArgumentError, JSON::ParserError, TypeError, NoMethodError
        invalid(:cursor, "cursor isn't valid here, pass next_cursor back with the same sort and order")
      end
    end
  end
end
