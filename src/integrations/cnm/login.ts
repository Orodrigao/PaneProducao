import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright-core'
import {
  CNM_BASE_URL,
  type CnmCollectorConfig,
} from './collector'
import {
  CnmCollectorError,
  type CnmClickDiagnosis,
  type CnmLayer,
  type CnmSignal,
  type CnmStep,
} from './errors'
import { sanitizeCnmClickDiagnosis } from './screenDiagnosis'

// Login do CNM por usuário e senha, sem perfil de Chrome salvo: cada execução
// do robô abre um navegador limpo e entra de novo. Usuário e senha chegam só
// por variável de ambiente e nunca vão para log, mensagem de erro ou captura.

export const CNM_LOGIN_SELECTORS = {
  email: '#emailLogin:visible',
  password: '#senhaLogin:visible',
} as const

// O CNM identifica o "aparelho" por um número aleatório guardado no navegador.
// O robô grava um número fixo, mas a tela de login do CNM limpa o armazenamento
// do navegador quando abre e sorteia outro: na prática cada login é um aparelho
// novo, e por isso o aviso "Usuário já autenticado" aparece em todo login.
export const CNM_DEVICE_STORAGE_KEY = 'sessao_usuario_cnm'
export const CNM_DEFAULT_DEVICE_ID = '734519'

export const CNM_SESSION_IN_USE_TEXT = 'Usuário já autenticado'
export const CNM_LOGIN_ENDPOINT = 'Usuario/login'

// Caixa de aviso do CNM (SweetAlert 1, no JavaScript público da tela de login):
// "Usar Aqui" confirma, "Cancelar" desiste. Confirmar finaliza a outra conexão
// do mesmo usuário, por isso só vale com usuário exclusivo do robô.
export const CNM_USE_HERE_BUTTON = /^\s*usar aqui\s*$/i
export const CNM_IN_USE_CANCEL_SELECTOR = '.sweet-alert button.cancel'
// O SweetAlert 1 só marca a caixa com "visible" meio segundo depois de abrir.
// Clique antes disso fecha a caixa sem rodar a ação do botão: o CNM nem
// chega a pedir a verificação do "Usar Aqui". O robô clica só na caixa pronta.
export const CNM_IN_USE_READY_SELECTOR = '.sweet-alert.visible'

// Caixa que o CNM abre quando a empresa atingiu o limite de usuários
// conectados: oferece desconectar outras pessoas. O robô nunca mexe nela.
export const CNM_USER_LIMIT_SELECTOR = '#desconectarUsuariosTitle'

// Depois do "Usar Aqui" o CNM confere o usuário no servidor
// (loginService.verificaUsuarioLogado, no JavaScript público da tela); só com
// essa resposta ele entra ou abre a caixa de limite de usuários.
export const CNM_USE_HERE_CHECK_ENDPOINT = 'Usuario/verificaUsuarioLogado'

// "Sair" do menu do usuário (mactrl.logout() no cabeçalho do CNM) e o pedido
// que ele manda ao servidor.
export const CNM_LOGOUT_SELECTOR = '[data-ng-click$="logout()"]'
export const CNM_LOGOUT_ENDPOINT = 'Usuario/deslogarUsuario'

// Espera pelo botão "Usar Aqui" e pelo fim do aviso depois do clique.
export const CNM_USE_HERE_WAIT_MS = 10_000
// Um clique por execução: com usuário exclusivo, derruba no máximo uma sessão
// do próprio robô. Se o aviso voltar, o robô desiste.
export const CNM_MAX_USE_HERE_CLICKS = 1
// Teto do "Sair": melhor esforço, nunca segura a prova.
export const CNM_LOGOUT_TIMEOUT_MS = 15_000

// Marcação explícita, só no passo do robô no workflow, de que o usuário do CNM
// é exclusivo dele. Sem ela o robô não clica em "Usar Aqui": proteção para
// quem um dia apontar o robô para um login compartilhado.
export function readCnmExclusiveUser(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return environment.CNM_USUARIO_EXCLUSIVO?.trim().toLowerCase() === 'sim'
}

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
  | { kind: 'limite' }
  | { kind: 'erro'; message: string }

export interface CnmLoginScreenState {
  bodyText: string
  loginFieldVisible: boolean
  hash: string
  dangerMessage: string | null
  userLimitVisible: boolean
}

