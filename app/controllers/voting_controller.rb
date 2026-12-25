# Frontend controller for voting UI pages.
class VotingController < ApplicationController
  before_action :require_login

  # GET /vote - ELO voting page (compare two projects)
  def index
    @projects = YswsProjectEntry.matchup_for(current_user)
  end

  # GET /vote/rate - Category rating page (rate one project at a time)
  # Temporarily disabled
  def rate
    redirect_to vote_path, notice: "Project rating is temporarily disabled."
  end

  # GET /vote/leaderboard - Combined leaderboards page
  def leaderboard
    @min_elo_matches = params.fetch(:min_elo_matches, 5).to_i
    @min_ratings = params.fetch(:min_ratings, 3).to_i
    @limit = params.fetch(:limit, 25).to_i.clamp(1, 100)

    @elo_leaders = YswsProjectEntry.active
      .where("elo_matches_count >= ?", @min_elo_matches)
      .order(elo_rating: :desc)
      .limit(@limit)

    @rating_leaders = YswsProjectEntry.active
      .where("ratings_median IS NOT NULL AND ratings_count >= ?", @min_ratings)
      .order(ratings_median: :desc, ratings_count: :desc)
      .limit(@limit)
  end
end
