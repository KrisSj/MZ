# Mitt ManagerZone-lag

En statisk sida för fotbollslaget (team-ID **46272**) på ManagerZone. Sidan visar seniortruppen (25+ år, sorterad på tröjnummer), lagets matcher i Allsvenskan och statistik.
Datan hämtas från ManagerZones XML-flöden av en GitHub Action och sparas som JSON i `data/`.

## Kom igång
1. **Slå på GitHub Pages:** Settings → Pages → *Deploy from a branch*. Välj grenen och mappen `/ (root)`.
2. **Hämta riktig data:** Actions → *Uppdatera MZ-data* → *Run workflow*. Sedan körs flödet automatiskt varannan timme.
   (Om flödet inte får pusha: Settings → Actions → General → *Workflow permissions* → *Read and write*.)
3. Tills flödet har körts visar sidan exempeldata, med en tydlig notis om det.

## Inställningar
`config.json`:
- `sport_id` (1 = fotboll), `team_id`, `username`
- `min_age`: yngsta ålder som visas i truppen (25)
- `match_type`: vilken matchtyp som visas (`league` = Allsvenskan, alltså seniorligan)
- `season_start`: datum som `"2027-01-15"`. Matcher före datumet döljs. Lämna tomt för att visa alla sparade ligamatcher.

Ligamatcherna sparas i `data/league.json` vid varje körning, eftersom MZ:s matchlista bara visar de senaste matcherna.

## Lokalt
```bash
npm install
npm run fetch            # hämtar från managerzone.com
npm run fetch:fixtures   # använder exempel-XML i test/fixtures/
npx serve .              # öppna http://localhost:3000
```

## Filer
- `scripts/fetch.mjs`: hämtar XML (`manager_data`, `team_playerlist`, `team_matchlist`) och skriver `data/*.json`
- `data/history.json`: en mätpunkt per dag för grafen över truppvärdet
- `index.html`, `style.css`, `app.js`: själva sidan (Chart.js för graferna)
