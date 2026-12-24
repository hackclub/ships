module Api
  module V2
    class MetaController < BaseController
      skip_before_action :check_key, :check_params

      def openapi
        render json: ApiSpec.document
      end

      def not_found
        raise Error.new(:not_found, "There is no endpoint at #{request.method} #{request.path}")
      end
    end
  end
end
