import { describeCountry } from "./countries";
import { escapeHtml, externalLink, prefersLessMotion, shipName } from "./utils";

const KEPT_SCREENSHOTS = 6;
const screenshots = new Map<string, HTMLImageElement>();

/** Starts loading a ship's screenshot, or returns the one already loading. */
export function loadScreenshot(ship: any): HTMLImageElement | null {
    if (!ship.screenshot) return null;

    let image = screenshots.get(ship.id);
    if (!image) {
        image = new Image();
        image.alt = "";
        image.src = `/api/v1/screenshots/${encodeURIComponent(ship.id)}?size=large`;
        image.addEventListener("error", () => screenshots.delete(ship.id));
    }
    screenshots.delete(ship.id);
    screenshots.set(ship.id, image);
    if (screenshots.size > KEPT_SCREENSHOTS) screenshots.delete(screenshots.keys().next().value!);
    return image;
}

function countryHtml(country: string) {
    const { name, flag } = describeCountry(country);
    const image = flag ? `<img class="country-flag" src="${flag}" alt="" onerror="this.remove()"> ` : "";
    return image + escapeHtml(name);
}

function buildCard(ship: any, older: boolean, onClose: () => void) {
    const name = shipName(ship);
    const closeLabel = older ? "Close" : "Back to globe";
    const shippedIn = older && ship.approved_at
        ? new Date(ship.approved_at * 1000).toLocaleDateString("en", { month: "long", year: "numeric" })
        : "";
    const facts = [
        name === ship.ysws ? "" : escapeHtml(ship.ysws),
        ship.country ? countryHtml(ship.country) : "",
        ship.hours ? `${ship.hours} ${ship.hours === 1 ? "hour" : "hours"}` : "",
        shippedIn,
    ];
    const links = [externalLink(ship.demo_url, "Demo"), externalLink(ship.code_url, "Code")].filter(Boolean);

    const card = document.createElement("article");
    card.innerHTML = `
<button type="button" class="close" aria-label="${closeLabel}" title="${closeLabel}">
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
</button>
<h2>${escapeHtml(name)}</h2>
<p class="muted">${facts.filter(Boolean).join(", ")}</p>
<p>${escapeHtml(ship.description)}</p>
${links.length ? `<p class="actions">${links.join("")}</p>` : ""}
`;
    const close = card.querySelector("button")!;
    close.addEventListener("click", onClose);

    const image = loadScreenshot(ship);
    if (image) {
        const frame = document.createElement("div");
        frame.className = "screenshot";
        frame.append(image);
        close.after(frame);
        const loaded = () => frame.classList.add("loaded");
        if (image.complete && image.naturalWidth) loaded();
        else {
            image.addEventListener("load", loaded, { once: true });
            image.addEventListener("error", () => frame.remove(), { once: true });
        }
    }
    return card;
}

/** Swaps the card for another ship's, or takes it away. */
export function showCard(ship: any | null, older: boolean, onClose: () => void) {
    const details = document.getElementById("details")!;
    const animated = !prefersLessMotion();

    for (const card of details.querySelectorAll<HTMLElement>("article:not([inert])")) {
        if (!animated) {
            card.remove();
            continue;
        }
        card.inert = true;
        card.animate(
            { transform: ship ? "translateX(-110%) rotate(-7deg)" : "translateY(1.5rem)", opacity: 0 },
            { duration: ship ? 320 : 200, easing: "ease-in", fill: "forwards" },
        ).onfinish = () => card.remove();
    }
    if (!ship) return;

    const card = buildCard(ship, older, onClose);
    details.append(card);
    if (animated) {
        card.animate(
            [
                { transform: "translateY(5rem) rotate(5deg) scale(0.92)", opacity: 0 },
                { opacity: 1, offset: 0.4 },
                { transform: "none", opacity: 1 },
            ],
            { duration: 600, easing: "cubic-bezier(0.2, 1.3, 0.4, 1)" },
        );
    }
}
