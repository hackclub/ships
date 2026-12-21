# images are no longer stored; kept so existing api clients still get a working url
module Api
  module V1
    class CachedImagesController < Api::V1::ApplicationController
      # GET /api/v1/cached_images/:airtable_id
      def show
        render json: { cached: true, url: api_v1_screenshot_path(params[:id]) }
      end
    end
  end
end
