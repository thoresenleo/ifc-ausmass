# Woher die Regeln kommen

Die Grenzwerte sind Voreinstellungen. **Es gelten dein Vertrag und die gültige Ausgabe der Norm.** Geprüft sind sie nicht am Original der ÖNORM, sondern an dieser frei zugänglichen Arbeit, die sie mit Seitenangaben auswertet:

> Tobias Dibon: *BIM-kompatible Ausschreibung und Abrechnung von Bau- und Gebäudetechnikleistungen*, Diplomarbeit, TU Wien 2022, Seiten 35–40 und 84–88. [Volltext bei der TU Wien](https://repositum.tuwien.at/bitstream/20.500.12708/136367/1/Dibon%20Tobias%20-%202022%20-%20BIM-kompatible%20Ausschreibung%20und%20Abrechnung%20von%20Bau-%20und...pdf)

| Regel im Programm | Grundlage laut Quelle |
| --- | --- |
| Fläche, Öffnungen bis 0,5 m² hohl für voll | ÖNORM B 2204:2021-01, Flächenmaß |
| Fläche, Öffnungen bis 4,0 m² hohl für voll | ÖNORM B 2204:2021-01, für Trockenbau, WDVS und Putz, wenn es für Leibungen und Randausbildungen keine eigenen Positionen gibt. Die LB-HB 022 sieht dasselbe in der LG 39 vor. |
| Volumen, Aussparungen bis 0,10 m³ hohl für voll | ÖNORM B 2204:2021-01, Raummaß von Beton |
| Leibungen, Länge | Leibungen bis 25 cm Breite nach Länge, darüber nach Fläche |
| Fläche, eigene Grenze | für andere Normen und Verträge |

## So misst IFC-Ausmaß

- **Nur Geometrie.** Die Mengen, die das Zeichenprogramm ins IFC schreibt, dienen nur zum Vergleich. Weichen sie ab, steht das unter „Hinweise“.
- **Bis einschließlich.** Eine Öffnung mit genau 0,50 m² zählt bei der Grenze 0,5 noch hohl für voll.
- **Jede Öffnung einzeln.** Überlappen sich zwei Öffnungen, zum Beispiel Fenster und Rollladenkasten, zählen sie als eine. Ragt eine Öffnung über die Wand hinaus, zählt nur der Teil in der Wand.
- **Nischen** mindern die Fläche nicht, aber das Volumen.
- **Gehrungen.** An Außenecken ist die Innenseite einer Wand kürzer als die Außenseite. Du wählst je Position die größere, die kleinere oder beide Seiten. Welche davon innen liegt, weiß das Programm nicht.
- **Leibungslänge** ist der Umfang der Öffnung. Kanten am Wandrand, etwa die Schwelle einer Tür, zählen nicht.
- **Rohbaumaße.** Putzstärken und Einbauten fließen nicht ein.
- **Runden.** Flächen je Zeile auf 2 Stellen, Volumen auf 3. So lässt sich jede Zeile mit dem Taschenrechner nachrechnen.

## Was es nicht kann

- Schalung, Bewehrung, Überhöhen, Zuschläge und Mindestmaße
- Leibungen, die nach Fläche statt nach Länge abgerechnet werden
- Putzflächen, die an Decken oder Querwände stoßen: Es zählt die ganze Wandseite
- Schichten einer Wand einzeln, wenn sie im IFC nur als ein Körper stehen
- Gekrümmte Bauteile und mehrfach geneigte Dächer misst es, meldet sie aber zum Nachprüfen
