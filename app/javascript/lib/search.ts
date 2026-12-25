import { escapeHtml, shipName } from "./utils";

const MAX_BOATS = 8;
const MAX_OLDER = 8;
const MIN_LENGTH = 2;
const DESCRIPTION_LENGTH = 100;
const TYPING_PAUSE_MS = 350;

const shipOwner = (ship: any): string => ship.owner ?? ship.code_url?.match(/github\.com\/([^/?#]+)/)?.[1] ?? "";

type Found = { ship: any; index: number | null };
type Entry = { index: number; name: string; owner: string; program: string; all: string };

function indexShips(ships: any[]): Entry[] {
    return ships.map((ship, index) => {
        const [name, owner, program] = [shipName(ship), shipOwner(ship), ship.ysws ?? ""].map((text) => text.toLowerCase());
        return { index, name, owner, program, all: [name, owner, program, ship.description ?? ""].join("\n").toLowerCase() };
    });
}

/** Finds ships containing every word, best name or username matches first. */
function searchBoats(entries: Entry[], query: string): number[] {
    const words = query.split(/\s+/);
    const dashed = words.join("-");
    const score = ({ name, owner, program }: Entry) => {
        if (name === query || name === dashed) return 6;
        if (owner === query) return 5;
        if (name.startsWith(query) || name.startsWith(dashed)) return 4;
        if (owner.startsWith(query)) return 3;
        if (words.every((word) => name.includes(word))) return 2;
        return program.includes(query) ? 1 : 0;
    };
    return entries
        .filter(({ all }) => words.every((word) => all.includes(word)))
        .map((entry) => ({ index: entry.index, score: score(entry) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_BOATS)
        .map(({ index }) => index);
}

const shorten = (text: string) => (text.length > DESCRIPTION_LENGTH ? `${text.slice(0, DESCRIPTION_LENGTH - 3)}...` : text);

/** The v2 API's ship in the shape the globe uses. */
function fromApi(ship: any) {
    return {
        id: ship.id,
        name: ship.name,
        owner: ship.author.github_username,
        ysws: ship.program?.name,
        approved_at: ship.approved_at && Date.parse(ship.approved_at) / 1000,
        code_url: ship.code_url,
        demo_url: ship.demo_url,
        country: ship.country?.code ?? ship.country?.name,
        description: shorten(ship.description ?? ""),
        full_description: ship.description,
        hours: ship.hours && Math.round(ship.hours),
        screenshot: ship.screenshots.length > 0,
    };
}

export function setUpSearch(ships: any[], onBoat: (index: number) => void, onOlder: (ship: any) => void) {
    const form = document.getElementById("ship-search") as HTMLFormElement | null;
    if (!form) return;

    const input = form.querySelector("input")!;
    const panel = form.querySelector<HTMLElement>(".search-panel")!;
    const list = form.querySelector<HTMLElement>("[role=listbox]")!;
    const status = form.querySelector<HTMLElement>("[role=status]")!;
    const answers = new Map<string, any[]>();

    let entries: Entry[] | undefined;
    let indexById: Map<string, number>;
    let boats: Found[] = [];
    let older: Found[] = [];
    let active: string | null = null;
    let query = "";
    let timer = 0;
    let request: AbortController | undefined;

    const found = () => [...boats, ...older];

    function option({ ship }: Found) {
        const about = [shipOwner(ship), ship.description].filter(Boolean).join(": ");
        return `
<li role="option" id="found-${escapeHtml(ship.id)}" data-id="${escapeHtml(ship.id)}" aria-selected="${ship.id === active}">
<span class="search-name">${escapeHtml(shipName(ship))}</span><span class="muted">${escapeHtml(ship.ysws)}</span><span class="search-about">${escapeHtml(about)}</span>
</li>`;
    }

    function group(label: string, results: Found[]) {
        if (!results.length) return "";
        return `<ul role="group" aria-label="${label}"><li role="presentation" class="search-label">${label}</li>${results.map(option).join("")}</ul>`;
    }

    function draw(message: string) {
        list.innerHTML = group("On the globe", boats) + group("Older ships", older);
        status.textContent = message;
        markActive();
    }

    function markActive() {
        let id = "";
        for (const item of list.querySelectorAll<HTMLElement>("[role=option]")) {
            const chosen = item.dataset.id === active;
            item.setAttribute("aria-selected", String(chosen));
            if (chosen) {
                id = item.id;
                item.scrollIntoView({ block: "nearest" });
            }
        }
        if (id) input.setAttribute("aria-activedescendant", id);
        else input.removeAttribute("aria-activedescendant");
    }

    function open(visible: boolean) {
        panel.hidden = !visible;
        input.setAttribute("aria-expanded", String(visible));
    }

    function addOlder(answer: any[]) {
        const shown = new Set(boats.map(({ ship }) => ship.id));
        for (const ship of answer) {
            const index = indexById.get(ship.id);
            if (index === undefined) {
                if (older.length < MAX_OLDER) older.push({ ship, index: null });
            } else if (boats.length < MAX_BOATS && !shown.has(ship.id)) {
                boats.push({ ship: ships[index], index });
            }
        }
        draw(found().length ? "" : "No ships found");
    }

    async function searchOlder(asked: string) {
        request = new AbortController();
        const { signal } = request;
        try {
            const response = await fetch(`/api/v2/search?${new URLSearchParams({ q: asked, per_page: "30" })}`, { signal });
            if (!response.ok) throw new Error(`Search failed: ${response.status}`);

            const answer = (await response.json()).data.map(fromApi);
            answers.set(asked, answer);
            if (!signal.aborted) addOlder(answer);
        } catch (error) {
            if (signal.aborted) return;
            console.error(error);
            draw("Couldn't search older ships, try again in a minute");
        }
    }

    function search() {
        const next = input.value.trim().toLowerCase().slice(0, 200);
        if (next === query) return open(query.length >= MIN_LENGTH);

        query = next;
        clearTimeout(timer);
        request?.abort();
        active = null;
        boats = [];
        older = [];
        open(query.length >= MIN_LENGTH);
        if (query.length < MIN_LENGTH) return draw("");

        entries ??= indexShips(ships);
        indexById ??= new Map(ships.map((ship, index) => [ship.id, index]));
        boats = searchBoats(entries, query).map((index) => ({ ship: ships[index], index }));
        list.scrollTop = 0;

        const answer = answers.get(query);
        if (answer) return addOlder(answer);
        draw("Searching older ships...");
        timer = window.setTimeout(searchOlder, TYPING_PAUSE_MS, query);
    }

    function choose(id: string | null | undefined) {
        const choice = found().find(({ ship }) => ship.id === id) ?? found()[0];
        if (!choice) return;

        input.blur();
        open(false);
        if (choice.index === null) onOlder(choice.ship);
        else onBoat(choice.index);
    }

    input.addEventListener("input", search);
    input.addEventListener("focus", search);
    form.addEventListener("focusout", (event) => {
        if (!form.contains(event.relatedTarget as Node | null)) open(false);
    });
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        choose(active);
    });
    input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            input.blur();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const ids = found().map(({ ship }) => ship.id);
            if (!ids.length) return;
            const step = event.key === "ArrowDown" ? 1 : -1;
            const from = active === null ? (step > 0 ? -1 : 0) : ids.indexOf(active);
            active = ids[(from + step + ids.length) % ids.length];
            markActive();
        }
    });
    // keeps focus in the box, so the panel is still open when the click lands
    panel.addEventListener("mousedown", (event) => event.preventDefault());
    list.addEventListener("click", (event) => {
        const item = (event.target as HTMLElement).closest<HTMLElement>("[role=option]");
        if (item) choose(item.dataset.id);
    });
    window.addEventListener("keydown", (event) => {
        if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.target === input) return;
        event.preventDefault();
        input.focus();
    });

    form.hidden = false;
}
