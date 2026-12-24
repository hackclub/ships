module Api
  module V2
    class UsersController < BaseController
      accepts lookup: %w[github_username], ships: %w[limit cursor]
      requires_sync

      def show
        render_data UserProfile.for(entries_of(params[:id])).presence || raise(ActiveRecord::RecordNotFound)
      end

      def lookup
        entries = YswsProjectEntry.active.where(github_login: text_param(:github_username).downcase)
        render_data UserProfile.for(entries).presence || raise(ActiveRecord::RecordNotFound)
      end

      def ships
        render_page(entries_of(params[:id]), :approved_at, "desc") { |entries| ShipSerializer.many(entries) }
      end

      private

      def entries_of(slack_id)
        YswsProjectEntry.active.where(email: User.where(slack_id: slack_id.upcase).where.not(email: nil).select(:email))
      end
    end
  end
end
