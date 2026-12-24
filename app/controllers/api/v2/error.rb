module Api
  module V2
    class Error < StandardError
      STATUSES = {
        invalid_parameter: 400, unauthenticated: 401, forbidden: 403, not_found: 404,
        validation_failed: 422, internal: 500, unavailable: 503
      }.freeze

      attr_reader :code, :param

      def initialize(code, message, param: nil)
        super(message)
        @code = code
        @param = param
      end

      def status
        STATUSES.fetch(code)
      end
    end
  end
end
