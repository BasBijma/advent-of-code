# Handleiding: Tribal Wars precisie-autoclicker

Deze gids helpt je van nul naar een werkende autoclicker: Python installeren,
Chrome goed opstarten en het script (`autoclicker.py`) gebruiken. De stappen
hieronder zijn voor **macOS**; gebruik je **Windows**, volg dan dezelfde
stappen maar met de commando's uit de bijlage **"Windows"** onderaan.

> **Let op:** automatisering is tegen de spelregels van Tribal Wars. Gebruik is
> op eigen risico (accountverlies mogelijk).

---

## Stap 1 — Controleer of Python al is geïnstalleerd

1. Open **Terminal** (Cmd+Spatie, typ "Terminal", Enter).
2. Typ:

   ```bash
   python3 --version
   ```

3. Zie je iets als `Python 3.11.x` of hoger? Ga door naar **Stap 2**.
4. Zie je een foutmelding of een pop-up over "command line developer tools"?
   Installeer Python dan zo:
   - Ga naar <https://www.python.org/downloads/>
   - Klik op de gele knop **Download Python 3.x.x**
   - Open het gedownloade `.pkg`-bestand en doorloop de installatie
     (alles op standaardinstellingen laten staan).
   - Sluit de Terminal, open een nieuwe, en controleer opnieuw met
     `python3 --version`.

## Stap 2 — Installeer de benodigde Python-pakketten

Typ in de Terminal:

```bash
pip3 install websocket-client
```

Optioneel maar aangeraden (reserve-klikmethode als de knop niet automatisch
gevonden wordt):

```bash
pip3 install pyobjc-framework-Quartz
```

> Krijg je `pip3: command not found`? Gebruik dan
> `python3 -m pip install websocket-client`.

## Stap 3 — Start Chrome in debug-modus

Het script bestuurt Chrome via een speciale debug-poort. Die staat alleen aan
als Chrome op een speciale manier wordt opgestart.

1. **Sluit Chrome volledig af**: klik op Chrome, druk **Cmd+Q**
   (venster sluiten met het rode bolletje is niet genoeg!).
2. Plak dit in de Terminal en druk Enter:

   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
     --remote-debugging-port=9222 \
     --user-data-dir="$HOME/chrome-debug-profile" \
     --no-first-run --no-default-browser-check \
     "--remote-allow-origins=*"
   ```

3. Er opent een "kale" Chrome (eigen profiel, dus je bent nog nergens
   ingelogd — dat hoort zo). **Laat dit Terminal-venster open staan.**

## Stap 4 — Log in en zet de aanval klaar

In de zojuist geopende Chrome:

1. Ga naar je Tribal Wars-wereld (bijv. `https://nl115.tribalwars.nl`) en log in.
2. Ga naar je **verzamelplaats**, vul de troepen en het doeldorp in en klik
   **Aanvallen** (of Ondersteunen).
3. Je staat nu op de **bevestigingspagina** met de rode knop **Versturen**.
   **Blijf op deze pagina staan en klik nergens meer.** Het script leest hier
   zelf de reistijd ("Duur") af en klikt straks zelf op de knop.

## Stap 5 — Start het script

Open een **tweede** Terminal-venster (Cmd+N) en ga naar de map met het script:

```bash
cd ~/Workspace/AOC/tw-python
```

Start het script met de gewenste **aankomsttijd** (servertijd, met
milliseconden):

```bash
python3 autoclicker.py 14:30:00.500
```

- Geen tijd meegegeven? Dan vraagt het script erom.
- De reistijd wordt automatisch van de bevestigingspagina gelezen. Lukt dat
  niet, dan kun je hem ook zelf meegeven als tweede argument:
  `python3 autoclicker.py 14:30:00.500 02:15:30`

## Stap 6 — Wat je ziet gebeuren

Het script doet daarna alles zelf, in deze volgorde:

1. **Kalibratie** — een aantal metingen om de serverklok tot op enkele
   milliseconden vast te pinnen, plus een onafhankelijke controle rechtstreeks
   tegen de gameserver. Zie je hier een `WARNING`, vertrouw de afvuurtijd dan
   niet blind.
