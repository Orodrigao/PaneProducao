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
  try {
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
  } catch (error) {
    // Sem isso o Chrome aberto segura o processo até o tempo do job esgotar.
    await browser.close().catch(() => undefined)
    throw error
  }
}

// A resposta do login que fala de outro aparelho conta como "em uso", nunca
// como senha errada: assim o robô cancela o aviso em vez de só desistir.
const CNM_IN_USE_RESPONSE = /já autenticad|outro dispositivo|outro aparelho/i

async function cancelSessionInUse(page: Page): Promise<void> {
  // Só o botão "Cancelar" da caixa de aviso do CNM; "Usar Aqui" derrubaria
  // quem está usando o sistema e nunca é clicado.
  await page.locator('.sweet-alert button.cancel').first().click({ timeout: 5_000 })
    .catch(() => undefined)
}

function sessionInUseError(): CnmCollectorError {
  return new CnmCollectorError(
    'usuario_em_uso',
    'O usuário do robô está conectado em outro aparelho. O robô não derruba a outra conexão; use um usuário exclusivo para ele.',
  )
}

async function readLoginScreenState(page: Page, timeoutMs: number) {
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
    { timeout: timeoutMs, polling: 500 },
  )
  const state = await handle.jsonValue()
  if (!state) throw new Error('sem estado')
  return state
}

// Tempo para o aviso "Usuário já autenticado" aparecer depois da troca de
// rota: sem essa espera, o robô seguiria com a caixa de aviso por cima.
export const CNM_LATE_IN_USE_WAIT_MS = 3_000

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
  // A espera pela resposta nasce antes do clique e as duas correm juntas, para
  // nenhuma promessa ficar solta se o clique falhar.
  let responseBody: unknown = null
  try {
    const [response] = await Promise.all([
      page.waitForResponse(
        (candidate) => candidate.url().includes(CNM_LOGIN_ENDPOINT)
          && candidate.request().method() === 'POST',
        { timeout: config.timeoutMs },
      ),
      page.getByText('Entrar', { exact: true }).first().click({ timeout: config.timeoutMs }),
    ])
    responseBody = await response.json().catch(() => null)
  } catch {
    throw new CnmCollectorError(
      'login_indisponivel',
      'O CNM não respondeu ao login dentro do tempo limite.',
    )
  }

  const refused = classifyCnmLoginResponse(responseBody)
  if (refused?.kind === 'erro') {
    if (CNM_IN_USE_RESPONSE.test(refused.message)) {
      await cancelSessionInUse(page)
      throw sessionInUseError()
    }
    // Texto fixo: a resposta do servidor pode citar dados da conta, e a saída
    // da prova é pública.
    throw new CnmCollectorError(
      'login_recusado',
      'O CNM recusou o usuário ou a senha do robô.',
    )
  }

  let outcome: CnmLoginOutcome
  try {
    outcome = classifyCnmLoginState(await readLoginScreenState(page, config.timeoutMs))
      ?? { kind: 'erro', message: 'Estado desconhecido.' }
  } catch {
    throw new CnmCollectorError(
      'login_recusado',
      'O CNM não confirmou o login dentro do tempo limite.',
    )
  }

  if (outcome.kind === 'ok') {
    await page.waitForTimeout(CNM_LATE_IN_USE_WAIT_MS)
    const lateInUse = await page.evaluate(
      (inUseText) => (document.body?.innerText ?? '').includes(inUseText),
      CNM_SESSION_IN_USE_TEXT,
    ).catch(() => false)
    if (lateInUse) outcome = { kind: 'em_uso' }
  }

  if (outcome.kind === 'em_uso') {
    await cancelSessionInUse(page)
    throw sessionInUseError()
  }
  if (outcome.kind === 'erro') {
    // O texto do aviso da tela não é mostrado: pode ser qualquer coisa do
    // sistema, e a saída da prova é pública.
    throw new CnmCollectorError(
      'login_recusado',
      'O CNM mostrou um aviso de erro logo depois do login.',
    )
  }
}

// Códigos cuja mensagem foi escrita por nós e não carrega dado de venda.
const CNM_SAFE_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'argumento_invalido',
  'credenciais_ausentes',
  'login_indisponivel',
  'login_recusado',
  'usuario_em_uso',
  'sessao_expirada',
  'relatorio_indisponivel',
])

// Mensagem que pode ir para a saída pública da prova. Erro do leitor de
// planilha cita produto e o faturamento do dia; erro do navegador pode citar
// o valor digitado. Esses só mostram o código.
export function publicCnmFailure(
  error: unknown,
  credentials: CnmCredentials | null,
): { codigo: string; mensagem: string } {
  const code = typeof (error as { code?: unknown })?.code === 'string'
    ? (error as { code: string }).code
    : 'erro_desconhecido'

  if (error instanceof CnmCollectorError && CNM_SAFE_MESSAGE_CODES.has(code)) {
    const firstLine = redactCnmSecrets(error.message, credentials).split('\n')[0] ?? ''
    return { codigo: code, mensagem: firstLine.slice(0, 300) }
  }
  if (error instanceof CnmCollectorError) {
    return { codigo: code, mensagem: 'Falha do robô; detalhes omitidos porque a saída é pública.' }
  }
  if (code !== 'erro_desconhecido') {
    return { codigo: code, mensagem: 'O leitor do ERP recusou o arquivo; detalhes omitidos porque a saída é pública.' }
  }
  return { codigo: code, mensagem: 'Erro do navegador ou do sistema; detalhes omitidos porque a saída é pública.' }
}

