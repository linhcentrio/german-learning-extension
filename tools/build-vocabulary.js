#!/usr/bin/env node
/**
 * DeutschMeister — Vocabulary Builder
 * ====================================
 * Generates core-vocabulary.json from a curated German word list.
 * Uses MyMemory API (free, no key) to translate DE → VI.
 *
 * Usage:
 *   node tools/build-vocabulary.js
 *
 * Output:
 *   data/core-vocabulary.json  (~3000 entries)
 *
 * Rate limits:
 *   MyMemory: ~5000 req/day anonymous, 10000 with email param.
 *   Script batches 5 words/sec to stay well under limits.
 */

const fs = require('fs');
const path = require('path');

// ── Config ──────────────────────────────────────────────────────────────────
const OUTPUT_PATH = path.join(__dirname, '..', 'data', 'core-vocabulary.json');
const BATCH_SIZE = 5;          // concurrent requests per batch
const BATCH_DELAY_MS = 1200;   // pause between batches (stay under rate limit)
const MYMEMORY_EMAIL = 'deutschmeister@learn.de'; // doubles the free quota

// ── German top 3000 words (curated A1-B2) ──────────────────────────────────
// Source: compiled from Goethe A1-B2 word lists + frequency corpora
const WORDS = [
    // ── Artikel & Pronomen ──
    "der", "die", "das", "ein", "eine", "kein", "keine",
    "ich", "du", "er", "sie", "es", "wir", "ihr",
    "mich", "dich", "ihn", "uns", "euch",
    "mir", "dir", "ihm", "ihnen",
    "mein", "dein", "sein", "unser", "euer",
    "dieser", "jener", "jeder", "alle", "einige", "manche", "welcher",
    "man", "sich", "selbst", "etwas", "nichts", "jemand", "niemand",

    // ── Konjunktionen & Partikeln ──
    "und", "oder", "aber", "denn", "sondern", "weil", "dass", "wenn", "als", "ob",
    "obwohl", "damit", "bevor", "nachdem", "während", "bis", "seit", "seitdem",
    "doch", "also", "dann", "deshalb", "trotzdem", "außerdem", "jedoch",
    "nicht", "auch", "noch", "schon", "nur", "erst", "wieder", "ja", "nein",

    // ── Präpositionen ──
    "in", "an", "auf", "über", "unter", "vor", "hinter", "neben", "zwischen",
    "mit", "ohne", "für", "gegen", "um", "durch", "bis", "nach", "von", "zu",
    "aus", "bei", "seit", "ab", "außer", "gegenüber", "statt", "trotz", "wegen", "während",

    // ── Fragewörter ──
    "wer", "was", "wo", "wann", "warum", "wie", "wohin", "woher", "welche", "wessen",

    // ── Hilfsverben & Modalverben ──
    "sein", "haben", "werden",
    "können", "müssen", "sollen", "wollen", "dürfen", "mögen", "möchten",

    // ── Die 200 wichtigsten Verben ──
    "machen", "gehen", "kommen", "sehen", "geben", "finden", "wissen", "sagen",
    "lassen", "stehen", "nehmen", "heißen", "sprechen", "halten", "führen",
    "bringen", "leben", "fahren", "meinen", "fragen", "kennen", "gelten",
    "stellen", "spielen", "arbeiten", "brauchen", "folgen", "lernen",
    "bestehen", "verstehen", "setzen", "bekommen", "beginnen", "erzählen",
    "versuchen", "schreiben", "laufen", "erklären", "fallen", "gehören",
    "entstehen", "erhalten", "treffen", "suchen", "legen", "vorstellen",
    "handeln", "erreichen", "tragen", "schaffen", "lesen", "verlieren",
    "darstellen", "erkennen", "entwickeln", "reden", "aussehen", "erscheinen",
    "bilden", "anfangen", "erwarten", "wohnen", "betreffen", "warten",
    "helfen", "gewinnen", "schließen", "fühlen", "bieten", "interessieren",
    "erinnern", "studieren", "verbinden", "fehlen", "bedeuten", "vergleichen",
    "hören", "denken", "glauben", "antworten", "kaufen", "essen", "trinken",
    "schlafen", "liegen", "sitzen", "öffnen", "schließen", "tun",
    "zeigen", "nennen", "legen", "ziehen", "werfen", "fangen",
    "tragen", "brechen", "waschen", "schneiden", "kochen", "backen",
    "putzen", "räumen", "reparieren", "bauen", "zerstören",
    "reisen", "fliegen", "schwimmen", "rennen", "springen", "klettern",
    "tanzen", "singen", "lachen", "weinen", "rufen", "schreien",
    "flüstern", "erzählen", "beschreiben", "erklären", "übersetzen",
    "besuchen", "einladen", "begrüßen", "verabschieden", "kennenlernen",
    "heiraten", "trennen", "streiten", "versöhnen",
    "entscheiden", "wählen", "planen", "organisieren", "vorbereiten",
    "ändern", "verbessern", "verschlechtern", "lösen", "prüfen",
    "bestellen", "bezahlen", "ausgeben", "sparen", "verdienen", "kosten",
    "mieten", "verkaufen", "anbieten", "empfehlen", "vorschlagen",
    "erlauben", "verbieten", "zwingen", "hindern", "fördern",
    "hoffen", "wünschen", "träumen", "fürchten", "sorgen",
    "freuen", "ärgern", "überraschen", "langweilen", "begeistern",
    "lieben", "hassen", "mögen", "bevorzugen",
    "anfangen", "aufhören", "weitermachen", "wiederholen",
    "vergessen", "merken", "bemerken", "beobachten", "kontrollieren",
    "benutzen", "verwenden", "gebrauchen", "funktionieren",
    "passen", "gehören", "besitzen", "teilen", "sammeln", "tauschen",
    "schicken", "senden", "empfangen", "abholen", "bringen", "liefern",
    "drücken", "drehen", "bewegen", "halten", "loslassen",
    "aufstehen", "hinsetzen", "hinlegen", "ausruhen", "aufwachen",

    // ── Die 300 wichtigsten Nomen ──
    "Mensch", "Mann", "Frau", "Kind", "Leute", "Familie", "Eltern",
    "Vater", "Mutter", "Sohn", "Tochter", "Bruder", "Schwester",
    "Freund", "Freundin", "Nachbar", "Kollege", "Chef",
    "Arzt", "Lehrer", "Schüler", "Student", "Polizist",
    "Haus", "Wohnung", "Zimmer", "Küche", "Bad", "Schlafzimmer", "Wohnzimmer",
    "Garten", "Balkon", "Treppe", "Tür", "Fenster", "Wand", "Boden", "Dach",
    "Tisch", "Stuhl", "Bett", "Schrank", "Sofa", "Lampe", "Spiegel",
    "Stadt", "Dorf", "Straße", "Platz", "Brücke", "Kirche", "Rathaus",
    "Bahnhof", "Flughafen", "Haltestelle", "Krankenhaus", "Apotheke",
    "Schule", "Universität", "Bibliothek", "Museum", "Theater", "Kino",
    "Supermarkt", "Geschäft", "Laden", "Markt", "Restaurant", "Café",
    "Land", "Staat", "Regierung", "Politik", "Partei", "Gesetz", "Recht",
    "Geld", "Preis", "Euro", "Konto", "Bank", "Steuer",
    "Arbeit", "Beruf", "Job", "Stelle", "Büro", "Firma", "Unternehmen",
    "Auto", "Bus", "Zug", "Fahrrad", "Flugzeug", "Schiff",
    "Straße", "Weg", "Verkehr", "Fahrkarte", "Führerschein",
    "Essen", "Trinken", "Frühstück", "Mittagessen", "Abendessen",
    "Brot", "Brötchen", "Kuchen", "Fleisch", "Fisch", "Gemüse", "Obst",
    "Kartoffel", "Reis", "Nudel", "Salat", "Suppe", "Soße",
    "Apfel", "Banane", "Orange", "Tomate", "Gurke", "Zwiebel",
    "Wasser", "Milch", "Saft", "Bier", "Wein", "Kaffee", "Tee",
    "Kopf", "Gesicht", "Auge", "Nase", "Mund", "Ohr", "Haar",
    "Hand", "Finger", "Arm", "Bein", "Fuß", "Rücken", "Bauch",
    "Herz", "Blut", "Haut", "Knochen", "Muskel",
    "Gesundheit", "Krankheit", "Schmerz", "Fieber", "Erkältung", "Husten",
    "Medizin", "Tablette", "Rezept", "Termin", "Untersuchung",
    "Tag", "Nacht", "Morgen", "Mittag", "Abend",
    "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag",
    "Januar", "Februar", "März", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember",
    "Frühling", "Sommer", "Herbst", "Winter",
    "Stunde", "Minute", "Sekunde", "Uhr", "Zeit", "Termin",
    "Woche", "Monat", "Jahr", "Jahrhundert",
    "Wetter", "Sonne", "Mond", "Stern", "Regen", "Schnee", "Wind", "Wolke", "Himmel",
    "Natur", "Baum", "Blume", "Wald", "Berg", "See", "Fluss", "Meer", "Strand",
    "Tier", "Hund", "Katze", "Vogel", "Pferd", "Fisch",
    "Farbe", "Rot", "Blau", "Grün", "Gelb", "Schwarz", "Weiß", "Braun", "Grau",
    "Zahl", "Nummer", "Prozent", "Hälfte", "Drittel", "Viertel",
    "Name", "Wort", "Satz", "Sprache", "Text", "Brief", "Buch", "Zeitung",
    "Bild", "Foto", "Film", "Musik", "Lied", "Spiel", "Sport",
    "Computer", "Handy", "Internet", "Telefon", "E-Mail",
    "Kleidung", "Hemd", "Hose", "Kleid", "Jacke", "Mantel", "Schuh", "Tasche",
    "Schlüssel", "Brille", "Regenschirm", "Geldbeutel", "Ausweis", "Pass",
    "Frage", "Antwort", "Problem", "Lösung", "Grund", "Beispiel",
    "Idee", "Meinung", "Erfahrung", "Wissen", "Information",
    "Kultur", "Tradition", "Religion", "Geschichte", "Wissenschaft",
    "Bildung", "Ausbildung", "Prüfung", "Zeugnis", "Abschluss",
    "Freiheit", "Frieden", "Krieg", "Sicherheit", "Gefahr",
    "Liebe", "Glück", "Angst", "Hoffnung", "Freude", "Trauer", "Wut",
    "Erfolg", "Fehler", "Chance", "Ziel", "Plan", "Aufgabe", "Pflicht",

    // ── Die 200 wichtigsten Adjektive & Adverbien ──
    "gut", "schlecht", "groß", "klein", "lang", "kurz", "breit", "schmal",
    "hoch", "tief", "niedrig", "nah", "weit", "nächst",
    "alt", "neu", "jung", "modern", "klassisch",
    "schnell", "langsam", "früh", "spät", "pünktlich",
    "schwer", "leicht", "hart", "weich", "fest", "locker",
    "stark", "schwach", "laut", "leise", "hell", "dunkel",
    "warm", "kalt", "heiß", "kühl", "trocken", "nass", "feucht",
    "schön", "hässlich", "hübsch", "elegant", "einfach", "kompliziert",
    "wichtig", "unwichtig", "nötig", "möglich", "unmöglich",
    "richtig", "falsch", "wahr", "echt", "normal", "besonder",
    "bekannt", "berühmt", "fremd", "eigen",
    "frei", "besetzt", "offen", "geschlossen", "voll", "leer",
    "teuer", "billig", "günstig", "kostenlos", "umsonst",
    "gesund", "krank", "müde", "fit", "wach",
    "hungrig", "durstig", "satt",
    "glücklich", "traurig", "froh", "zufrieden", "böse", "nervös", "ruhig",
    "freundlich", "nett", "höflich", "lieb", "lustig", "ernst", "streng",
    "interessant", "langweilig", "spannend", "komisch", "seltsam",
    "sicher", "gefährlich", "vorsichtig",
    "fertig", "bereit", "beschäftigt",
    "deutsch", "englisch", "französisch", "europäisch", "international",
    "viel", "wenig", "genug", "mehr", "meist", "mindestens", "ungefähr",
    "sehr", "ganz", "ziemlich", "besonders", "wirklich", "eigentlich",
    "hier", "dort", "oben", "unten", "links", "rechts", "vorn", "hinten",
    "jetzt", "heute", "morgen", "gestern", "bald", "gerade", "sofort",
    "immer", "nie", "oft", "manchmal", "selten", "meistens", "normalerweise",
    "zusammen", "allein", "gemeinsam",
    "vielleicht", "wahrscheinlich", "bestimmt", "sicher", "natürlich",
    "leider", "hoffentlich", "zum Glück",
    "zuerst", "dann", "danach", "schließlich", "endlich", "plötzlich",
    "trotzdem", "deshalb", "daher", "darum", "also",

    // ── Zahlen ──
    "null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn",
    "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn", "zwanzig",
    "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig", "hundert", "tausend", "Million",

    // ── Häufige Ausdrücke (als einzelne Wörter) ──
    "danke", "bitte", "Entschuldigung", "Verzeihung",
    "Bescheid", "Ordnung", "Beispiel", "Meinung", "Ahnung",

    // ── B1-B2 Erweiterung ──
    "Gesellschaft", "Wirtschaft", "Umwelt", "Energie", "Klima", "Technologie",
    "Demokratie", "Gerechtigkeit", "Gleichheit", "Verantwortung", "Verpflichtung",
    "Einfluss", "Auswirkung", "Zusammenhang", "Unterschied", "Ähnlichkeit",
    "Entwicklung", "Fortschritt", "Veränderung", "Wachstum",
    "Vorteil", "Nachteil", "Eigenschaft", "Merkmal", "Bedingung", "Voraussetzung",
    "Angebot", "Nachfrage", "Konkurrenz", "Wettbewerb",
    "Betrag", "Anteil", "Umsatz", "Gewinn", "Verlust",
    "Behörde", "Verwaltung", "Genehmigung", "Antrag", "Formular", "Dokument",
    "Vertrag", "Vereinbarung", "Regelung", "Vorschrift",
    "Gespräch", "Diskussion", "Verhandlung", "Besprechung", "Vortrag",
    "Beitrag", "Bericht", "Artikel", "Überschrift", "Inhalt",
    "Beziehung", "Verhältnis", "Verbindung", "Kontakt", "Netzwerk",
    "Ergebnis", "Folge", "Konsequenz", "Wirkung", "Ursache",
    "Maßnahme", "Strategie", "Methode", "Verfahren", "Prozess",
    "Bereich", "Gebiet", "Branche", "Abteilung", "Sektor",

    // ── B1-B2 Verben ──
    "berücksichtigen", "berichten", "beteiligen", "beurteilen", "bewerten",
    "durchführen", "durchsetzen", "einführen", "einsetzen", "einrichten",
    "ermöglichen", "feststellen", "garantieren", "gewährleisten",
    "herausfinden", "herstellen", "investieren", "kritisieren",
    "profitieren", "reagieren", "reduzieren", "regulieren",
    "unterstützen", "veröffentlichen", "verbreiten", "verpflichten",
    "vertreten", "verzichten", "voraussetzen", "zusammenfassen",

    // ── B1-B2 Adjektive ──
    "aktuell", "allgemein", "angemessen", "ausreichend", "bedeutend",
    "dringend", "effektiv", "erheblich", "grundlegend", "häufig",
    "komplex", "kritisch", "notwendig", "öffentlich", "positiv", "negativ",
    "relevant", "typisch", "üblich", "umfangreich", "verfügbar",
    "verschieden", "wesentlich", "zahlreich", "zusätzlich", "zuständig"
];

