import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright-core'
import {
  CNM_BASE_URL,
  CnmCollectorError,
  type CnmCollectorConfig,
} from './collector'

// Login do CNM por usuário e senha, sem perfil de Chrome salvo: cada execução
// do robô abre um navegador limpo e entra de novo. Usuário e senha chegam só
// por variável de ambiente e nunca vão para log, mensagem de erro ou captura.

export const CNM_LOGIN_SELECTORS = {
  email: '#emailLogin:visible',
  password: '#senhaLogin:visible',
} as const

// O CNM identifica o "aparelho" por um número aleatório guardado no navegador.
// Navegador limpo a cada execução geraria um aparelho novo por dia; um número
// fixo faz o robô ser sempre o mesmo aparelho.
export const CNM_DEVICE_STORAGE_KEY = 'sessao_usuario_cnm'
export const CNM_DEFAULT_DEVICE_ID = '734519'

export const CNM_SESSION_IN_USE_TEXT = 'Usuário já autenticado'
export const CNM_LOGIN_ENDPOINT = 'Usuario/login'

// O servidor do CNM responde ao login com { tipo, mensagem }; "danger" é recusa
// (ex.: "Nome do usuário ou senha incorreto"). Qualquer outro formato segue
// para a conferência pela tela.
export function classifyCnmLoginResponse(body: unknown): CnmLoginOutcome | null {
  if (!body || typeof body !== 'object') return null
  const { tipo, mensagem } = body as { tipo?: unknown; mensagem?: unknown }
  if (tipo !== 'danger') return null
  const message = typeof mensagem === 'string' && mensagem.trim()
    ? mensagem.trim().slice(0, 200)
    : 'Recusa sem mensagem.'
  return { kind: 'erro', message }
}

export interface CnmCredentials {
  user: string
  password: string
}

export function readCnmCredentials(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): CnmCredentials {
  const user = environment.CNM_USER?.trim() ?? ''
  const password = environment.CNM_PASS ?? ''
  if (!user || !password) {
    throw new CnmCollectorError(
      'credenciais_ausentes',
      'Defina CNM_USER e CNM_PASS no ambiente antes de rodar o robô.',
    )
  }
  return { user, password }
}

export function readCnmDeviceId(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const value = environment.CNM_DISPOSITIVO?.trim() ?? ''
  return /^\d{4,9}$/.test(value) ? value : CNM_DEFAULT_DEVICE_ID
}

// Troca qualquer ocorrência das credenciais por *** antes de mostrar um texto.
export function redactCnmSecrets(
  text: string,
  credentials: CnmCredentials | null,
): string {
  if (!credentials) return text
  let result = text
  for (const secret of [credentials.password, credentials.user]) {
    if (secret.length < 3) continue
    result = result.split(secret).join('***')
  }
  return result
}

