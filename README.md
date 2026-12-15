# WP Heizstrom Card

Eigenständige Home Assistant Custom Card zur Auswertung des täglichen **Heizungsstroms (oder der Wärmemenge) in Abhängigkeit der mittleren Tages-Außentemperatur** – direkt aus den eingebauten Home Assistant Langzeitstatistiken, komplett ohne externe Abhängigkeiten wie Plotly oder ApexCharts.

## Features

- **Keine externen Abhängigkeiten:** Nutzt direkt Home Assistants `recorder/statistics_during_period`.
- **Streudiagramm & lineare Trendlinie:** Zeigt alle abgeschlossenen Tage als Punkte, hebt den letzten abgeschlossenen Tag blau hervor und berechnet die lineare Heizlast-Signatur.
- **Automatische Kennzahlen:** Heiztage, Ø Verbrauch pro Heiztag, Spitzentag (inkl. Datum & Ø-AT), Steigung (`kWh/K`), Bestimmtheitsmaß (`R²`) sowie die empirische **Heizgrenze** des Gebäudes.
- **Flexibler Zeitraum:** Direkt in der Karte zwischen `30T`, `90T`, `180T` und `365T` umschaltbar.
- **Visueller Editor:** Vollständig über die Home Assistant UI konfigurierbar (`getConfigForm`).
- **Light / Dark / Auto Theme** & responsives SVG für Desktop und Smartphone.

## Voraussetzungen

Beide gewählten Sensoren müssen **Langzeitstatistiken** in Home Assistant aufzeichnen:
- **Außentemperatur-Sensor:** `state_class: measurement` (liefert Tagesmittel `mean`)
- **Energie-Sensor:** `state_class: total_increasing` oder `total` in `kWh` oder `Wh` (wird automatisch auf `kWh` umgerechnet)

## Installation

### Über HACS (empfohlen)

1. In Home Assistant **HACS → ⋮ → Benutzerdefinierte Repositories** öffnen.
2. Repository-URL eintragen: `https://github.com/Allgaeuer-Bua/wp-heizstrom-card`
3. Kategorie: **Dashboard** (bzw. *Lovelace*) wählen und hinzufügen.
4. **WP Heizstrom Card** herunterladen und Browser-Cache neu laden.

### Manuell

1. `wp-heizstrom-card.js` nach `/config/www/wp-heizstrom-card.js` kopieren.
2. Unter **Einstellungen → Dashboards → ⋮ → Ressourcen** hinzufügen:
   - URL: `/local/wp-heizstrom-card.js?v=1.0.0`
   - Typ: **JavaScript-Modul**

## Konfiguration
