import { VersionInfo } from '@start9labs/start-sdk'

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
