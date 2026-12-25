import { Controller } from "@hotwired/stimulus"
import { Turbo } from "@hotwired/turbo-rails"

export default class extends Controller {
  connect() {
    this.timer = setTimeout(() => Turbo.visit(location.href, { action: "replace" }), 2000)
  }

  disconnect() {
    clearTimeout(this.timer)
  }
}
