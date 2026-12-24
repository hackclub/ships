import { Controller } from "@hotwired/stimulus"

export default class extends Controller {
  static targets = ["button", "status"]

  async cast({ params: { winner, loser } }) {
    this.toggle(true)
    this.statusTarget.textContent = "Saving your vote"

    try {
      const response = await fetch("/api/v1/voting/elo/vote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]')?.content
        },
        body: JSON.stringify({ winner_id: winner, loser_id: loser })
      })
      const data = await response.json()
      if (!response.ok) return this.fail(data.error || "Your vote wasn't saved. Try again.")

      window.location.reload()
    } catch {
      this.fail("Your vote wasn't saved. Check your connection and try again.")
    }
  }

  fail(message) {
    this.statusTarget.textContent = message
    this.toggle(false)
  }

  toggle(disabled) {
    this.buttonTargets.forEach((button) => (button.disabled = disabled))
  }
}