// ── MyMemory Translation ────────────────────────────────────────────────────

async function translateWord(word) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(word)}&langpair=de|vi&de=${MYMEMORY_EMAIL}`;
    try {
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const data = await resp.json();
        const translated = data?.responseData?.translatedText;
        if (!translated) return null;
        if (translated.toLowerCase() === word.toLowerCase()) return null;
        if (translated.includes('MYMEMORY WARNING')) return null;
        if (translated.includes('PLEASE SELECT TWO')) return null;
        return translated;
    } catch (e) {
        return null;
    }
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
    console.log(`\n🔨 DeutschMeister Vocabulary Builder`);
    console.log(`   Words to process: ${WORDS.length}`);
    console.log(`   Output: ${OUTPUT_PATH}\n`);

    // Load existing data to preserve manual entries
    let existing = {};
    if (fs.existsSync(OUTPUT_PATH)) {
        try {
            existing = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
            console.log(`📖 Loaded ${Object.keys(existing).length} existing entries\n`);
        } catch (e) {
            console.warn('⚠️ Could not parse existing file, starting fresh');
        }
    }

    // Deduplicate word list
    const uniqueWords = [...new Set(WORDS)];
    console.log(`📝 Unique words: ${uniqueWords.length}`);

    // Skip words we already have translations for
    const toTranslate = uniqueWords.filter(w => {
        const key = w.toLowerCase();
        return !(existing[key]?.m) && !(existing[w]?.m);
    });
    console.log(`🔍 Words needing translation: ${toTranslate.length}\n`);

    const result = { ...existing };
    let translated = 0;
    let failed = 0;

    // Process in batches
    for (let i = 0; i < toTranslate.length; i += BATCH_SIZE) {
        const batch = toTranslate.slice(i, i + BATCH_SIZE);
        const promises = batch.map(async (word) => {
            const meaning = await translateWord(word);
            if (meaning) {
                result[word.toLowerCase()] = { m: meaning, t: '' };
                // Also store capitalized version for nouns
                if (word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase()) {
                    result[word] = { m: meaning, t: 'Nomen' };
                }
                translated++;
            } else {
                // Store word without translation (placeholder)
                if (!result[word.toLowerCase()]) {
                    result[word.toLowerCase()] = { m: '', t: '' };
                }
                failed++;
            }
        });

        await Promise.all(promises);

        const progress = Math.min(100, Math.round(((i + batch.length) / toTranslate.length) * 100));
        process.stdout.write(`\r   ⏳ ${progress}% — ${translated} translated, ${failed} failed (${i + batch.length}/${toTranslate.length})`);

        // Rate limit pause
        if (i + BATCH_SIZE < toTranslate.length) {
            await new Promise(r => setTimeout(r, BATCH_DELAY_MS));
        }
    }

    console.log('\n');

    // Remove entries with empty translations
    const cleaned = {};
    for (const [key, val] of Object.entries(result)) {
        if (val.m) cleaned[key] = val;
    }

    // Sort alphabetically
    const sorted = {};
    for (const key of Object.keys(cleaned).sort((a, b) => a.localeCompare(b, 'de'))) {
        sorted[key] = cleaned[key];
    }

    // Write output
    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(sorted, null, 2), 'utf8');
    const stats = {
        total: Object.keys(sorted).length,
        sizeKB: Math.round(fs.statSync(OUTPUT_PATH).size / 1024)
    };

    console.log(`✅ Done!`);
    console.log(`   📊 Total entries: ${stats.total}`);
    console.log(`   📦 File size: ${stats.sizeKB} KB`);
    console.log(`   📁 Output: ${OUTPUT_PATH}\n`);
}

main().catch(e => {
    console.error('❌ Fatal error:', e.message);
    process.exit(1);
});