// Decide o resultado do login a partir do que a tela mostra. Separado da
// página para ser testado sem navegador. A caixa de limite de usuários vence
// tudo: é a única em que um clique errado desconectaria outras pessoas.
export function classifyCnmLoginState(state: CnmLoginScreenState): CnmLoginOutcome | null {
  if (state.userLimitVisible) return { kind: 'limite' }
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
// como senha errada: o robô trata o aviso em vez de só desistir.
const CNM_IN_USE_RESPONSE = /já autenticad|outro dispositivo|outro aparelho/i

async function cancelSessionInUse(page: Page): Promise<void> {
  // Sem a marcação de usuário exclusivo, só o "Cancelar" da caixa de aviso:
  // "Usar Aqui" derrubaria quem estiver usando o mesmo login.
  await page.locator(CNM_IN_USE_CANCEL_SELECTOR).first().click({ timeout: 5_000 })
    .catch(() => undefined)
}

function sessionInUseError(): CnmCollectorError {
  return new CnmCollectorError(
    'usuario_em_uso',
    'O CNM avisou que o usuário do robô já está conectado. Sem a marcação de usuário exclusivo (CNM_USUARIO_EXCLUSIVO=sim), o robô não clica em Usar Aqui.',
    undefined,
    'usar_aqui',
  )
}

function usarAquiError(message: string, step: CnmStep = 'usar_aqui'): CnmCollectorError {
  return new CnmCollectorError('usar_aqui_falhou', message, undefined, step)
}

function userLimitError(step: CnmStep): CnmCollectorError {
  return new CnmCollectorError(
    'limite_usuarios',
    'O CNM atingiu o limite de usuários conectados da empresa e ofereceu desconectar outras pessoas; o robô não desconecta ninguém.',
    undefined,
    step,
  )
}

function notConfirmedError(afterUseHere: boolean): CnmCollectorError {
  if (afterUseHere) {
    return usarAquiError(
      'O CNM não confirmou a entrada dentro do tempo limite depois do Usar Aqui.',
      'confirmar_entrada',
    )
  }
  return new CnmCollectorError(
    'login_recusado',
    'O CNM não confirmou o login dentro do tempo limite.',
    undefined,
    'confirmar_entrada',
  )
}

// Antes do "Usar Aqui": se a caixa de limite de usuários já estiver aberta, o
// robô não clica em nada. Sem conseguir conferir a tela, também não clica.
async function stopIfUserLimit(page: Page): Promise<void> {
  const visible = await page.evaluate(
    (selector) => Array.from(document.querySelectorAll(selector))
      .some((title) => title.getClientRects().length > 0),
    CNM_USER_LIMIT_SELECTOR,
  ).catch(() => null)
  if (visible === null) {
    throw usarAquiError('O robô não conseguiu conferir a tela antes do Usar Aqui e não clicou.')
  }
  if (visible) throw userLimitError('usar_aqui')
}

// A promessa ou o valor de reserva, o que vier primeiro; o relógio é desfeito
// no fim para não segurar o processo.
async function settleWithin<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), Math.max(0, ms))
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function clickUseHere(page: Page): Promise<void> {
  try {
    await page.locator(CNM_IN_USE_READY_SELECTOR)
      .getByRole('button', { name: CNM_USE_HERE_BUTTON }).first()
      .click({ timeout: CNM_USE_HERE_WAIT_MS })
  } catch {
    throw usarAquiError('O CNM avisou que o usuário já está conectado, mas o botão Usar Aqui não apareceu.')
  }
}

// A caixa leva um instante para sumir depois do clique; sem esta espera, a
// leitura seguinte da tela veria o mesmo aviso e o contaria duas vezes.
async function waitInUseNoticeGone(page: Page): Promise<void> {
  try {
    await page.waitForFunction(
      (inUseText) => !(document.body?.innerText ?? '').includes(inUseText),
      CNM_SESSION_IN_USE_TEXT,
      { timeout: CNM_USE_HERE_WAIT_MS, polling: 250 },
    )
  } catch {
    throw usarAquiError('O aviso de usuário já autenticado continuou na tela depois do Usar Aqui.')
  }
}