2. **Aftellen** — `T-minus ...s`. Tijdens het wachten blijft het script de
   klok bijstellen. **Niet wegklikken van de bevestigingspagina!**
3. **Klik** — vlak voor het einde synchroniseert het nog één keer en klikt het
   exact op tijd op de knop.
4. **Terugkoppeling** — na het schot leest het script terug wanneer het
   commando **echt** is geland (`LANDED ... vs requested ...`) en stelt het
   zichzelf bij voor de volgende keer.

## Stap 7 — Nauwkeurigheid: het eerste schot is een proefschot

Het script leert van elke landing en bewaart de correctie in
`~/.tw_autoclicker.json`. Praktisch betekent dat:

- Het **allereerste** schot kan er enkele tientallen milliseconden naast
  zitten. Vuur daarom eerst een onbelangrijk proefschot af (bijv. een enkele
  verkenner naar een eigen dorp).
- Vanaf het tweede schot is de correctie ingeregeld en land je normaal binnen
  enkele milliseconden van de gevraagde tijd.

## Problemen oplossen

| Melding / probleem | Oplossing |
| --- | --- |
| `No tab matching 'tribalwars.nl' on port 9222` | Chrome is niet via Stap 3 gestart, of het spel is niet geopend in díe Chrome. Cmd+Q en opnieuw vanaf Stap 3. |
| `Timing object not found — is this a game page?` | Het actieve tabblad is geen spelpagina. Zorg dat de bevestigingspagina open staat. |
| `No confirm button found` | Je staat niet op de bevestigingspagina. Zonder knop valt het script terug op een klik op je muispositie (Quartz) — zet de muis dan zelf op de knop. |
| `pip3: command not found` | Gebruik `python3 -m pip install websocket-client`. |
| Landing wijkt >500 ms af | Het script stelt dan bewust niets bij. Controleer of het juiste commando is gematcht en of je tijdens het aftellen niet hebt genavigeerd. |

## Kort samengevat (voor de volgende keer)

```bash
# 1. Chrome (na Cmd+Q) in debug-modus starten
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-debug-profile" --no-first-run --no-default-browser-check "--remote-allow-origins=*"

# 2. Inloggen, aanval klaarzetten tot aan de bevestigingspagina

# 3. Script starten met de gewenste aankomsttijd
cd ~/Workspace/AOC/tw-python && python3 autoclicker.py 14:30:00.500
```

---

## Bijlage: Windows

Dezelfde stappen, met deze verschillen.

### Python installeren (Stap 1)

- Download Python via <https://www.python.org/downloads/> en start het
  installatieprogramma.
- **Belangrijk:** vink onderin het eerste scherm **"Add python.exe to PATH"**
  aan voordat je op Install klikt.
- Op Windows heet het commando `py` in plaats van `python3`. Controleer met:

  ```cmd
  py --version
  ```

### Pakketten installeren (Stap 2)

Open de **Opdrachtprompt** (Windows-toets, typ `cmd`, Enter):

```cmd
py -m pip install websocket-client
```

Het Quartz-pakket is macOS-only en heb je op Windows **niet** nodig — het
script klikt via Chrome zelf.

### Chrome in debug-modus starten (Stap 3)

1. Sluit Chrome volledig af: rechtsklik op het Chrome-icoon in het systeemvak
   (rechtsonder naast de klok) → **Afsluiten**. Twijfel je, typ dan in de
   Opdrachtprompt: `taskkill /IM chrome.exe /F`
2. Plak dit in de Opdrachtprompt als **één regel** (vervang
   `WouterPannemansPC` door jouw Windows-gebruikersnaam, of laat
   `%USERPROFILE%` het werk doen zoals hieronder):

   ```cmd
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%USERPROFILE%\chrome-debug-profile" --no-first-run --no-default-browser-check --remote-allow-origins=*
   ```

   - Staat Chrome daar niet? Probeer
     `"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"`.
   - Gebruik je **PowerShell** in plaats van cmd: zet `& ` vóór het pad en
     vervang `%USERPROFILE%` door `$env:USERPROFILE`.

### Script starten (Stap 5)

```cmd
cd %USERPROFILE%\tw-python
py autoclicker.py 14:30:00.500
```

(Pas de map aan naar waar jij `autoclicker.py` hebt gezet.)
