import { VersionGraph } from '@start9labs/start-sdk'
import { current } from './current'
import { v1_24_0_0 } from './previous'

export const versionGraph = VersionGraph.of({
  current,
  other: [v1_24_0_0],
})