async function readLoginScreenStateOnce(page: Page, timeoutMs: number): Promise<CnmLoginScreenState> {
  const handle = await page.waitForFunction(
    ({ inUseText, userLimitSelector }) => {
      const loginFieldVisible = Array.from(document.querySelectorAll('#emailLogin'))
        .some((field) => (field as HTMLElement).offsetParent !== null)
      // Só aviso vermelho visível: a página guarda modelos ocultos com a classe.
      // O aviso é flutuante (position fixed), então offsetParent não serve.
      const danger = Array.from(document.querySelectorAll('.alert-danger'))
        .find((alert) => alert.getClientRects().length > 0
          && Boolean(alert.textContent?.trim()))
      const userLimitVisible = Array.from(document.querySelectorAll(userLimitSelector))
        .some((title) => title.getClientRects().length > 0)
      const bodyText = document.body?.innerText ?? ''
      const state = {
        bodyText: bodyText.includes(inUseText) ? inUseText : '',
        loginFieldVisible,
        hash: window.location.hash,
        dangerMessage: danger?.textContent ?? null,
        userLimitVisible,
      }
      if (state.userLimitVisible) return state
      if (state.bodyText) return state
      if (state.dangerMessage?.trim()) return state
      if (!state.loginFieldVisible && !state.hash.includes('/login')) return state
      return false
    },
    { inUseText: CNM_SESSION_IN_USE_TEXT, userLimitSelector: CNM_USER_LIMIT_SELECTOR },
    { timeout: timeoutMs, polling: 500 },
  )
  const state = await handle.jsonValue()
  if (!state) throw new Error('sem estado')
  return state
}

// Erro de leitura causado por a página ter recarregado ou trocado de endereço
// no meio da leitura (o CNM recarrega a página depois de alguns logins).
export const CNM_NAVIGATION_ERROR = /Execution context was destroyed|Cannot find context with specified id|frame was detached|because of a navigation/i

// Lê a tela até o prazo. Se a página recarregar no meio, lê de novo na página
// nova em vez de tratar a recarga como login recusado; página fechada para na
// hora.
async function readLoginScreenState(
  page: Page,
  timeoutMs: number,
  onSignal?: (signal: CnmSignal) => void,
): Promise<CnmLoginScreenState> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      return await readLoginScreenStateOnce(page, Math.max(1, deadline - Date.now()))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!CNM_NAVIGATION_ERROR.test(message)) throw error
      if (page.isClosed() || Date.now() >= deadline) throw error
      onSignal?.('login_recarregou')
      await page.waitForLoadState('domcontentloaded', {
        timeout: Math.max(1, deadline - Date.now()),
      }).catch(() => undefined)
    }
  }
}

// Pausa antes da conferência final: o aviso "Usuário já autenticado" pode
// chegar depois da troca de rota, e a caixa de limite de usuários depois da
// verificação que o CNM faz no "Usar Aqui". Sem a pausa, o robô seguiria com
// uma dessas caixas por cima.
export const CNM_LATE_IN_USE_WAIT_MS = 3_000

async function readClassifiedOutcome(
  page: Page,
  config: CnmCollectorConfig,
  afterUseHere: boolean,
  onSignal?: (signal: CnmSignal) => void,
): Promise<CnmLoginOutcome> {
  try {
    return classifyCnmLoginState(await readLoginScreenState(page, config.timeoutMs, onSignal))
      ?? { kind: 'erro', message: 'Estado desconhecido.' }
  } catch {
    throw notConfirmedError(afterUseHere)
  }
}

// Lê a tela até um desfecho. Saída da tela de login só conta como entrada se,
// depois da pausa, a tela inteira (limite, aviso, erro e login) continuar
// dizendo isso. Leitura que falha não confirma a entrada.
async function readLoginOutcome(
  page: Page,
  config: CnmCollectorConfig,
  afterUseHere: boolean,
  onSignal?: (signal: CnmSignal) => void,
): Promise<CnmLoginOutcome> {
  const first = await readClassifiedOutcome(page, config, afterUseHere, onSignal)
  if (first.kind !== 'ok') return first
  await page.waitForTimeout(CNM_LATE_IN_USE_WAIT_MS)
  return readClassifiedOutcome(page, config, afterUseHere, onSignal)
}

