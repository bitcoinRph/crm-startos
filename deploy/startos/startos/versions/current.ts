import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const v1_24_0_0 = VersionInfo.of({
  version: '1.24.0:0',
  releaseNotes: {
    en_US:
      "Search is faster, finds full names and ignores accents, so jose finds José. Set a workspace time zone in Settings, Currencies: months and due dates follow it, and a task due today is no longer overdue. Mail from a subdomain links to the parent company, and mail from real people at info@ or sales@ addresses is kept. Research a person asks for runs on that person's Codex connection, a failed research run retries within minutes, and the agent marks a fact confirmed only when it read the source. AI agents on the MCP interface can archive and restore records and can retry a create without making a duplicate. CSV import updates the close date of a closed deal, and pages load less code. The update adds seven database migrations, which run on start. On a large database the search migration takes about 16 seconds per 140,000 records. Back up before you update.",
    es_ES:
      'La búsqueda es más rápida, encuentra nombres completos e ignora los acentos, así que jose encuentra José. Defina una zona horaria del espacio de trabajo en Ajustes, Monedas: los meses y las fechas de vencimiento la siguen, y una tarea que vence hoy ya no aparece vencida. El correo de un subdominio se vincula a la empresa principal, y se conserva el correo de personas reales en direcciones info@ o sales@. La investigación que pide una persona usa la conexión de Codex de esa persona, una investigación fallida se reintenta en minutos y el agente marca un dato como confirmado solo cuando leyó la fuente. Los agentes de IA en la interfaz MCP pueden archivar y restaurar registros y reintentar una creación sin duplicarla. La importación CSV actualiza la fecha de cierre de una oportunidad cerrada, y las páginas cargan menos código. La actualización añade siete migraciones de la base de datos, que se ejecutan al iniciar. En una base grande, la migración de búsqueda tarda unos 16 segundos por cada 140.000 registros. Haga una copia de seguridad antes de actualizar.',
    de_DE:
      'Die Suche ist schneller, findet vollständige Namen und ignoriert Akzente, sodass jose auch José findet. Legen Sie unter Einstellungen, Währungen eine Arbeitsbereich-Zeitzone fest: Monate und Fälligkeiten folgen ihr, und eine heute fällige Aufgabe gilt nicht mehr als überfällig. E-Mails von einer Subdomain werden der übergeordneten Firma zugeordnet, und E-Mails echter Personen von info@- oder sales@-Adressen bleiben erhalten. Recherche, die eine Person anfordert, läuft über deren Codex-Verbindung, eine fehlgeschlagene Recherche wird innerhalb von Minuten wiederholt, und der Agent markiert eine Angabe nur dann als bestätigt, wenn er die Quelle gelesen hat. KI-Agenten an der MCP-Schnittstelle können Datensätze archivieren und wiederherstellen und ein Anlegen ohne Duplikat wiederholen. Der CSV-Import aktualisiert das Abschlussdatum eines abgeschlossenen Deals, und Seiten laden weniger Code. Das Update fügt sieben Datenbankmigrationen hinzu, die beim Start laufen. Bei einer großen Datenbank dauert die Such-Migration etwa 16 Sekunden pro 140.000 Datensätze. Erstellen Sie vor dem Update eine Sicherung.',
    pl_PL:
      'Wyszukiwanie jest szybsze, znajduje pełne imiona i nazwiska oraz pomija akcenty, więc jose znajduje José. Ustaw strefę czasową obszaru roboczego w Ustawienia, Waluty: miesiące i terminy się do niej stosują, a zadanie z terminem na dziś nie jest już zaległe. Poczta z subdomeny łączy się z firmą nadrzędną, a poczta od prawdziwych osób z adresów info@ lub sales@ jest zachowywana. Badanie, o które prosi osoba, działa na jej połączeniu Codex, nieudane badanie jest ponawiane w ciągu minut, a agent oznacza fakt jako potwierdzony tylko wtedy, gdy przeczytał źródło. Agenci AI w interfejsie MCP mogą archiwizować i przywracać rekordy oraz ponowić tworzenie bez duplikatu. Import CSV aktualizuje datę zamknięcia zamkniętej szansy sprzedaży, a strony ładują mniej kodu. Aktualizacja dodaje siedem migracji bazy danych, które działają przy starcie. W dużej bazie migracja wyszukiwania trwa około 16 sekund na 140 000 rekordów. Wykonaj kopię zapasową przed aktualizacją.',
    fr_FR:
      'La recherche est plus rapide, trouve les noms complets et ignore les accents : jose trouve José. Définissez un fuseau horaire de l’espace de travail dans Paramètres, Devises : les mois et les échéances le suivent, et une tâche due aujourd’hui n’est plus en retard. Le courrier d’un sous-domaine est rattaché à l’entreprise parente, et le courrier de vraies personnes aux adresses info@ ou sales@ est conservé. La recherche demandée par une personne utilise sa connexion Codex, une recherche échouée est relancée en quelques minutes, et l’agent ne marque un fait comme confirmé que s’il a lu la source. Les agents d’IA de l’interface MCP peuvent archiver et restaurer des fiches et relancer une création sans doublon. L’import CSV met à jour la date de clôture d’une affaire clôturée, et les pages chargent moins de code. La mise à jour ajoute sept migrations de base de données, exécutées au démarrage. Sur une grande base, la migration de recherche prend environ 16 secondes pour 140 000 fiches. Faites une sauvegarde avant la mise à jour.',
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})

export const current = VersionInfo.of({
  version: '1.24.0:1',
  releaseNotes: {
    en_US:
      'Package-only update: builds the package with StartOS SDK 5.0.1, which fixes published advisories in the SDK (zod, js-yaml, brace-expansion, cross-spawn and others). Needs StartOS 0.4.3 or later. The optional Ollama dependency is declared in the new SDK form and still applies only when local inference is on. No change to the CRM, its data or its settings.',
    es_ES:
      'Actualización solo del paquete: compila el paquete con el SDK 5.0.1 de StartOS, que corrige avisos publicados en el SDK (zod, js-yaml, brace-expansion, cross-spawn y otros). Requiere StartOS 0.4.3 o posterior. La dependencia opcional de Ollama se declara con la nueva forma del SDK y sigue aplicándose solo con la inferencia local activada. No cambian el CRM, sus datos ni sus ajustes.',
    de_DE:
      'Reines Paket-Update: baut das Paket mit dem StartOS-SDK 5.0.1, das veröffentlichte Sicherheitshinweise im SDK (zod, js-yaml, brace-expansion, cross-spawn und andere) behebt. Benötigt StartOS 0.4.3 oder neuer. Die optionale Ollama-Abhängigkeit ist in der neuen SDK-Form deklariert und gilt weiterhin nur bei eingeschalteter lokaler Inferenz. CRM, Daten und Einstellungen bleiben unverändert.',
    pl_PL:
      'Aktualizacja tylko pakietu: buduje pakiet z SDK StartOS 5.0.1, które usuwa opublikowane luki w SDK (zod, js-yaml, brace-expansion, cross-spawn i inne). Wymaga StartOS 0.4.3 lub nowszego. Opcjonalna zależność od Ollama jest zadeklarowana w nowej formie SDK i nadal obowiązuje tylko przy włączonej lokalnej inferencji. CRM, dane i ustawienia bez zmian.',
    fr_FR:
      'Mise à jour du paquet uniquement : construit le paquet avec le SDK StartOS 5.0.1, qui corrige des avis publiés dans le SDK (zod, js-yaml, brace-expansion, cross-spawn et d’autres). Nécessite StartOS 0.4.3 ou plus récent. La dépendance facultative à Ollama est déclarée sous la nouvelle forme du SDK et ne s’applique toujours que si l’inférence locale est activée. Le CRM, ses données et ses réglages ne changent pas.',
  },
  migrations: {
    up: async () => {},
    down: async () => {},
  },
})
