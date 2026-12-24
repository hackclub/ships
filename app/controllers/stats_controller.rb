class StatsController < ApplicationController
  # Displays global statistics for all YSWS project entries.
  def index
    ProjectStats.fetch.each { |name, value| instance_variable_set("@#{name}", value) }
  end
end
