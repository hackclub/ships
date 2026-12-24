class ApiKeysController < ApplicationController
  before_action :require_login
  before_action :refuse_while_impersonating

  def index
  end

  def create
    @api_key = current_user.api_keys.build(params.require(:api_key).permit(:name, scopes: []))
    if @api_key.save
      # rendered instead of redirecting, because the key can't be shown again
      response.headers["Cache-Control"] = "no-store"
      render :index, status: :created
    else
      redirect_to api_keys_path, alert: @api_key.errors.full_messages.to_sentence
    end
  end

  def destroy
    current_user.api_keys.find(params[:id]).destroy!
    redirect_to api_keys_path, notice: "API key deleted."
  end

  private

  def refuse_while_impersonating
    redirect_to docs_path, alert: "You can't manage someone else's API keys." if impersonating?
  end
end
