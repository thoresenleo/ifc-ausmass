# IFC-Ausmaß

[![CI](https://github.com/thoresenleo/ifc-ausmass/actions/workflows/ci.yml/badge.svg)](https://github.com/thoresenleo/ifc-ausmass/actions/workflows/ci.yml)

**Abrechnungsmengen aus IFC-Modellen, mit „hohl für voll“.** Eine einzige HTML-Datei, die ohne Installation und ohne Internet läuft.

[**Im Browser öffnen**](https://thoresenleo.github.io/ifc-ausmass/) oder [herunterladen](https://github.com/thoresenleo/ifc-ausmass/releases/latest) und doppelklicken.

![Links die Positionen, rechts das Modell und das Aufmaßblatt einer Wand](docs/bilder/oberflaeche.jpg)

## Das Problem

Ein IFC-Modell kennt von einer Wand zwei Flächen: brutto (nichts abgezogen) und netto (alles abgezogen). Abgerechnet wird in Österreich meistens keine davon. Kleine Öffnungen zählen *hohl für voll*, große werden abgezogen, und die Grenze hängt vom Gewerk ab.

| Dieselbe Wand, 10,00 × 2,80 m | |
| --- | ---: |
| brutto | 28,00 m² |
| Öffnungen bis 4,0 m² hohl für voll | 21,40 m² |
| Öffnungen bis 0,5 m² hohl für voll | 18,04 m² |
| netto | 17,88 m² |

IFC-Ausmaß misst jede Öffnung in der Geometrie und wendet die Regel an, die du je Position wählst.

## Was es kann

- **Positionen vorschlagen** aus Bauteilart, Material und Dicke. Regel, Nummer, Text und Wandseite änderst du mit einem Klick.
- **Aufmaßblatt je Wand:** bemaßte Ansicht mit Maßkette. Schraffiert ist hohl für voll, durchkreuzt ist abgezogen.
- **Excel-Export** mit Formeln: Positionen, Aufmaß Zeile für Zeile, jede Öffnung mit Grund, Prüfhinweise und Bauteile ohne Position.
- **ONLV-Export** nach ÖNORM A 2063 (Ausgabe 2021) als Entwurfs-LV mit Mengen, zum Weiterarbeiten im AVA-Programm. Ansehen und
  vergleichen lässt sich die Datei mit dem [LV-Viewer](https://github.com/thoresenleo/lv-viewer).
- **Modell prüfen:** falsche Bruttoflächen im IFC, doppelte Bauteile, Öffnungen neben der Wand, Exporte ohne Öffnungen.
- **Planstand wechseln:** Positionen sichern und auf das neue Modell anwenden.

Deine Datei bleibt auf deinem Computer. Das Programm darf keine Verbindung nach außen aufbauen, das sperrt eine Regel in der Datei selbst (Content Security Policy).

## Richtig exportieren

Die Öffnungen müssen als eigene Objekte im IFC stehen. In **Archicad** passt der „Allgemeine Übersetzer IFC4“, **nicht** „IFC4 Reference View“: Dort fehlen sie, und IFC-Ausmaß warnt dich. Getestet ist es mit IFC2x3 und IFC4 als `.ifc`; gepackte `.ifcZIP` lassen sich auch öffnen. IFC4x3 sollte gehen, ist aber ungetestet.

## Wie genau ist es?

- Beispielmodelle mit von Hand gerechneten Maßen, in Metern und Millimetern, laufen als automatische Tests.
- Eine zweite Geometrie-Engine (IfcOpenShell) rechnet Volumen und Wandflächen nach. Bei sieben Dateien, darunter echte Exporte aus Archicad 30 und Revit 2020, lag keiner von 260 Werten mehr als 0,5 % daneben.
- Die Wandflächen des Archicad-Modells stimmen mit Archicads eigenen Mengen überein.
- Die ONLV-Datei besteht die Prüfung gegen das offizielle Schema. In einem AVA-Programm ist sie noch nicht getestet.

Woher die Grenzwerte kommen, wie genau gemessen wird und was fehlt, steht in [docs/regeln.md](docs/regeln.md). **Ohne Gewähr:** Es gelten dein Vertrag und die gültige Norm. IFC-Ausmaß ist kein Produkt von Austrian Standards.

## Selbst bauen

```
npm ci
npm test
npm run build
```

Mit Node 22 oder neuer. `npm run build` schreibt `ifc-ausmass.html` und `docs/index.html`. Der Rechenkern liegt in `src/measure.js`, die Regeln in `src/rules.js`.

## In English

IFC-Ausmaß turns IFC models into billing quantities. IFC only knows gross and net areas; Austrian and similar contracts bill something in between, where small openings are not deducted. The tool measures every opening from the geometry, applies a threshold per item (0.5 m², 4 m², 0.10 m³ or your own), and exports an Excel workbook with live formulas and an ÖNORM A 2063 bill of quantities. One offline HTML file, no upload. The interface is in German.

## Lizenz

[MIT](LICENSE). Enthält web-ifc (MPL 2.0) und three.js (MIT), siehe [THIRD_PARTY.md](THIRD_PARTY.md).
