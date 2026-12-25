class YswsEntriesController < ApplicationController
  MAX_MENTIONS = 100

  before_action :require_login

  # Shows where a project was mentioned online. The page reloads itself until the mentions are in.
  def fetch_virality
    @entry = YswsProjectEntry.active.find(params[:id])
    return head(:forbidden) unless @entry.email == current_user.email

    if params[:refresh].present?
      ProjectMentions.forget(@entry)
      return redirect_to(fetch_virality_path(@entry))
    end

    @found = ProjectMentions.cached(@entry)
  end
end
