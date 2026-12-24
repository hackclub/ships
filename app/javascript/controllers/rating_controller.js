import { Controller } from "@hotwired/stimulus"

export default class extends Controller {
  static targets = ["button", "status"]
  static values = { project: Number }

  async submit(event) {
    event.preventDefault()
    const scores = Object.fromEntries([...new FormData(event.target)].map(([name, score]) => [name, Number(score)]))
    this.buttonTarget.disabled = true

    try {
      const response = await fetch("/api/v1/voting/ratings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]')?.content
        },
        body: JSON.stringify({ project_id: this.projectValue, ...scores })
      })
      const data = await response.json()
      if (!response.ok) return this.fail(data.error || "Your rating wasn't saved. Try again.")

      window.location.reload()
    } catch {
      this.fail("Your rating wasn't saved. Check your connection and try again.")
    }
  }

  fail(message) {
    this.statusTarget.textContent = message
    this.buttonTarget.disabled = false
  }
}