export interface CnmLoginOptions {
  // Marcação de usuário exclusivo do robô (readCnmExclusiveUser). Só com ela o
  // robô clica em "Usar Aqui"; sem ela cancela o aviso e para.
  exclusiveUser: boolean
  // Avisada logo depois do clique em "Usar Aqui", mesmo que o login falhe depois.
  onUseHere?: () => void
  // Avisada a cada sinal do caminho (por exemplo, recarga durante a leitura).
  onSignal?: (signal: CnmSignal) => void
}

export async function loginCnm(
  page: Page,
  config: CnmCollectorConfig,
  credentials: CnmCredentials,
  options: CnmLoginOptions = { exclusiveUser: false },
): Promise<void> {
  try {
    await page.goto(`${CNM_BASE_URL}#!/login`, {
      waitUntil: 'domcontentloaded',
      timeout: config.timeoutMs,
    })
  } catch {
    throw new CnmCollectorError(
      'login_indisponivel',
      'O robô não conseguiu abrir o site do CNM.',
      undefined,
      'abrir_login',
    )
  }

  const email = page.locator(CNM_LOGIN_SELECTORS.email).first()
  const password = page.locator(CNM_LOGIN_SELECTORS.password).first()
  try {
    await email.waitFor({ state: 'visible', timeout: config.timeoutMs })
  } catch {
    throw new CnmCollectorError(
      'login_indisponivel',
      'A tela de login do CNM não abriu dentro do tempo limite.',
      undefined,
      'abrir_login',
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
      undefined,
      'enviar_login',
    )
  }

  let useHereClicks = 0
  // O CNM mostra o aviso em todo login (ver CNM_DEVICE_STORAGE_KEY). Com
  // usuário exclusivo, "Usar Aqui" só finaliza outra sessão do próprio robô.
  const answerInUseNotice = async (): Promise<void> => {
    if (!options.exclusiveUser) {
      await cancelSessionInUse(page)
      throw sessionInUseError()
    }
    if (useHereClicks >= CNM_MAX_USE_HERE_CLICKS) {
      throw usarAquiError('O aviso de usuário já autenticado voltou depois do Usar Aqui.')
    }
    await stopIfUserLimit(page)
    // A espera pela verificação nasce antes do clique, para não perder a
    // resposta, e nunca rejeita: o resultado é só "chegou" ou "não chegou".
    // Ela cobre a espera pelo botão mais o prazo da verificação, que só
    // começa a contar no clique.
    const verification = page.waitForResponse(
      (candidate) => candidate.url().includes(CNM_USE_HERE_CHECK_ENDPOINT),
      { timeout: CNM_USE_HERE_WAIT_MS * 2 },
    ).then(() => true, () => false)
    await clickUseHere(page)
    const clickedAt = Date.now()
    useHereClicks += 1
    options.onUseHere?.()
    await waitInUseNoticeGone(page)
    // Sem a resposta, o robô não sabe se o CNM ainda vai abrir a caixa de
    // limite de usuários: para em vez de seguir.
    const answered = await settleWithin(
      verification,
      clickedAt + CNM_USE_HERE_WAIT_MS - Date.now(),
      false,
    )
    if (!answered) {
      throw usarAquiError('O CNM não respondeu à verificação do Usar Aqui dentro do tempo limite.')
    }
  }

  const refused = classifyCnmLoginResponse(responseBody)
  if (refused?.kind === 'erro') {
    if (!CNM_IN_USE_RESPONSE.test(refused.message)) {
      // Texto fixo: a resposta do servidor pode citar dados da conta, e a saída
      // da prova é pública.
      throw new CnmCollectorError(
        'login_recusado',
        'O CNM recusou o usuário ou a senha do robô.',
        undefined,
        'resposta_login',
      )
    }
    await answerInUseNotice()
  }

  for (;;) {
    const outcome = await readLoginOutcome(page, config, useHereClicks > 0, options.onSignal)
    if (outcome.kind === 'ok') return
    if (outcome.kind === 'em_uso') {
      await answerInUseNotice()
      continue
    }
    if (outcome.kind === 'limite') throw userLimitError('confirmar_entrada')
    // O texto do aviso da tela não é mostrado: pode ser qualquer coisa do
    // sistema, e a saída da prova é pública.
    if (useHereClicks > 0) {
      throw usarAquiError('O CNM mostrou um aviso de erro depois do Usar Aqui.', 'confirmar_entrada')
    }
    throw new CnmCollectorError(
      'login_recusado',
      'O CNM mostrou um aviso de erro logo depois do login.',
      undefined,
      'confirmar_entrada',
    )
  }
}