// "Ontem" no relógio da padaria, nunca no relógio UTC do servidor.
export function yesterdayInSaoPaulo(now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

export type CnmLoginOutcome =
  | { kind: 'ok' }
  | { kind: 'em_uso' }
  | { kind: 'erro'; message: string }

// Decide o resultado do login a partir do que a tela mostra. Separado da
// página para ser testado sem navegador.
export function classifyCnmLoginState(state: {
  bodyText: string
  loginFieldVisible: boolean
  hash: string
  dangerMessage: string | null
}): CnmLoginOutcome | null {
  if (state.bodyText.includes(CNM_SESSION_IN_USE_TEXT)) return { kind: 'em_uso' }
  if (state.dangerMessage?.trim()) {
    return { kind: 'erro', message: state.dangerMessage.trim().slice(0, 200) }
  }
  if (!state.loginFieldVisible && !state.hash.includes('/login')) return { kind: 'ok' }
  return null
}

export interface CnmEphemeralBrowser {
  browser: Browser
  context: BrowserContext
  page: Page
}

export async function launchCnmEphemeralBrowser(
  config: CnmCollectorConfig,
  deviceId: string,
): Promise<CnmEphemeralBrowser> {
  const browser = await chromium.launch({
    headless: true,
    executablePath: config.chromeExecutablePath,
  })
  const context = await browser.newContext({
    acceptDownloads: true,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    viewport: { width: 1440, height: 900 },
  })
  await context.addInitScript(
    ({ key, value }) => {
      try {
        if (window.localStorage.getItem(key) === null) {
          window.localStorage.setItem(key, value)
        }
      } catch {
        // Sem localStorage o CNM gera o próprio número; o login segue.
      }
    },
    { key: CNM_DEVICE_STORAGE_KEY, value: deviceId },
  )
  const page = await context.newPage()
  return { browser, context, page }
}

export async function loginCnm(
  page: Page,
  config: CnmCollectorConfig,
  credentials: CnmCredentials,
): Promise<void> {
  await page.goto(`${CNM_BASE_URL}#!/login`, {
    waitUntil: 'domcontentloaded',
    timeout: config.timeoutMs,
  })

  const email = page.locator(CNM_LOGIN_SELECTORS.email).first()
  const password = page.locator(CNM_LOGIN_SELECTORS.password).first()
  try {
    await email.waitFor({ state: 'visible', timeout: config.timeoutMs })
  } catch {
    throw new CnmCollectorError(
      'login_indisponivel',
      'A tela de login do CNM não abriu dentro do tempo limite.',
    )
  }

  await email.fill(credentials.user)
  await password.fill(credentials.password)

  // O Enter não dispara o login nesta tela: é preciso clicar em "Entrar".
  const loginResponse = page.waitForResponse(
    (response) => response.url().includes(CNM_LOGIN_ENDPOINT)
      && response.request().method() === 'POST',
    { timeout: config.timeoutMs },
  )
  await page.getByText('Entrar', { exact: true }).first().click()

  let responseBody: unknown = null
  try {
    responseBody = await (await loginResponse).json().catch(() => null)
  } catch {
    throw new CnmCollectorError(
      'login_recusado',
      'O CNM não respondeu ao login dentro do tempo limite.',
    )
  }
  const refused = classifyCnmLoginResponse(responseBody)
  if (refused?.kind === 'erro') {
    throw new CnmCollectorError(
      'login_recusado',
      `O CNM recusou o login: ${redactCnmSecrets(refused.message, credentials)}`,
    )
  }

  let outcome: CnmLoginOutcome
  try {
    const handle = await page.waitForFunction(
      ({ inUseText }) => {
        const loginFieldVisible = Array.from(document.querySelectorAll('#emailLogin'))
          .some((field) => (field as HTMLElement).offsetParent !== null)
        // Só aviso vermelho visível: a página guarda modelos ocultos com a classe.
        // O aviso é flutuante (position fixed), então offsetParent não serve.
        const danger = Array.from(document.querySelectorAll('.alert-danger'))
          .find((alert) => alert.getClientRects().length > 0
            && Boolean(alert.textContent?.trim()))
        const bodyText = document.body?.innerText ?? ''
        const state = {
          bodyText: bodyText.includes(inUseText) ? inUseText : '',
          loginFieldVisible,
          hash: window.location.hash,
          dangerMessage: danger?.textContent ?? null,
        }
        if (state.bodyText) return state
        if (state.dangerMessage?.trim()) return state
        if (!state.loginFieldVisible && !state.hash.includes('/login')) return state
        return false
      },
      { inUseText: CNM_SESSION_IN_USE_TEXT },
      { timeout: config.timeoutMs, polling: 500 },
    )
    const state = await handle.jsonValue()
    if (!state) throw new Error('sem estado')
    outcome = classifyCnmLoginState(state) ?? { kind: 'erro', message: 'Estado desconhecido.' }
  } catch {
    throw new CnmCollectorError(
      'login_recusado',
      'O CNM não confirmou o login dentro do tempo limite.',
    )
  }

  if (outcome.kind === 'em_uso') {
    // Nunca clicar em "Usar Aqui": isso derrubaria quem está usando o CNM.
    await page.getByRole('button', { name: 'Cancelar' }).click().catch(() => undefined)
    throw new CnmCollectorError(
      'usuario_em_uso',
      'O usuário do robô está conectado em outro aparelho. O robô não derruba a outra conexão; use um usuário exclusivo para ele.',
    )
  }
  if (outcome.kind === 'erro') {
    throw new CnmCollectorError(
      'login_recusado',
      `O CNM recusou o login: ${redactCnmSecrets(outcome.message, credentials)}`,
    )
  }
}
