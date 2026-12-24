import { storeJson } from './fileModels/store.json'
import { i18n } from './i18n'
import { sdk } from './sdk'
import {
  agentPort,
  apiPort,
  appDir,
  appPort,
  assetsDir,
  crmUser,
  crmVolumePaths,
  csvList,
  localInferenceContextWindowTokens,
  mediaDir,
  ollamaHostId,
  ollamaPackageId,
  ollamaPort,
  postgresDb,
  postgresPort,
  postgresUser,
  sandboxCacheDir,
  workflowDataDir,
} from './utils'

const origin = (url: string) => new URL(url).origin

export const main = sdk.setupMain(async ({ effects }) => {
  const store = await storeJson.read().const(effects)
  if (!store) throw new Error('store.json has not been seeded')

  const urls = (await sdk.host
    .getOwn(effects, 'ui', (host) => {
      const address = host?.bindings[appPort]?.interfaces['ui']?.addressInfo
      if (!address) return { preferred: [], all: [] }
      return {
        preferred: address.public.format('urlstring'),
        all: address.nonLocal.format('urlstring'),
      }
    })
    .const()) ?? { preferred: [], all: [] }

  const origins = [...new Set(urls.all.map(origin))]
  const publicUrl =
    store.signIn.publicUrl ||
    urls.preferred.map(origin)[0] ||
    origins[0] ||
    `http://127.0.0.1:${appPort}`
  const appUrls = [...new Set([publicUrl, ...origins])]

  const allowedSignIn = [
    ...new Set([...csvList(store.signIn.allowedSignIn), store.admin.email]),
  ].filter(Boolean)

  const databaseUrl = `postgresql://${postgresUser}:${store.postgresPassword}@127.0.0.1:${postgresPort}/${postgresDb}`

  const google =
    store.signIn.googleClientId && store.signIn.googleClientSecret
      ? {
          GOOGLE_CLIENT_ID: store.signIn.googleClientId,
          GOOGLE_CLIENT_SECRET: store.signIn.googleClientSecret,
        }
      : {}

  const microsoft =
    store.signIn.microsoftClientId && store.signIn.microsoftClientSecret
      ? {
          MICROSOFT_CLIENT_ID: store.signIn.microsoftClientId,
          MICROSOFT_CLIENT_SECRET: store.signIn.microsoftClientSecret,
          ...(store.signIn.microsoftTenantId && {
            MICROSOFT_TENANT_ID: store.signIn.microsoftTenantId,
          }),
        }
      : {}

  const optional = (name: string, value: string) =>
    value ? { [name]: value } : {}

  const ollama = store.agent.localInference
    ? await sdk.host
        .getBridgeAddress(effects, {
          packageId: ollamaPackageId,
          hostId: ollamaHostId,
          internalPort: ollamaPort,
        })
        .const()
    : null
  if (store.agent.localInference && !ollama)
    throw new Error(
      'Local inference is configured but the Ollama service is not reachable. Install and start Ollama, or clear the model ID in Configure Local Inference.',
    )
  const localInference =
    store.agent.localInference && ollama
      ? {
          baseURL: `http://${ollama}/v1`,
          modelId: store.agent.localInference.modelId,
          contextWindowTokens: localInferenceContextWindowTokens,
          maxOutputTokens: store.agent.localInference.maxOutputTokens,
        }
      : null

  const inferenceMode = localInference
    ? 'LOCAL'
    : store.agent.aiGatewayApiKey
      ? 'LEGACY_GATEWAY'
      : 'DISABLED'
  const localInferenceHost = localInference
    ? new URL(localInference.baseURL).hostname
    : ''

  const env = {
    NODE_ENV: 'production',
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_SECRET: store.authSecret,
    ALLOWED_SIGN_IN: allowedSignIn.join(','),
    PASSWORD_SIGN_IN: 'true',
    API_URL: publicUrl,
    API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`,
    APP_URL: appUrls.join(','),
    AGENT_URL: `http://127.0.0.1:${agentPort}`,
    AGENT_BRIDGE_SECRET: store.bridgeSecret,
    CRON_SECRET: store.cronSecret,
    CRM_MEDIA_DIR: mediaDir,
    ...optional('CRM_SECRETS_KEY', store.secretsKey),
    CRM_INFERENCE_MODE: inferenceMode,
    ...optional('CRM_LOCAL_INFERENCE_ALLOWED_HOSTS', localInferenceHost),
    NEXT_TELEMETRY_DISABLED: '1',
    ...(store.agent.telemetry ? {} : { CRM_TELEMETRY_DISABLED: '1' }),
    ...google,
    ...microsoft,
    ...optional('AI_GATEWAY_API_KEY', store.agent.aiGatewayApiKey),
    ...optional('PERPLEXITY_API_KEY', store.agent.perplexityApiKey),
    ...optional('GITHUB_TOKEN', store.agent.githubToken),
    ...optional('BLOB_READ_WRITE_TOKEN', store.agent.blobToken),
    ...(localInference
      ? { CRM_LOCAL_INFERENCE_JSON: JSON.stringify(localInference) }
      : {}),
  }

  const postgresSub = sdk.SubContainer.of(
    effects,
    { imageId: 'postgres' },
    sdk.Mounts.of().mountVolume({
      volume: sdk.volumes.main,
      subpath: 'postgresql',
      mountpoint: '/var/lib/postgresql',
      readonly: false,
    }),
    'postgres',
  )

  const crmSub = sdk.SubContainer.of(
    effects,
    { imageId: 'crm' },
    sdk.Mounts.of()
      .mountVolume({
        volume: sdk.volumes.main,
        subpath: 'agent/workflow-data',
        mountpoint: workflowDataDir,
        readonly: false,
      })
      .mountVolume({
        volume: sdk.volumes.main,
        subpath: 'agent/sandbox-cache',
        mountpoint: sandboxCacheDir,
        readonly: false,
      })
      .mountVolume({
        volume: sdk.volumes.main,
        subpath: 'media',
        mountpoint: mediaDir,
        readonly: false,
      })
      .mountAssets({ subpath: null, mountpoint: assetsDir }),
    'crm',
  )

  return sdk.Daemons.of(effects)
    .addDaemon('postgres', {
      subcontainer: postgresSub,
      exec: {
        command: sdk.useEntrypoint(['-c', 'listen_addresses=127.0.0.1']),
        env: {
          POSTGRES_USER: postgresUser,
          POSTGRES_PASSWORD: store.postgresPassword,
          POSTGRES_DB: postgresDb,
          PGDATA: '/var/lib/postgresql/data',
        },
      },
      ready: {
        display: null,
        fn: async () => {
          const { exitCode } = await postgresSub.exec([
            'pg_isready',
            '-q',
            '-h',
            '127.0.0.1',
            '-U',
            postgresUser,
            '-d',
            postgresDb,
          ])
          return exitCode === 0
            ? { result: 'success', message: i18n('PostgreSQL is ready') }
            : { result: 'loading', message: i18n('Waiting for PostgreSQL') }
        },
      },
      requires: [],
    })
    .addOneshot('crm-volume-owner', {
      subcontainer: crmSub,
      exec: {
        command: [
          'find',
          ...crmVolumePaths,
          '(',
          '!',
          '-user',
          crmUser,
          '-o',
          '!',
          '-group',
          crmUser,
          ')',
          '-exec',
          'chown',
          '-h',
          `${crmUser}:${crmUser}`,
          '{}',
          '+',
        ],
        user: 'root',
      },
      requires: [],
    })
    .addOneshot('migrate', {
      subcontainer: crmSub,
      exec: {
        command: ['bunx', 'prisma', 'migrate', 'deploy'],
        cwd: `${appDir}/packages/db`,
        user: crmUser,
        env,
      },
      requires: ['postgres', 'crm-volume-owner'],
    })
    .addOneshot('local-account', {
      subcontainer: crmSub,
      exec: {
        command: ['bun', 'scripts/local-account.ts'],
        cwd: `${appDir}/apps/api`,
        user: crmUser,
        env: {
          ...env,
          LOCAL_ACCOUNT_EMAIL: store.admin.email,
          LOCAL_ACCOUNT_PASSWORD: store.admin.password,
        },
      },
      requires: ['migrate'],
    })
    .addDaemon('api', {
      subcontainer: crmSub,
      exec: {
        command: ['bun', 'dist/main.js'],
        cwd: `${appDir}/apps/api`,
        user: crmUser,
        env: { ...env, PORT: String(apiPort) },
      },
      ready: {
        display: i18n('API'),
        fn: () =>
          sdk.healthCheck.checkWebUrl(
            effects,
            `http://127.0.0.1:${apiPort}/health`,
            {
              successMessage: i18n('The API is ready'),
              errorMessage: i18n('The API is not ready'),
            },
          ),
      },
      requires: ['local-account'],
    })
    .addDaemon('app', {
      subcontainer: crmSub,
      exec: {
        command: ['bun', 'run', 'start'],
        cwd: `${appDir}/apps/app`,
        user: crmUser,
        env: { ...env, PORT: String(appPort) },
      },
      ready: {
        display: i18n('Web Interface'),
        gracePeriod: 60_000,
        fn: () =>
          sdk.healthCheck.checkPortListening(effects, appPort, {
            successMessage: i18n('The web interface is ready'),
            errorMessage: i18n('The web interface is not ready'),
          }),
      },
      requires: ['api'],
    })
    .addDaemon('agent', {
      subcontainer: crmSub,
      exec: {
        command: ['bun', 'run', 'start'],
        cwd: `${appDir}/apps/agent`,
        user: crmUser,
        env: { ...env, AGENT_PORT: String(agentPort) },
      },
      ready: {
        display: i18n('Research Agent'),
        gracePeriod: 60_000,
        fn: () =>
          sdk.healthCheck.checkPortListening(effects, agentPort, {
            successMessage: i18n('The research agent is ready'),
            errorMessage: i18n('The research agent is not ready'),
          }),
      },
      requires: ['migrate'],
    })
    .addDaemon('scheduler', {
      subcontainer: crmSub,
      exec: {
        command: ['node', `${assetsDir}/scheduler.mjs`],
        cwd: appDir,
        user: crmUser,
        env: {
          API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`,
          CRON_SECRET: store.cronSecret,
        },
      },
      ready: {
        display: null,
        fn: () => ({ result: 'success', message: null }),
      },
      requires: ['api'],
    })
})
