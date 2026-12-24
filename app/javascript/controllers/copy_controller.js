import { Controller } from "@hotwired/stimulus"

export default class extends Controller {
  static values = { text: String }

  connect() {
    this.label = this.element.textContent
  }

  async copy() {
    try {
      await navigator.clipboard.writeText(this.textValue)
      this.element.textContent = "Copied"
    } catch {
      this.element.textContent = "Couldn't copy"
    }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => (this.element.textContent = this.label), 2000)
  }

  disconnect() {
    clearTimeout(this.timer)
    this.element.textContent = this.label
  }
}
