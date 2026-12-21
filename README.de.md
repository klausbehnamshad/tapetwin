# TapeTwin

[English](README.md)

Mit TapeTwin kannst du Interviews aus Oral History und Digital Humanities Wort für Wort an der Aufnahme prüfen, das Transkript korrigieren und sensible Stellen in Text und Ton schützen.

![Englische Prüfansicht mit Wellenform, zwei Sprecherhinweisen, hervorgehobenen Namen und Transkriptionsmarken](docs/img/review.png)

## Funktionen

- Springe zu auffälligen Stellen, ändere das Abspieltempo und prüfe die Sprecherrollen.
- Weise Sprecher zu, korrigiere Text, teile Sätze und verbinde aufeinanderfolgende Sätze derselben Person.
- Markiere Pausen, unverständliche Stellen, unsichere Wörter, Laute, Ereignisse und Abbrüche nach einem Transkriptionsprofil.
- Suche und ersetze ganze Wörter oder Wortfolgen. Geschützte Stellen werden übersprungen.
- Finde mögliche Namen und Datumsangaben mit lokalen Regeln und einer optionalen Namensliste.
- Ersetze markierten Text durch nummerierte Platzhalter und überdecke den zugehörigen Ton mit Stille oder einem Signal.
- Exportiere TXT, WebVTT, SRT, TEI P5 und QDA-Text, auf Wunsch mit geschütztem WAV.
- Setze eine Prüfung fort, prüfe Journal und Siegel, vergleiche zwei Prüfungen und lies den Bericht über die Korrekturen.
- Wechsle zwischen Deutsch und Englisch.

## Eingabe

Öffne eine UTF-8-Datei `NAME.diar2.json` aus einer lokalen Spracherkennung und die zugehörige Aufnahme als WAV, MP3 oder M4A. Beide Dateien brauchen denselben zeitlichen Nullpunkt. Die Dateinamen dürfen sich unterscheiden.

Die diar2-Datei gruppiert Wörter zu Sätzen und Redebeiträgen. Zu jedem Wort gehören Zeiten, eine Sprecherzuordnung und ein Wert für die Erkennungssicherheit. Der Wert kann unbekannt sein. Die `hoerliste` enthält Prüfhinweise, etwa auf einen möglichen Sprecherwechsel. Siehe [Dateivertrag](docs/contract.md) und [Beispieleingabe](fixtures/synth/synth.diar2.json).

## Schnellstart

Wenn TapeTwin schon läuft, wähle **Mit Beispiel ausprobieren**. Hör dir im 15 Sekunden langen Gespräch die Frage an, die auf „Am Fluss“ folgt. Entscheide, wo der Sprecher wechselt.

Für den lokalen Start brauchst du Node.js ab 24.12 und npm. Setze `H` auf den absoluten Pfad deiner Projektkopie.

```sh
H=/absolute/path/to/tapetwin
npm --prefix "$H" ci
npm --prefix "$H" run build
npm --prefix "$H" run preview -- --host 127.0.0.1
```

Öffne die lokale Adresse, die Vite ausgibt. Für dein eigenes Interview klickst du auf **Dateien auswählen** oder ziehst beide Dateien auf die Seite. Für die Ansicht aus den Bildern öffnest du in einer neuen Sitzung [extended.diar2.json](fixtures/synth/extended.diar2.json) und [extended.wav](fixtures/synth/extended.wav). Importiere dann unter **Journal** das [erweiterte Beispieljournal](fixtures/synth/extended.journal.jsonl).

## Prüfablauf

