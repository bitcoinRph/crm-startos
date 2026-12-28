import { storeJson } from './fileModels/store.json'
import { ollamaDependency } from './manifest/i18n'
import { sdk } from './sdk'
import { ollamaHealthCheck, ollamaPackageId, ollamaVersionRange } from './utils'

const ollama = sdk.Dependency.optional(ollamaPackageId, {
  description: ollamaDependency,
  metadata: {
    title: 'Ollama',
    icon: 'https://raw.githubusercontent.com/Start9Labs/ollama-startos/master/icon.svg',
  },
  versionRange: ollamaVersionRange,
  kind: 'running',
  healthChecks: [ollamaHealthCheck],
  enabled: async ({ effects }) =>
    !!(await storeJson.read((s) => s.agent.localInference).const(effects)),
})

export const dependencies = sdk.Dependencies.of().addDependency(ollama)
