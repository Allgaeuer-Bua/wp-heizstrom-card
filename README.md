# WP Heizungsstrom Card

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Allgaeuer-Bua&repository=wp-heizungsstrom-card&category=plugin)

Eine schlanke, eigenständige Home Assistant Lovelace-Karte zur Darstellung der **Heizlast-Signatur** einer Wärmepumpe: Jeder Punkt zeigt den täglichen elektrischen Heizungsstrom (kWh) in Abhängigkeit von der mittleren Tages-Außentemperatur (°C) – inklusive linearer Trendlinie und direkter Steigungsberechnung (`kWh/K`).

![Vorschau WP Heizungsstrom Card](preview.png)

## Features

* **Keine Abhängigkeiten:** Reines JavaScript + natives SVG – kein `plotly-graph` oder ApexCharts erforderlich.
* **Direkt aus der HA-Langzeitstatistik:** Nutzt `recorder/statistics_during_period` (`period: day`), daher funktionieren auch **90, 180 oder 365 Tage** unabhängig von `purge_keep_days`.
* **Trendlinie & Kennzahlen:** Berechnet automatisch Heiztage, Ø kWh/Tag, Spitzenverbrauch und die Steigung in `kWh/K`.
* **Interaktiv & responsiv:** Hover/Touch-Fadenkreuz mit Tagesdatum, Außenmittel, Verbrauch und Abweichung vom Trend – optimiert für Desktop & Smartphone.
* **Visueller UI-Editor:** Sensoren bequem über die Home-Assistant-Oberfläche auswählen.
* **Hell- & Dunkelmodus:** `auto` (folgt Home Assistant), `light` oder `dark`.

---

## Installation über HACS (empfohlen)

1. Klicke oben auf den blauen **„Open repository inside HACS“**-Button (oder füge `https://github.com/Allgaeuer-Bua/wp-heizungsstrom-card` in HACS unter *Benutzerdefinierte Repositories* als **Dashboard** hinzu).
2. **Herunterladen** wählen und den Browser-/App-Cache neu laden.
3. Karte über *Karte hinzufügen → WP Heizungsstrom Card* einfügen.

### Manuelle Installation

1. `wp-heizungsstrom-card.js` nach `/config/www/` kopieren.
2. Unter *Einstellungen → Dashboards → ⋮ → Ressourcen* hinzufügen:
   * URL: `/local/wp-heizungsstrom-card.js?v=1.0.0`
   * Typ: **JavaScript-Modul**

---

## Voraussetzungen an die Sensoren

Damit Home Assistant Tageswerte in der Langzeitstatistik speichert, benötigen die beiden Sensoren eine gültige `state_class`:

* **Außentemperatur-Sensor:** `state_class: measurement` (liefert Tagesmittelwert `mean`)
* **Heizungsstrom-Sensor:** `state_class: total_increasing` oder `total` in `kWh` oder `Wh` (liefert Tagesverbrauch `change` / `sum`)

> **Tipp:** Es werden nur vollständig abgeschlossene Tage angezeigt (der laufende Tag wird bewusst ausgeblendet, um die Trendlinie nicht zu verfälschen). Der letzte abgeschlossene Tag ist blau markiert.

---

## Konfiguration (YAML)

```yaml
type: custom:wp-heizungsstrom-card
title: Heizungsstrom
outdoor_entity: sensor.aussentemperatur
energy_entity: sensor.wp_heizungsstrom
days: 180
min_energy: 0.2
theme: auto
show_trend: true
show_source: true
