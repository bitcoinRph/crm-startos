import { VersionGraph } from '@start9labs/start-sdk'
import { current, v1_24_0_0 } from './current'

export const versionGraph = VersionGraph.of({
  current,
  other: [v1_24_0_0],
})