1. Trage dein **Kürzel** ein und hör den Anfang an. Bestätige die Rollen oder sieh dir den vorgeschlagenen Tausch an. Prüfe die Rollen auch bei leerer Hörliste.
2. Sortiere die Hörliste nach Dauer oder zeitlicher Reihenfolge und wähle einen Hinweis. Nahe Hinweise können ein Hörfenster teilen. Entscheide über jeden einzeln. Mit **Zurückstellen** bleibt er auf der offenen Liste.
3. Klicke auf ein Wort, um ab dort zu hören. Mit **Unsicher unter** stellst du die Schwelle ein. Eine Wellenlinie zeigt einen niedrigen Wert, `?` einen unbekannten Wert und `≈` eine geschätzte Zeit. Die Streifen unter der Wellenform zeigen die Sprecher in der gemeinsamen Aufnahme.
4. Wähle **Text** oder ändere den Sprecher des Satzes. Wähle im Beispiel den Hinweis zum Sprecherwechsel, klicke auf „War“, wähle **Teilen** und weise die Frage dem Interviewer zu. Überschneidet sich der Satz mit dem aktiven Hinweis, schließt die Teilung diesen Hinweis als berichtigt ab. Nutze bei anderen Korrekturen **Als berichtigt abschließen**. **Verbinden** zeigt eine Vorschau mit dem nächsten Satz derselben Person.
5. Setze unter **Marken** eine Marke am Satzanfang oder nach einem Wort. Um eine Marke zu ändern, entferne sie und setze sie neu. Wähle **Einfach** nach Dresing und Pehl, **Kompakt** oder lade ein [eigenes JSON-Profil](schemas/profile.schema.json) auf Basis der [Vorlage](src/einfach.json). Das Profil legt die Schreibweise in Text und Untertiteln fest. TEI und Journal behalten die zugrunde liegenden Entscheidungen.
6. Prüfe unter **Ersetzen** den Zusammenhang und wähle einen oder mehrere Treffer. Die Suche bleibt innerhalb eines Satzes und überspringt bestätigte Schutzstellen. Mit Rückgängig nimmst du alle Ersetzungen des Schritts zurück.
7. Prüfe offene Hinweise und den **Bericht**. Er vergleicht Wörter und Sprecher vor und nach der Korrektur in bestätigten oder berichtigten Zeiträumen. Die Platzhalter fließen dabei nicht ein. Kontrolliere den Text in **Übergabe**. Die [Tastaturübersicht](#tastatur) zeigt die Kürzel.

## Namen im Text schützen

Du pseudonymisierst von Hand. Klicke auf das erste Wort, wähle **Schützen**, gib das letzte Wort im selben Satz an und wähle Person, Ort, Organisation, Datum oder Sonstiges. In der Vorschau steht dann ein Platzhalter wie `[Person 1]`.

Prüfe die vorgeschlagenen weiteren Treffer. Der Abgleich verlangt dieselben Wörter und dieselbe Großschreibung. Äußere Satzzeichen bleiben unberücksichtigt. Bestätige nur Stellen, die dieselbe Person, denselben Ort oder dieselbe Sache meinen. Verwirf einen Treffer für eine namensgleiche Person und markiere ihn separat für einen eigenen Platzhalter. **Verworfene Treffer bleiben sichtbar.** Offene oder ungültige Schutzstellen sperren den Export.

Unter **Vorschläge** nutzt TapeTwin lokale Regeln. Steht direkt nach *Herr*, *Herrn*, *Frau*, *Dr*, *Prof* oder *Doktor* ein großgeschriebenes Wort, schlägt TapeTwin es als möglichen Namen vor. Folgt im selben Satz auf *in*, *nach*, *aus*, *bei* oder *von* ein großgeschriebenes Wort, schlägt es einen Ort vor. Die Regeln finden auch Wörter mit Ziffern und Datumsangaben wie *4. April 1976*.

Du kannst eine UTF-8-Liste mit einem Namen pro Zeile laden. Sie bleibt für diese Sitzung im Arbeitsspeicher. Beim Listenabgleich spielt die Großschreibung keine Rolle. Prüfe jeden Vorschlag vor dem Schützen. Halte den Ersetzungsschlüssel `NAME.ersetzungen.json` vertraulich.

## Namen im Ton schützen

1. Öffne die **Hörkontrolle**, sobald du die Schutzstellen im Text geklärt hast. Aus den Wortzeiten jeder bestätigten Stelle entsteht ein Intervall mit 150 ms Rand auf beiden Seiten, begrenzt durch die Aufnahme. Überlappende Intervalle werden verbunden. Geschätzte Zeiten kommen zuerst.
2. Wähle Stille oder einen 1-kHz-Ton. Die Wellenform zeigt das Original. Klicke auf **Ergebnis anhören** und achte auf hörbare Silben und angeschnittene Nachbarwörter. Korrigiere einzelne Grenzen oder verschiebe das ganze Intervall in Schritten von 10 ms.
3. Hör nach jeder Änderung erneut hin. **Intervall bestätigen** wird aktiv, sobald das Ergebnis vollständig abgespielt ist. Änderungen an Text, Sprechern, Satzstruktur oder Schutzstellen heben Tonentscheidungen auf, ebenso ein Rollentausch. Die WAV-Ausgabe bleibt gesperrt, bis alle aktuellen Intervalle für die gewählte Methode bestätigt sind.
4. Wähle **Geschütztes WAV** für das Paket. Hör die fertige Aufnahme vor der Weitergabe durch.

![Englische Hörkontrolle mit drei bestätigten Intervallen, Schutzgrenzen in der ursprünglichen Wellenform und Tasten für Schritte von 10 ms](docs/img/audio-review.png)

Für RIFF/WAVE in Mono oder Stereo verarbeitet TapeTwin PCM mit 16 oder 24 Bit und Gleitkomma mit 32 Bit. Die App bearbeitet WAV blockweise, erhält die Samples außerhalb der Intervalle bytegleich und entfernt Metadatenblöcke. Sie lehnt 8-Bit-PCM, komprimiertes WAV, RF64 und WAV über 4 GiB ab.

MP3 und M4A erfordern einen passenden Browserdecoder. Für den Tonschutz gilt eine Grenze von 30 Minuten. Das Ergebnis ist ein WAV mit 16 Bit. Außerhalb der Intervalle entspricht es dem im Browser dekodierten und auf 16 Bit gerundeten Ton. Siehe [Details zum Tonschutz](docs/audio.md).

## Ausgaben

Wähle unter **Übergabe** eine neutrale Kennung aus Kleinbuchstaben von a bis z, Ziffern und Bindestrichen. Sie steht auch im TEI-Titel. Alle fünf Textformate sind vorausgewählt. Über **Nur Text laden** erhältst du `transcript.txt` separat.

| Format | Inhalt |
| --- | --- |
| TXT | Redebeiträge mit Zeitmarken und eingebetteten Einwürfen |
| WebVTT | Sprecherkennungen und eigene Untertitel für Einwürfe, auch bei Überlappung |
| SRT | Nummerierte Untertitel mit vorangestellten Sprecherrollen und eingebetteten Einwürfen |
| TEI P5 | Verknüpfte Sprecher, Zeitachse, Transkriptionsmarken und Zusammenfassung der Änderungen |
| QDA-Text | Sprecherkürzel und Zeitmarken am Ende der Redebeiträge, etwa `#00:00:04-2#` |

**Halte das gesamte Paket `NAME.tapetwin.zip` vertraulich.** Das ZIP ist unverschlüsselt. Prüfe jede einzelne Datei vor der Weitergabe.

- `geschuetzt/` enthält die gewählten geschützten Texte und auf Wunsch das geprüfte WAV.
- `arbeitsfassung/` enthält die korrigierte diar2-Datei einschließlich der Ursprungsfelder und auf Wunsch ungeschützte Textkopien.
- Im Hauptverzeichnis stehen `NAME.tapetwin.journal.jsonl`, `NAME.tapetwin.seal.json` und `NAME.ersetzungen.json`. Journal und Ersetzungsschlüssel können Klarnamen und ursprüngliche Textstellen enthalten.

## Journal und Nachweis

Im Journalkopf stehen die SHA-256-Prüfsummen der ursprünglichen JSON-Datei und der Aufnahme. Jede Entscheidung verweist auf den vorherigen Hash. Beim erneuten Abspielen des Journals wendet TapeTwin die Entscheidungen der Reihe nach auf das ursprüngliche Transkript an. Rückgängig erzeugt einen neuen Eintrag. Das Siegel hält Zeilenzahl und letzten Hash fest. Bewahre eine vertrauenswürdige Kopie getrennt auf, um ein gekürztes Journal zu erkennen. Die Hashkette allein belegt keine Urheberschaft.

Sichere Journal und Siegel unter **Journal**. Beim **Importieren** prüft TapeTwin beide Eingaben und die Kette. Es spielt alle Entscheidungen erneut durch. Bei einem Konflikt bleiben beide Stände erhalten und der bisherige bleibt aktiv. **Mit zweiter Prüfung vergleichen** zeigt Unterschiede der Ergebnisse für dasselbe Dateipaar. Kürzel und Reihenfolge der Bearbeitung spielen dabei keine Rolle. Beide Stände bleiben unverändert.

So prüfst du das Beispiel nach der Installation mit dem [Prüfprogramm](docs/core.md#verification).

```sh
F="$H/fixtures/synth"
node "$H/tools/verify.mjs" --journal "$F/synth.journal.jsonl" \
  --diar2 "$F/synth.diar2.json" --audio "$F/synth.wav" \
  --seal "$F/synth.seal.json" --expect "$F/synth.expected.json"
```

Verwende für deine Prüfung das exportierte Journal, beide Originaldateien und ein vertrauenswürdiges Siegel. Lass `--expect` weg, wenn dir keine unabhängig erstellte Sollfassung vorliegt.

## Datenschutz und Sicherheitsmodell

TapeTwin verarbeitet das Dateipaar lokal. Der Browser lädt die App und bei Bedarf das Beispiel vom Server. Während der Prüfung eigener Dateien stellt die App keine Netzwerkanfragen. Die Content Security Policy beschränkt Verbindungen und Medien auf denselben Ursprung und lokale Blob-URLs. `check:offline` durchsucht die gebaute App und prüft die Richtlinie. Browsertests überwachen zusätzlich die Anfragen während der Prüfung.

IndexedDB speichert Journal und Siegel. Bewahre beide Originaldateien selbst auf. Das Beispiel und eigene Dateien haben getrennte Sitzungen. Über Web Locks kann pro Sitzung ein Tab schreiben. Ein zweiter Tab öffnet sich schreibgeschützt. Öffne das Dateipaar nach dem Schließen des ersten Tabs erneut. Um beim ersten offenen Hinweis fortzufahren, öffne dieselben Dateien im selben Browserprofil unter derselben Adresse mit gleichem Protokoll, Host und Port. Sichere Journal und Siegel vor dem Leeren des Browserspeichers. Behandle das Browserprofil vertraulich.

## Einbindung

Stelle den Inhalt von `dist/` auf einem vertrauenswürdigen statischen Webserver bereit. Auch ein Unterpfad ist möglich. Nutze HTTPS oder localhost mit IndexedDB und Web Locks. Die App benötigt keinen eigenen Anwendungsserver.

[tool.json](tool.json) beschreibt Dateitypen, Vorauswahl, Vertraulichkeit, Schemas und Prüfwerkzeuge für die Einbindung. Orientiere dich bei der Übergabe am [Dateivertrag](docs/contract.md). Entpacke für diar2meta das ZIP in einen neuen privaten Ordner. Übergib nur `arbeitsfassung/NAME.diar2.json` und wähle einen neuen Ausgabeordner. Bewahre die Originale getrennt auf.

## Tastatur

Nutze die Kürzel außerhalb von Dialogen und Eingabefeldern. In der App findest du sie unter **Hilfe**.

| Tasten | Aktion |
| --- | --- |
| J / K | Nächster / vorheriger Hinweis |
| Leertaste / R | Abspielen oder pausieren / Hörfenster wiederholen |
| Eingabetaste / O | Rollen oder Hinweis bestätigen / Hinweis zurückstellen |
| 1 bis 9 | Sprecher nach Menüposition zuweisen |
| E / S | Satz bearbeiten / vor dem gewählten Wort teilen |
| M / B / F | Marken / verbinden / suchen und ersetzen |
| P / U / L / A | Drei Sekunden Pause / unverständlich / Lachen / Abbruch |
| V / N | Vermutetes Wort eingeben / Ereignis beschreiben |
| Strg+Z oder Cmd+Z | Letzte Entscheidung zurücknehmen |

## Grenzen

- Der exakte Abgleich übersieht Schreibvarianten. Vorschläge können Namen übersehen oder andere Wörter fälschlich markieren. Prüfe den gesamten Text samt verworfenen Treffern.
- Nur geschützte Textstellen erzeugen Tonintervalle. Prüfe geschätzte Zeiten nach Gehör. Stimme und Zusammenhang können Personen weiterhin erkennbar machen.
- Der Tonschutz für MP3 und M4A ist auf 30 Minuten begrenzt und hängt von Codec und Arbeitsspeicher ab. Die Wellenformübersicht reicht bei diesen Formaten bis 20 Minuten und 120 MiB. Nutze für längere Aufnahmen ein unterstütztes WAV.
- Das gesamte ZIP mit Kopfzeilen und allen Dateien muss kleiner als 4.294.967.295 Byte bleiben (ZIP32). Die Eingabegrenze für WAV liegt bei 4 GiB.
- Der Browser kann lokale Daten entfernen. Sichere sie separat. Die Kennzahlen im Bericht beziehen sich nur auf bestätigte oder berichtigte Stellen.
- Import und synchrone Wiedergabe in MAXQDA und ATLAS.ti sind in beiden Programmen noch ungeprüft.

## Entwicklung und Prüfungen

Installiere und baue die App wie im Schnellstart beschrieben, bevor du die Browser- und Offlineprüfungen startest. Die Tabelle nennt die Werkzeuge für jede Prüfung. Nutze Chromium von Playwright, eine lokale Chrome-Installation auf macOS oder `CHROMIUM_PATH`. Gib für diar2meta die absoluten Pfade in `DIAR2META_PYTHON` und `DIAR2META_SCRIPT` an. Das geht in der Umgebung oder in `.env.local`.

| Voraussetzung | Befehl | Zweck |
| --- | --- | --- |
| Node.js | `npm --prefix "$H" run build` | Typprüfung und statischer Build |
| Node.js | `npm --prefix "$H" run check:offline` | Externe Adressen im Build und CSP-Regeln |
| Node.js | `npm --prefix "$H" run check:verify-negative` | Ablehnung veränderter Journale und Eingaben |
| Node.js | `npm --prefix "$H" run check:extended` | Erweitertes Journal, Grenzen der Sprachclips und Fehlerfälle |
| Node.js | `npm --prefix "$H" run check:qda` | QDA-Grammatik, Redebeiträge und Zeitmarken |
| Chromium | `npm --prefix "$H" run test:e2e` | Prüfablauf, Speicherung, Export und Netzwerkzugriffe |
| Chromium | `npm --prefix "$H" run check:vtt` | Einlesen der WebVTT-Untertitel im Browser |
| Chromium | `node "$H/tools/screenshots.mjs"` | Beide Bildschirmbilder aus dem erweiterten Beispiel neu erzeugen |
| ffmpeg | `npm --prefix "$H" run check:fixtures` | Prüfsummen der Clips, Stille, Zeiten und Signalähnlichkeit |
| ffmpeg | `npm --prefix "$H" run check:srt` | SRT in WebVTT umwandeln und Untertitel vergleichen |
| ffmpeg + Chromium | `npm --prefix "$H" run check:audio` | Tonschutz, unveränderte Samples und Ausgabe einer einstündigen WAV-Datei |
| ffmpeg + ffprobe + Chromium + ps | `npm --prefix "$H" run check:long` | Wiedergabe, Zeitsprünge und Speicher bei einer Stunde synthetischem Ton |
| Python 3 | `npm --prefix "$H" test` | Modultests und Schemaprüfungen |
| Python 3 + Chromium | `npm --prefix "$H" run check:protection` | Prüfwerte in geschützten Dateien und ZIP-Metadaten |
| Python 3 + xmllint | `npm --prefix "$H" run check:tei` | Lokales RELAX-NG-Schema und Auflösung der Verweise |
| diar2meta | `npm --prefix "$H" run check:diar2meta` | Sprecherstatistik und Datumsbeleg aus der Arbeitsfassung |

## Beispieldaten

Beide deutschen Interviews sind erfunden. Der Interviewer spricht mit `de+m3`, die befragte Person mit `de+f2` aus eSpeak NG 1.52.0. Alle Beispieltöne einschließlich der Clips stehen unter GPL-3.0-or-later. Siehe [Quellen, Lizenz und Nachbau](fixtures/synth/README.md). Node.js kann beide WAV-Dateien aus den Clips bytegleich zusammensetzen. Die Sollfassungen sind unabhängig entstanden.

## Mitwirkende und Lizenz

Klaus Behnam Shad leitet das Projekt. Claude koordinierte die Spezifikation. Codex trug Planprüfung, Umsetzung und Tests bei. Der Code steht unter Apache-2.0. Siehe [LICENSE](LICENSE) und [NOTICE](NOTICE). `dist/LICENSES.txt` enthält die Hinweise zu den mitgelieferten Abhängigkeiten und die [Lizenz der Beispieltöne](LICENSES/GPL-3.0-or-later.txt).
