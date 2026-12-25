const ALIASES: Record<string, string> = {
    usa: "US",
    "united states of america": "US",
    england: "GB",
    "england, united kingdom": "GB",
    "czech republic": "CZ",
    "ceska republika": "CZ",
    turkey: "TR",
    hksar: "HK",
    "the republic of serbia": "RS",
};
// ships carry whatever people typed, sometimes in their own language
const LANGUAGES = ["es", "fr", "de", "it", "pt", "nl", "sv", "cs", "tr"];
const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const simplify = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
const namesIn = (language: string, style: "long" | "short" = "long") =>
    new Intl.DisplayNames([language], { type: "region", style, fallback: "none" });
const english = namesIn("en");
const shortEnglish = namesIn("en", "short");

let codes: Map<string, string> | undefined;

function buildCodes() {
    const found = new Map(Object.entries(ALIASES));
    const others = [shortEnglish, ...LANGUAGES.map((language) => namesIn(language))];
    for (const first of LETTERS) {
        for (const second of LETTERS) {
            // retired codes such as UK and DD become current ones
            const code = new Intl.Locale(`und-${first}${second}`).region!;
            if (!english.of(code)) continue;
            found.set(`${first}${second}`.toLowerCase(), code);
            for (const names of [english, ...others]) {
                const name = simplify(names.of(code) ?? "");
                if (name && !found.has(name)) found.set(name, code);
            }
        }
    }
    return found;
}

/** The name and Twemoji flag for a country code or name; the flag is missing when the country isn't recognised. */
export function describeCountry(country: string): { name: string; flag?: string } {
    codes ??= buildCodes();
    const code = codes.get(simplify(country));
    if (!code) return { name: country.trim() };

    const file = [...code].map((letter) => (0x1f1a5 + letter.charCodeAt(0)).toString(16)).join("-");
    const short = shortEnglish.of(code)!;
    return {
        // the short names of the US and UK are just their initials
        name: short.length > 2 ? short : english.of(code)!,
        flag: `https://cdn.jsdelivr.net/npm/@twemoji/svg@15.0.0/${file}.svg`,
    };
}
