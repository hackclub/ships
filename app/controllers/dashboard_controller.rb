class DashboardController < ApplicationController
  before_action :require_login

  def index
    @users_entries = YswsProjectEntry.active.where(email: current_user.email)
      .order(YswsProjectEntry.arel_table[:approved_at].desc.nulls_first).to_a
  end
end
