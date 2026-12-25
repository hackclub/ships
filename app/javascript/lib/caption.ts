import { describeCountry } from "./countries";
import { escapeHtml, externalLink, prefersLessMotion, shipName } from "./utils";

const KEPT = 6;
const WIDEST = 2.2;
const TALLEST = 0.8;
const LONG_NAME = 28;
const NEEDS_THE = /^(United|Netherlands|Philippines|Bahamas|Maldives|Gambia|Dominican Republic|Isle of)|Islands$/;

/** Everything a caption shows that the globe's data doesn't have. */
interface Extras {
    image: HTMLImageElement | null;
    description: Promise<string>;
}
const extras = new Map<string, Extras>();

function loadImage(ship: any) {
    if (!ship.screenshot) return null;

    const image = new Image();
    image.alt = "";
    image.src = `/api/v1/screenshots/${encodeURIComponent(ship.id)}?size=large`;
    image.addEventListener("error", () => extras.delete(ship.id));
    return image;
}

async function loadDescription(ship: any): Promise<string> {
    const start = ship.description ?? "";
    if (ship.full_description || !start.endsWith("...")) return ship.full_description ?? start;

    try {
        const response = await fetch(`/api/v2/ships/${encodeURIComponent(ship.id)}`);
        if (!response.ok) throw new Error(`Failed to load the description: ${response.status}`);
        return (await response.json()).data.description ?? start;
    } catch (error) {
        console.error(error);
        extras.delete(ship.id);
        return start;
    }
}

/** Starts loading a ship's caption, or returns what is already loading. */
export function preloadCaption(ship: any): Extras {
    const found = extras.get(ship.id) ?? { image: loadImage(ship), description: loadDescription(ship) };
    extras.delete(ship.id);
    extras.set(ship.id, found);
    if (extras.size > KEPT) extras.delete(extras.keys().next().value!);
    return found;
}

function countryHtml(country: string) {
    const { name, flag } = describeCountry(country);
    const image = flag ? `<img class="country-flag" src="${flag}" alt="" onerror="this.remove()">` : "";
    return `${NEEDS_THE.test(name) ? "the " : ""}<span class="country">${image}${escapeHtml(name)}</span>`;
}

function agoHtml(approvedAt: number) {
    const date = new Date(approvedAt * 1000);
    const days = Math.max(Math.floor((Date.now() - date.getTime()) / 86_400_000), 0);
    const [amount, unit]: [number, Intl.RelativeTimeFormatUnit] =
        days < 14 ? [days, "day"] : days < 60 ? [Math.floor(days / 7), "week"] : days < 365 ? [Math.floor(days / 30.44), "month"] : [Math.floor(days / 365.25) || 1, "year"];
    const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-amount, unit);
    const exact = date.toLocaleDateString("en", { dateStyle: "long", timeZone: "UTC" });
    return `<time datetime="${date.toISOString()}" title="${exact}">${ago}</time>`;
}

/** Like "Shipped 2 weeks ago for Half Life. Made in Canada in 14 hours." */
function storyHtml(ship: any) {
    const shipped = [
        ship.approved_at ? agoHtml(ship.approved_at) : "",
        ship.ysws && ship.ysws !== shipName(ship) ? `for ${escapeHtml(ship.ysws)}` : "",
    ].filter(Boolean);
    const made = [
        ship.country ? `in ${countryHtml(ship.country)}` : "",
        ship.hours ? `in ${ship.hours} ${ship.hours === 1 ? "hour" : "hours"}` : "",
    ].filter(Boolean);
    return [shipped.length ? `Shipped ${shipped.join(" ")}.` : "", made.length ? `Made ${made.join(" ")}.` : ""].filter(Boolean).join("<br>");
}

function showImage(caption: HTMLElement, image: HTMLImageElement) {
    const frame = document.createElement("button");
    frame.type = "button";
    frame.className = "screenshot";
    frame.ariaLabel = "Enlarge the screenshot";
    frame.ariaExpanded = "false";
    frame.append(image);
    caption.prepend(frame);
    frame.addEventListener("click", () => {
        const large = frame.classList.toggle("large");
        frame.ariaExpanded = String(large);
        frame.ariaLabel = large ? "Shrink the screenshot" : "Enlarge the screenshot";
    });

    const loaded = () => {
        const shape = image.naturalWidth / image.naturalHeight;
        frame.style.setProperty("--shape", String(Math.min(Math.max(shape, TALLEST), WIDEST)));
        frame.classList.add("loaded");
    };
    if (image.complete && image.naturalWidth) loaded();
    else {
        image.addEventListener("load", loaded, { once: true });
        image.addEventListener("error", () => frame.remove(), { once: true });
    }
}

function showDescription(caption: HTMLElement, start: string, full: Promise<string>) {
    const text = caption.querySelector<HTMLElement>(".description")!;
    const more = caption.querySelector<HTMLButtonElement>(".more")!;
    const write = (words: string) => {
        text.textContent = words.trim().replace(/\s*\n\s*/g, "\n");
        text.hidden = !text.textContent;
    };
    write(start);
    full.then(write);

    const measure = () => {
        if (!text.classList.contains("open")) more.hidden = text.scrollHeight <= text.clientHeight + 1;
    };
    new ResizeObserver(measure).observe(caption);
    full.then(measure);
    more.addEventListener("click", () => {
        const open = text.classList.toggle("open");
        text.scrollTop = 0;
        text.tabIndex = open ? 0 : -1;
        more.textContent = open ? "Show less" : "Read more";
        more.ariaExpanded = String(open);
    });
}

function buildCaption(ship: any, older: boolean, onClose: () => void) {
    const name = shipName(ship);
    const caption = document.createElement("article");
    caption.innerHTML = `
<h2${name.length > LONG_NAME ? ' class="long"' : ""}>${escapeHtml(name).replace(/_+/g, "$&<wbr>")}</h2>
<p class="story muted">${storyHtml(ship)}</p>
<p class="description"></p>
<button type="button" class="more" aria-expanded="false" hidden>Read more</button>
<p class="links">
${externalLink(ship.demo_url, "Demo")}
${externalLink(ship.code_url, "Code")}
<button type="button" class="close">${older ? "Close" : "Back to globe"}</button>
</p>
`;
    caption.querySelector(".close")!.addEventListener("click", onClose);

    const { image, description } = preloadCaption(ship);
    if (image) showImage(caption, image);
    showDescription(caption, ship.full_description ?? ship.description ?? "", description);
    return caption;
}

/** Swaps the caption for another ship's, or takes it away. */
export function showCaption(ship: any | null, older: boolean, onClose: () => void) {
    const details = document.getElementById("details")!;
    const animated = !prefersLessMotion();

    for (const caption of details.querySelectorAll<HTMLElement>("article:not([inert])")) {
        if (!animated) {
            caption.remove();
            continue;
        }
        caption.inert = true;
        caption.animate({ opacity: 0 }, { duration: 150, fill: "forwards" }).onfinish = () => caption.remove();
    }
    details.classList.toggle("shown", ship !== null);
    if (!ship) return;

    const caption = buildCaption(ship, older, onClose);
    details.append(caption);
    if (animated) caption.animate({ opacity: [0, 1] }, { duration: 350, delay: 150, fill: "backwards" });
}