// "Sair" do menu do usuário, para o CNM encerrar a sessão do robô. Melhor
// esforço: nunca lança erro e nunca passa do prazo. Responde true quando o
// robô clicou em Sair e o CNM mandou o pedido de saída ao servidor.
export async function logoutCnm(
  page: Page,
  timeoutMs: number = CNM_LOGOUT_TIMEOUT_MS,
): Promise<boolean> {
  if (timeoutMs <= 0) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })
  const attempt = (async () => {
    const requestSent = page.waitForRequest(
      (request) => request.url().includes(CNM_LOGOUT_ENDPOINT),
      { timeout: timeoutMs },
    ).then(() => true, () => false)
    // O link fica num menu fechado; o clique pelo próprio elemento dispara o
    // "Sair" do CNM mesmo assim. Ele recarrega a página, então o clique sai
    // depois que esta função volta, para a recarga não a interromper.
    const found = await page.evaluate((selector) => {
      const link = document.querySelector<HTMLElement>(selector)
      if (!link) return false
      setTimeout(() => link.click(), 0)
      return true
    }, CNM_LOGOUT_SELECTOR).catch(() => false)
    return found ? requestSent : false
  })().catch(() => false)
  try {
    return await Promise.race([attempt, deadline])
  } finally {
    clearTimeout(timer)
  }
}

// Códigos cuja mensagem foi escrita por nós e não carrega dado de venda.
const CNM_SAFE_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'argumento_invalido',
  'credenciais_ausentes',
  'login_indisponivel',
  'login_recusado',
  'usuario_em_uso',
  'usar_aqui_falhou',
  'limite_usuarios',
  'sessao_expirada',
  'relatorio_indisponivel',
  'filtro_divergente',
  'clique_recusado',
])

// Mensagem que pode ir para a saída pública da prova. Erro do leitor de
// planilha cita produto e o faturamento do dia; erro do navegador pode citar
// o valor digitado. Esses só mostram o código.
export interface CnmPublicFailure {
  codigo: string
  mensagem: string
  // Subpasso exato em que o robô parou, quando ele sabe.
  passo?: CnmStep
  // Retrato da tela quando a parada foi num clique do relatório.
  clique?: CnmClickDiagnosis
}

export function publicCnmFailure(
  error: unknown,
  credentials: CnmCredentials | null,
): CnmPublicFailure {
  const code = typeof (error as { code?: unknown })?.code === 'string'
    ? (error as { code: string }).code
    : 'erro_desconhecido'
  const step = error instanceof CnmCollectorError && error.step ? { passo: error.step } : {}
  // O retrato passa de novo pelo vocabulário antes de ir para a saída.
  const screen = error instanceof CnmCollectorError ? sanitizeCnmClickDiagnosis(error.clique) : undefined
  const click = screen ? { clique: screen } : {}

  if (error instanceof CnmCollectorError && CNM_SAFE_MESSAGE_CODES.has(code)) {
    const firstLine = redactCnmSecrets(error.message, credentials).split('\n')[0] ?? ''
    return { codigo: code, mensagem: firstLine.slice(0, 300), ...step, ...click }
  }
  if (error instanceof CnmCollectorError) {
    return { codigo: code, mensagem: 'Falha do robô; detalhes omitidos porque a saída é pública.', ...step, ...click }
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
  // Subpasso exato da parada, de vocabulário fixo (CnmStep).
  passo?: CnmStep
  // Caminhos que o robô tomou sem falhar, de vocabulário fixo (CnmSignal).
  sinais?: CnmSignal[]
  // Camadas abertas por cima do relatório ao chegar nele e depois da recarga.
  camadas?: { chegada?: CnmLayer[], recarga?: CnmLayer[] }
  // Retrato da tela quando a parada foi num clique do relatório.
  clique?: CnmClickDiagnosis
  // Se o robô clicou em "Usar Aqui" no aviso de usuário já autenticado.
  usarAquiClicado: boolean
  // Se o robô clicou em "Sair" e o CNM mandou o pedido de saída.
  sairClicado: boolean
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