// O log do job também é público, e bibliotecas escrevem no console por conta
// própria: diante de um arquivo inesperado, o leitor de planilha repete trechos
// dele ("ODS number format may be incorrect: <texto do arquivo>"). Durante a
// prova só passa o que o robô publica; o resto é contado e descartado.
const CNM_CONSOLE_METHODS = [
  'log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table',
] as const
type CnmConsoleMethod = typeof CNM_CONSOLE_METHODS[number]
type CnmConsoleFunction = (...data: unknown[]) => void

interface CnmOutputStream {
  write: NodeJS.WritableStream['write']
}

export interface CnmOutputTarget {
  console: Pick<Console, CnmConsoleMethod>
  stdout: CnmOutputStream
  stderr: CnmOutputStream
}

export interface CnmPublicOutput {
  // Resolve quando o log confirmou a escrita, ou depois de uma espera curta.
  publish: (text: string) => Promise<void>
  hiddenWrites: () => number
  restore: () => void
}

// Espera máxima pela confirmação do log: sair antes pode cortar o resumo num
// pipe; esperar para sempre impediria o encerramento.
export const CNM_PUBLISH_FLUSH_MS = 2_000

export function guardCnmPublicOutput(
  target: CnmOutputTarget = { console, stdout: process.stdout, stderr: process.stderr },
): CnmPublicOutput {
  let hidden = 0
  const consoleTarget = target.console as unknown as Record<CnmConsoleMethod, CnmConsoleFunction>
  const originalConsole = CNM_CONSOLE_METHODS.map(
    (method) => [method, consoleTarget[method]] as const,
  )
  const originalStdoutWrite = target.stdout.write
  const originalStderrWrite = target.stderr.write

  for (const method of CNM_CONSOLE_METHODS) {
    consoleTarget[method] = () => {
      hidden += 1
    }
  }
  const swallow = ((...args: unknown[]) => {
    hidden += 1
    // Quem passou callback espera a confirmação da escrita; sem ela, trava.
    const callback = args.find((arg) => typeof arg === 'function')
    if (callback) queueMicrotask(() => (callback as () => void)())
    return true
  }) as CnmOutputStream['write']
  target.stdout.write = swallow
  target.stderr.write = swallow

  return {
    publish: (text) => new Promise<void>((resolve) => {
      const fallback = setTimeout(resolve, CNM_PUBLISH_FLUSH_MS)
      originalStdoutWrite.call(
        target.stdout,
        text.endsWith('\n') ? text : `${text}\n`,
        'utf8',
        () => {
          clearTimeout(fallback)
          resolve()
        },
      )
    }),
    hiddenWrites: () => hidden,
    restore: () => {
      for (const [method, original] of originalConsole) consoleTarget[method] = original
      target.stdout.write = originalStdoutWrite
      target.stderr.write = originalStderrWrite
    },
  }
}

// Resumo da prova: o que vai para o log e para o resumo do job.
export interface CnmProofSummary {
  dia: string
  etapa: string
  ok: boolean
  itens?: number
  totalConfere?: boolean
  avisos?: number
  codigo?: string
  mensagem?: string
}

export interface CnmProofReporterDeps {
  output: Pick<CnmPublicOutput, 'publish' | 'hiddenWrites'>
  appendSummary: (markdown: string) => Promise<void>
  exit: (code: number) => void
  setExitCode: (code: number) => void
  graceMs?: number
}

export interface CnmProofReporter {
  publish: (summary: CnmProofSummary) => Promise<void>
  failAndExit: (summary: CnmProofSummary) => void
  unexpected: (summary: CnmProofSummary) => void
}

// Tempo para o resumo sair antes do encerramento forçado.
export const CNM_EXIT_GRACE_MS = 10_000

// Um resumo por execução: quem chega primeiro (sucesso, falha, erro solto ou
// prazo geral) publica; os outros ficam calados. Erro solto nunca termina com
// código 0, mesmo depois do resumo de sucesso, e o encerramento forçado não
// depende de a gravação do resumo terminar. Quem chega depois espera a
// publicação em andamento, para o encerramento não cortar o resumo no meio.
export function createCnmProofReporter(deps: CnmProofReporterDeps): CnmProofReporter {
  let firstPublication: Promise<void> | null = null

  function publish(summary: CnmProofSummary): Promise<void> {
    if (firstPublication) return firstPublication
    const text = JSON.stringify(
      { ...summary, escritasOcultas: deps.output.hiddenWrites() },
      null,
      2,
    )
    firstPublication = (async () => {
      await deps.output.publish(text)
      await deps.appendSummary(`## Prova CNM, fase 0\n\n\`\`\`json\n${text}\n\`\`\`\n`)
    })()
    return firstPublication
  }

  function failAndExit(summary: CnmProofSummary): void {
    deps.setExitCode(1)
    const forced = setTimeout(() => deps.exit(1), deps.graceMs ?? CNM_EXIT_GRACE_MS)
    forced.unref?.()
    void publish(summary)
      .catch(() => undefined)
      .finally(() => deps.exit(1))
  }

  function unexpected(summary: CnmProofSummary): void {
    if (firstPublication) {
      deps.setExitCode(1)
      return
    }
    failAndExit(summary)
  }

  return { publish, failAndExit, unexpected }
}
