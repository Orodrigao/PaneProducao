import type { Page } from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
import { CnmSalesParseError, parseCnmSalesWorkbook } from '../../lib/cnmSalesImport'
import { CnmCollectorError } from './collector'
import {
  CNM_DEFAULT_DEVICE_ID,
  CNM_IN_USE_CANCEL_SELECTOR,
  CNM_IN_USE_READY_SELECTOR,
  CNM_LATE_IN_USE_WAIT_MS,
  CNM_LOGIN_ENDPOINT,
  CNM_LOGOUT_ENDPOINT,
  CNM_LOGOUT_SELECTOR,
  CNM_SESSION_IN_USE_TEXT,
  CNM_USE_HERE_CHECK_ENDPOINT,
  CNM_USER_LIMIT_SELECTOR,
  classifyCnmLoginResponse,
  classifyCnmLoginState,
  CNM_PUBLISH_FLUSH_MS,
  createCnmProofReporter,
  guardCnmPublicOutput,
  loginCnm,
  logoutCnm,
  publicCnmFailure,
  readCnmCredentials,
  readCnmDeviceId,
  readCnmExclusiveUser,
  redactCnmSecrets,
  yesterdayInSaoPaulo,
} from './login'

describe('login do CNM por usuário e senha', () => {
  it('lê usuário e senha só do ambiente e recusa quando falta um deles', () => {
    expect(readCnmCredentials({ CNM_USER: ' robo@pane ', CNM_PASS: 's3nh@' }))
      .toEqual({ user: 'robo@pane', password: 's3nh@' })

    for (const environment of [
      {},
      { CNM_USER: 'robo@pane' },
      { CNM_PASS: 's3nh@' },
      { CNM_USER: '   ', CNM_PASS: 's3nh@' },
    ]) {
      try {
        readCnmCredentials(environment)
        expect.unreachable('deveria recusar credencial incompleta')
      } catch (error) {
        expect(error).toBeInstanceOf(CnmCollectorError)
        expect((error as CnmCollectorError).code).toBe('credenciais_ausentes')
      }
    }
  })

  it('nunca deixa usuário ou senha numa mensagem mostrada', () => {
    const credentials = { user: 'robo@pane.com', password: 'Segredo#42' }
    const message = 'Falha ao preencher Segredo#42 para robo@pane.com; Segredo#42'
    const redacted = redactCnmSecrets(message, credentials)
    expect(redacted).not.toContain('Segredo#42')
    expect(redacted).not.toContain('robo@pane.com')
    expect(redacted).toBe('Falha ao preencher *** para ***; ***')
    expect(redactCnmSecrets('sem segredo', null)).toBe('sem segredo')
  })

  it('usa aparelho fixo e só aceita número como identificador', () => {
    expect(readCnmDeviceId({})).toBe(CNM_DEFAULT_DEVICE_ID)
    expect(readCnmDeviceId({ CNM_DISPOSITIVO: '123456' })).toBe('123456')
    expect(readCnmDeviceId({ CNM_DISPOSITIVO: 'abc' })).toBe(CNM_DEFAULT_DEVICE_ID)
  })

  it('calcula ontem no relógio de Brasília, inclusive na virada do dia em UTC', () => {
    // 02:30 UTC de 02/12 ainda é 23:30 de 01/12 em Brasília.
    expect(yesterdayInSaoPaulo(new Date('2026-12-02T02:30:00Z'))).toBe('2026-11-30')
    // 09:00 UTC (6h em Brasília), horário do agendamento.
    expect(yesterdayInSaoPaulo(new Date('2026-12-02T09:00:00Z'))).toBe('2026-12-01')
    expect(yesterdayInSaoPaulo(new Date('2026-03-01T12:00:00Z'))).toBe('2026-02-28')
  })

  it('classifica o resultado do login pelo que a tela mostra', () => {
    const base = { bodyText: '', loginFieldVisible: true, hash: '#!/login', dangerMessage: null, userLimitVisible: false }
    expect(classifyCnmLoginState(base)).toBeNull()
    expect(classifyCnmLoginState({ ...base, loginFieldVisible: false, hash: '#!/lista' }))
      .toEqual({ kind: 'ok' })
    expect(classifyCnmLoginState({ ...base, bodyText: CNM_SESSION_IN_USE_TEXT }))
      .toEqual({ kind: 'em_uso' })
    expect(classifyCnmLoginState({ ...base, dangerMessage: ' Usuário ou senha inválidos ' }))
      .toEqual({ kind: 'erro', message: 'Usuário ou senha inválidos' })
    // Ainda na rota de login sem campo visível: continua esperando.
    expect(classifyCnmLoginState({ ...base, loginFieldVisible: false })).toBeNull()
  })

  it('reconhece a recusa pela resposta do servidor do CNM', () => {
    expect(classifyCnmLoginResponse({
      mensagem: 'Nome do usuário ou senha incorreto',
      erro: 'Nome do usuário ou senha incorreto',
      tipo: 'danger',
    })).toEqual({ kind: 'erro', message: 'Nome do usuário ou senha incorreto' })
    expect(classifyCnmLoginResponse({ tipo: 'danger' }))
      .toEqual({ kind: 'erro', message: 'Recusa sem mensagem.' })
    for (const body of [null, 'texto', { tipo: 'success' }, {}]) {
      expect(classifyCnmLoginResponse(body)).toBeNull()
    }
  })

  it('aparelho em uso vence aviso vermelho: o aviso é tratado antes do erro', () => {
    expect(classifyCnmLoginState({
      bodyText: CNM_SESSION_IN_USE_TEXT,
      loginFieldVisible: false,
      hash: '#!/lista',
      dangerMessage: 'qualquer aviso',
      userLimitVisible: false,
    })).toEqual({ kind: 'em_uso' })
  })

  it('caixa de limite de usuários vence tudo: o robô nunca desconecta outras pessoas', () => {
    expect(classifyCnmLoginState({
      bodyText: CNM_SESSION_IN_USE_TEXT,
      loginFieldVisible: true,
      hash: '#!/login',
      dangerMessage: 'qualquer aviso',
      userLimitVisible: true,
    })).toEqual({ kind: 'limite' })
  })

  it('só a marcação "sim" declara o usuário exclusivo do robô', () => {
    for (const value of ['sim', 'SIM', ' Sim ']) {
      expect(readCnmExclusiveUser({ CNM_USUARIO_EXCLUSIVO: value })).toBe(true)
    }
    for (const value of [undefined, '', 'nao', 'não', 'true', '1', 'simm']) {
      expect(readCnmExclusiveUser({ CNM_USUARIO_EXCLUSIVO: value })).toBe(false)
    }
    expect(readCnmExclusiveUser({})).toBe(false)
  })
})

describe('saída pública da prova', () => {
  const credentials = { user: 'robo@pane.com', password: 'Segredo#42' }

  it('mostra a mensagem só quando ela foi escrita pelo robô', () => {
    expect(publicCnmFailure(
      new CnmCollectorError('login_recusado', 'O CNM recusou o login: Nome do usuário ou senha incorreto'),
      credentials,
    )).toEqual({
      codigo: 'login_recusado',
      mensagem: 'O CNM recusou o login: Nome do usuário ou senha incorreto',
    })
  })

  it('erro do leitor de planilha nunca expõe produto nem faturamento', () => {
    const parseError = new CnmSalesParseError(
      'total_divergente',
      'A soma dos produtos (R$ 4.321,00) difere do total informado no arquivo (R$ 4.300,00).',
    )
    const productError = new CnmSalesParseError(
      'linha_invalida',
      'Quantidade inválida para o produto "Pão de Fermentação Natural".',
    )
    for (const error of [parseError, productError]) {
      const failure = publicCnmFailure(error, credentials)
      expect(failure.codigo).toBe(error.code)
      expect(failure.mensagem).not.toMatch(/R\$|4\.321|Fermentação/)
    }
  })

  it('a saída mostra o subpasso da parada e o aviso de filtro divergente', () => {
    const filterError = new CnmCollectorError(
      'filtro_divergente',
      'O robô parou antes de usar o relatório: o local não era só Pane Salute.',
      undefined,
      'gerar_xls',
    )
    expect(publicCnmFailure(filterError, credentials)).toEqual({
      codigo: 'filtro_divergente',
      mensagem: 'O robô parou antes de usar o relatório: o local não era só Pane Salute.',
      passo: 'gerar_xls',
    })
    const hidden = new CnmCollectorError('download_falhou', 'net::ERR_X', undefined, 'gerar_xls')
    expect(publicCnmFailure(hidden, credentials)).toMatchObject({ codigo: 'download_falhou', passo: 'gerar_xls' })
    expect(publicCnmFailure(new Error('x'), credentials)).not.toHaveProperty('passo')
  })

  it('o clique recusado no relatório vai com o passo e o retrato da tela, conferido de novo', () => {
    const clique = {
      telaRelatorio: true,
      botao: 'visivel' as const,
      noCentro: 'janela_dados_contato' as const,
      camadas: ['janela_dados_contato' as const, 'fundo_modal' as const],
      painelLargura: 0,
    }
    const refused = new CnmCollectorError(
      'clique_recusado',
      'O CNM não deixou o robô clicar no botão Filtros.',
      undefined,
      'abrir_filtros',
      clique,
    )
    expect(publicCnmFailure(refused, credentials)).toEqual({
      codigo: 'clique_recusado',
      mensagem: 'O CNM não deixou o robô clicar no botão Filtros.',
      passo: 'abrir_filtros',
      clique,
    })
    // Retrato adulterado: só o vocabulário passa.
    const tampered = new CnmCollectorError(
      'relatorio_indisponivel',
      'O robô clicou em Filtros, mas o painel do CNM não abriu.',
      undefined,
      'abrir_filtros',
      { ...clique, noCentro: 'robo@pane.com', camadas: ['Segredo#42', 'fundo_modal'], extra: 'R$ 10' } as never,
    )
    const failure = publicCnmFailure(tampered, credentials)
    expect(failure.clique).toEqual({ ...clique, noCentro: 'outro', camadas: ['fundo_modal'] })
    expect(JSON.stringify(failure)).not.toMatch(/robo@|Segredo|R\$/)
    expect(publicCnmFailure(new Error('x'), credentials)).not.toHaveProperty('clique')
  })

  it('os avisos novos do login são escritos pelo robô e aparecem na saída', () => {
    for (const code of ['usar_aqui_falhou', 'limite_usuarios'] as const) {
      const failure = publicCnmFailure(new CnmCollectorError(code, 'Texto fixo do robô.'), credentials)
      expect(failure).toEqual({ codigo: code, mensagem: 'Texto fixo do robô.' })
    }
  })

  it('erro do navegador e erro do robô sem mensagem segura não mostram texto', () => {
    const browserError = new Error('locator.fill("Segredo#42") falhou em robo@pane.com')
    expect(publicCnmFailure(browserError, credentials).mensagem).not.toMatch(/Segredo|robo@/)
    expect(publicCnmFailure(browserError, credentials).codigo).toBe('erro_desconhecido')
    const downloadError = new CnmCollectorError('download_falhou', 'O CNM não concluiu o download: net::ERR_X R$ 10')
    expect(publicCnmFailure(downloadError, credentials).mensagem).not.toMatch(/R\$|ERR_X/)
    const loginError = new CnmCollectorError('login_recusado', 'Recusado para robo@pane.com com Segredo#42')
    expect(publicCnmFailure(loginError, credentials).mensagem).toBe('Recusado para *** com ***')
  })
})

type FakeScreen = {
  bodyText: string
  loginFieldVisible: boolean
  hash: string
  dangerMessage: string | null
  userLimitVisible: boolean
}

interface FakeLoginOptions {
  responseBody: unknown
  // Telas lidas em sequência pelo login; a última se repete.
  screens?: FakeScreen[]
  // Caixa de limite de usuários já aberta quando o robô vai clicar em "Usar Aqui".
  limitBeforeClick?: boolean
  // A conferência da tela antes do "Usar Aqui" falha.
  limitCheckFails?: boolean
  // A verificação do "Usar Aqui" não responde no prazo.
  verificationMissing?: boolean
  // Quanto o botão "Usar Aqui" demora para aparecer e ser clicado.
  useHereDelayMs?: number
  // Quando a verificação responde, contado do clique em "Usar Aqui".
  verificationAfterClickMs?: number
  // O botão "Usar Aqui" não aparece.
  useHereMissing?: boolean
  // O aviso continua na tela depois do clique.
  noticeSticks?: boolean
}

// Página falsa: registra a ordem das chamadas que o login faz no navegador.
function fakeLoginPage(options: FakeLoginOptions) {
  const calls: string[] = []
  const screens = [...(options.screens ?? [])]
  const next = <T>(list: T[], fallback: T): T => (list.length > 1 ? list.shift() : list[0]) ?? fallback
  let clickedUseHereAt: number | null = null
  const locator = (selector: string) => {
    const handle = {
      first: () => handle,
      getByRole: (role: string, { name }: { name: string | RegExp }) =>
        locator(`${selector} >> papel:${role}:${String(name)}`),
      waitFor: async () => { calls.push(`aguardar ${selector}`) },
      fill: async (value: string) => { calls.push(`preencher ${selector} ${value === 'Segredo#42' ? '<senha>' : value}`) },
      click: async () => {
        if (options.useHereMissing && /usar aqui/i.test(selector)) throw new Error('sem botão')
        if (/usar aqui/i.test(selector)) {
          await new Promise((resolve) => setTimeout(resolve, options.useHereDelayMs ?? 0))
          // Como o SweetAlert 1: só o clique na caixa já marcada como pronta
          // roda a ação do botão; antes disso a caixa fecha e o CNM nem pede a
          // verificação.
          if (selector.startsWith(`${CNM_IN_USE_READY_SELECTOR} >> `)) {
            clickedUseHereAt = Date.now()
          } else {
            calls.push('caixa ainda abrindo: clique ignorado')
          }
        }
        calls.push(`clicar ${selector}`)
      },
    }
    return handle
  }
  const page = {
    goto: async (url: string) => { calls.push(`abrir ${url}`) },
    locator,
    getByText: (text: string) => locator(`texto:${text}`),
    getByRole: (role: string, { name }: { name: string | RegExp }) => locator(`papel:${role}:${String(name)}`),
    waitForResponse: async (predicate: (candidate: unknown) => boolean, waitOptions?: { timeout?: number }) => {
      const fakeResponse = (endpoint: string) => ({
        url: () => `https://cnm.invalid/controleNaMaoService/${endpoint}`,
        request: () => ({ method: () => 'POST' }),
      })
      if (predicate(fakeResponse(CNM_LOGIN_ENDPOINT))) {
        calls.push('esperar resposta do login')
        await Promise.resolve()
        return { json: async () => options.responseBody }
      }
      // A outra espera do login é a da verificação do "Usar Aqui".
      expect(predicate(fakeResponse(CNM_USE_HERE_CHECK_ENDPOINT))).toBe(true)
      calls.push('esperar verificação do Usar Aqui')
      // Como o Playwright: a espera vence no prazo dela, contado de quando foi
      // armada; a resposta chega um tempo depois do clique, nunca na hora.
      const armedAt = Date.now()
      const deadline = armedAt + (waitOptions?.timeout ?? Number.POSITIVE_INFINITY)
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        // Espera que falha de vez (página fechada, por exemplo).
        if (options.verificationMissing) throw new Error('tempo esgotado')
        const answersAt = clickedUseHereAt === null
          ? Number.POSITIVE_INFINITY
          : clickedUseHereAt + (options.verificationAfterClickMs ?? 0)
        if (Date.now() >= answersAt && answersAt <= deadline) break
        if (Date.now() >= deadline) throw new Error('tempo esgotado')
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      calls.push('verificação respondida')
      return {}
    },
    waitForFunction: async (_fn: unknown, arg: unknown) => {
      if (typeof arg === 'string') {
        calls.push('aguardar aviso sumir')
        if (options.noticeSticks) throw new Error('tempo esgotado')
        return { jsonValue: async () => true }
      }
      expect(arg).toMatchObject({ userLimitSelector: CNM_USER_LIMIT_SELECTOR })
      const screen = next(screens, null)
      calls.push(`ler tela ${screen ? JSON.stringify(screen) : 'sem estado'}`)
      return { jsonValue: async () => screen ?? false }
    },
    waitForTimeout: async (ms: number) => { calls.push(`pausa ${ms}`) },
    evaluate: async (_fn: unknown, arg: unknown) => {
      expect(arg).toBe(CNM_USER_LIMIT_SELECTOR)
      calls.push('conferir caixa de limite')
      if (options.limitCheckFails) throw new Error('Execution context was destroyed')
      return Boolean(options.limitBeforeClick)
    },
    __calls: calls,
  }
  return { page: page as unknown as Page, calls }
}

const config = { profileDir: '', downloadDir: '', timeoutMs: 5_000 }
const okScreen: FakeScreen = { bodyText: '', loginFieldVisible: false, hash: '#!/lista', dangerMessage: null, userLimitVisible: false }
const inUseScreen: FakeScreen = { bodyText: CNM_SESSION_IN_USE_TEXT, loginFieldVisible: true, hash: '#!/login', dangerMessage: null, userLimitVisible: false }
const limitScreen: FakeScreen = { bodyText: '', loginFieldVisible: true, hash: '#!/login', dangerMessage: null, userLimitVisible: true }
const credentialsForPage = { user: 'robo@pane.com', password: 'Segredo#42' }
const exclusive = { exclusiveUser: true }

const clickedUseHere = (calls: string[]) => calls.filter((call) => /^clicar .*usar aqui/i.test(call)).length
const clickedCancel = (calls: string[]) => calls.includes(`clicar ${CNM_IN_USE_CANCEL_SELECTOR}`)

// Os três jeitos de o aviso "Usuário já autenticado" chegar: na tela logo
// depois do login, atrasado depois da troca de rota e na resposta do servidor.
const inUseScenarios: Array<{ nome: string } & FakeLoginOptions> = [
  { nome: 'pela tela', responseBody: { tipo: 'success' }, screens: [inUseScreen, okScreen] },
  { nome: 'atrasado', responseBody: { tipo: 'success' }, screens: [okScreen, inUseScreen, okScreen] },
  { nome: 'pela resposta', responseBody: { tipo: 'danger', mensagem: 'Usuário já autenticado em outro dispositivo' }, screens: [okScreen] },
]

describe('loginCnm na página', () => {
  it('espera a resposta antes de clicar em Entrar e conclui quando a tela sai do login', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [okScreen] })
    await loginCnm(page, config, credentialsForPage)
    const responseIndex = calls.indexOf('esperar resposta do login')
    const clickIndex = calls.indexOf('clicar texto:Entrar')
    expect(responseIndex).toBeGreaterThanOrEqual(0)
    expect(clickIndex).toBeGreaterThan(responseIndex)
    expect(calls).toContain('preencher #senhaLogin:visible <senha>')
    expect(clickedUseHere(calls)).toBe(0)
  })

  it('senha errada vira login_recusado com texto fixo, sem repetir o servidor', async () => {
    for (const options of [{ exclusiveUser: false }, exclusive]) {
      const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'danger', mensagem: 'Conta Pane Salute CNPJ 00.000.000/0001-00 bloqueada' } })
      await expect(loginCnm(page, config, credentialsForPage, options)).rejects.toMatchObject({
        code: 'login_recusado',
        message: 'O CNM recusou o usuário ou a senha do robô.',
      })
      expect(clickedUseHere(calls)).toBe(0)
    }
  })

  it('sem a marcação de usuário exclusivo: cancela o aviso e nunca clica em Usar Aqui', async () => {
    for (const scenario of inUseScenarios) {
      const onUseHere = vi.fn()
      const { page, calls } = fakeLoginPage(scenario)
      await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: false, onUseHere }), scenario.nome)
        .rejects.toMatchObject({ code: 'usuario_em_uso' })
      expect(clickedCancel(calls), scenario.nome).toBe(true)
      expect(clickedUseHere(calls), scenario.nome).toBe(0)
      expect(onUseHere).not.toHaveBeenCalled()
    }
  })

  it('o padrão, sem opções, é o comportamento protegido', async () => {
    const { page, calls } = fakeLoginPage(inUseScenarios[0])
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({ code: 'usuario_em_uso' })
    expect(clickedUseHere(calls)).toBe(0)
  })

  it('com a marcação: clica uma vez em Usar Aqui, espera o aviso sumir e segue o login', async () => {
    for (const scenario of inUseScenarios) {
      const onUseHere = vi.fn()
      const { page, calls } = fakeLoginPage(scenario)
      await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere }), scenario.nome)
        .resolves.toBeUndefined()
      expect(clickedUseHere(calls), scenario.nome).toBe(1)
      expect(clickedCancel(calls), scenario.nome).toBe(false)
      expect(onUseHere, scenario.nome).toHaveBeenCalledTimes(1)
      const useHereIndex = calls.findIndex((call) => /^clicar .*usar aqui/i.test(call))
      expect(calls.indexOf('aguardar aviso sumir'), scenario.nome).toBeGreaterThan(useHereIndex)
      // Antes do clique: confere a caixa de limite e arma a espera pela
      // verificação do CNM, que nasce antes do clique para não perder a resposta.
      expect(calls.indexOf('conferir caixa de limite'), scenario.nome).toBeLessThan(useHereIndex)
      expect(calls.indexOf('conferir caixa de limite'), scenario.nome).toBeGreaterThanOrEqual(0)
      expect(calls.indexOf('esperar verificação do Usar Aqui'), scenario.nome).toBeLessThan(useHereIndex)
      expect(calls.indexOf('esperar verificação do Usar Aqui'), scenario.nome).toBeGreaterThanOrEqual(0)
      // A tela só é lida depois da resposta da verificação do CNM.
      const answeredIndex = calls.indexOf('verificação respondida')
      const firstReadAfterClick = calls.findIndex((call, index) => index > useHereIndex && call.startsWith('ler tela'))
      expect(answeredIndex, scenario.nome).toBeGreaterThan(useHereIndex)
      expect(firstReadAfterClick, scenario.nome).toBeGreaterThan(answeredIndex)
      // Depois do clique, o login só termina com duas leituras da tela inteira,
      // separadas pela pausa.
      const afterClick = calls.slice(useHereIndex)
      const reads = afterClick.flatMap((call, index) => (call.startsWith('ler tela') ? [index] : []))
      expect(reads.length, scenario.nome).toBeGreaterThanOrEqual(2)
      const pause = afterClick.lastIndexOf(`pausa ${CNM_LATE_IN_USE_WAIT_MS}`)
      expect(pause, scenario.nome).toBeGreaterThan(reads[reads.length - 2] ?? Infinity)
      expect(pause, scenario.nome).toBeLessThan(reads[reads.length - 1] ?? -1)
    }
  })

  it('o clique em Usar Aqui espera a caixa ficar pronta: clique cedo é ignorado pelo SweetAlert', async () => {
    // Prova de 09/12 na main: o robô clicou antes de a caixa ficar pronta, a
    // caixa fechou sem rodar a ação e o CNM nem pediu a verificação.
    for (const scenario of inUseScenarios) {
      const { page, calls } = fakeLoginPage(scenario)
      await expect(loginCnm(page, config, credentialsForPage, exclusive), scenario.nome).resolves.toBeUndefined()
      const useHereClicks = calls.filter((call) => /^clicar .*usar aqui/i.test(call))
      expect(useHereClicks, scenario.nome).toHaveLength(1)
      expect(useHereClicks[0]?.startsWith(`clicar ${CNM_IN_USE_READY_SELECTOR} >> `), scenario.nome).toBe(true)
      expect(calls, scenario.nome).not.toContain('caixa ainda abrindo: clique ignorado')
    }
  })

  it('com a marcação: aviso que volta depois do Usar Aqui para o robô sem segundo clique', async () => {
    const onUseHere = vi.fn()
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen, inUseScreen] })
    await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere })).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O aviso de usuário já autenticado voltou depois do Usar Aqui.',
    })
    expect(clickedUseHere(calls)).toBe(1)
    expect(onUseHere).toHaveBeenCalledTimes(1)
  })

  it('com a marcação: sem botão Usar Aqui o robô para sem marcar o clique', async () => {
    const onUseHere = vi.fn()
    const { page } = fakeLoginPage({ ...inUseScenarios[0], useHereMissing: true })
    await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere })).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O CNM avisou que o usuário já está conectado, mas o botão Usar Aqui não apareceu.',
    })
    expect(onUseHere).not.toHaveBeenCalled()
  })

  it('com a marcação: aviso que não some depois do clique para o robô com o clique marcado', async () => {
    const onUseHere = vi.fn()
    const { page } = fakeLoginPage({ ...inUseScenarios[0], noticeSticks: true })
    await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere })).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O aviso de usuário já autenticado continuou na tela depois do Usar Aqui.',
    })
    expect(onUseHere).toHaveBeenCalledTimes(1)
  })

  it('caixa de limite de usuários depois do Usar Aqui: para sem clicar em mais nada', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen, limitScreen] })
    await expect(loginCnm(page, config, credentialsForPage, exclusive)).rejects.toMatchObject({ code: 'limite_usuarios' })
    const useHereIndex = calls.findIndex((call) => /^clicar .*usar aqui/i.test(call))
    expect(calls.slice(useHereIndex + 1).some((call) => call.startsWith('clicar'))).toBe(false)
  })

  it('caixa de limite de usuários também para o robô sem a marcação', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [limitScreen] })
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({ code: 'limite_usuarios' })
    expect(calls.filter((call) => call.startsWith('clicar'))).toEqual(['clicar texto:Entrar'])
  })

  it('aviso vermelho na tela não é mostrado na saída, antes ou depois do Usar Aqui', async () => {
    const dangerScreen = { ...okScreen, loginFieldVisible: true, hash: '#!/login', dangerMessage: 'Venda R$ 999 do Pão X' }
    const before = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [dangerScreen] })
    await expect(loginCnm(before.page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      message: 'O CNM mostrou um aviso de erro logo depois do login.',
    })
    const after = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen, dangerScreen] })
    await expect(loginCnm(after.page, config, credentialsForPage, exclusive)).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O CNM mostrou um aviso de erro depois do Usar Aqui.',
    })
  })

  it('tela que não confirma a entrada depois do Usar Aqui vira usar_aqui_falhou', async () => {
    const { page } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen] })
    failScreenReadingsAfter(page, 1)
    await expect(loginCnm(page, config, credentialsForPage, exclusive)).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O CNM não confirmou a entrada dentro do tempo limite depois do Usar Aqui.',
    })
  })

  it('leitura final que falha depois da pausa não confirma a entrada', async () => {
    const plain = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [okScreen] })
    failScreenReadingsAfter(plain.page, 1)
    await expect(loginCnm(plain.page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      message: 'O CNM não confirmou o login dentro do tempo limite.',
    })
    const afterClick = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen, okScreen] })
    failScreenReadingsAfter(afterClick.page, 2)
    await expect(loginCnm(afterClick.page, config, credentialsForPage, exclusive)).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O CNM não confirmou a entrada dentro do tempo limite depois do Usar Aqui.',
    })
  })

  it('página que recarrega no meio da leitura: o robô lê de novo e entra', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [okScreen] })
    reloadDuringScreenReadings(page, 2)
    const onSignal = vi.fn()
    await loginCnm(page, config, credentialsForPage, { exclusiveUser: false, onSignal })
    expect(onSignal).toHaveBeenCalledWith('login_recarregou')
    expect(onSignal).toHaveBeenCalledTimes(2)
    expect(calls.filter((call) => call === 'esperar recarga')).toHaveLength(2)
  })

  it('recarga que traz o aviso de usuário já autenticado segue o caminho do aviso', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen, okScreen] })
    reloadDuringScreenReadings(page, 1)
    await loginCnm(page, config, credentialsForPage, exclusive)
    expect(clickedUseHere(calls)).toBe(1)
  })

  it('página que não para de recarregar: para no prazo como login não confirmado', async () => {
    const { page } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [okScreen] })
    reloadDuringScreenReadings(page, Number.POSITIVE_INFINITY)
    const onSignal = vi.fn()
    await expect(loginCnm(page, { ...config, timeoutMs: 30 }, credentialsForPage, { exclusiveUser: false, onSignal }))
      .rejects.toMatchObject({ code: 'login_recusado', step: 'confirmar_entrada' })
    expect(onSignal).toHaveBeenCalledWith('login_recarregou')
  })

  it('recarga que traz a recusa do CNM continua sendo recusa', async () => {
    const refusedScreen: FakeScreen = { ...okScreen, loginFieldVisible: true, hash: '#!/login', dangerMessage: 'Aviso do CNM' }
    const { page } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [refusedScreen] })
    reloadDuringScreenReadings(page, 1)
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      step: 'confirmar_entrada',
    })
  })

  it('página fechada no meio da leitura para na hora, com o passo da confirmação', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [okScreen] })
    reloadDuringScreenReadings(page, 1, true)
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      step: 'confirmar_entrada',
    })
    expect(calls).not.toContain('esperar recarga')
  })

  it('site do CNM que não abre para em abrir_login, sem o texto do navegador', async () => {
    const { page, calls } = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [okScreen] })
    ;(page as unknown as { goto: () => Promise<void> }).goto = async () => {
      throw new Error('page.goto: net::ERR_CONNECTION_TIMED_OUT at https://app2.controlenamao.com.br/')
    }
    await expect(loginCnm(page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_indisponivel',
      step: 'abrir_login',
      message: 'O robô não conseguiu abrir o site do CNM.',
    })
    expect(calls.some((call) => call.startsWith('preencher'))).toBe(false)
  })

  it('cada parada do login diz o subpasso', async () => {
    const refused = fakeLoginPage({ responseBody: { tipo: 'danger', mensagem: 'Senha incorreta' } })
    await expect(loginCnm(refused.page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'login_recusado',
      step: 'resposta_login',
    })
    const inUse = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen] })
    await expect(loginCnm(inUse.page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'usuario_em_uso',
      step: 'usar_aqui',
    })
    const noButton = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [inUseScreen], useHereMissing: true })
    await expect(loginCnm(noButton.page, config, credentialsForPage, exclusive)).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      step: 'usar_aqui',
    })
    const limit = fakeLoginPage({ responseBody: { tipo: 'success' }, screens: [limitScreen] })
    await expect(loginCnm(limit.page, config, credentialsForPage)).rejects.toMatchObject({
      code: 'limite_usuarios',
      step: 'confirmar_entrada',
    })
  })

  it('caixa de limite que aparece na pausa depois do Usar Aqui (aviso atrasado) para o robô', async () => {
    const onUseHere = vi.fn()
    const { page, calls } = fakeLoginPage({
      responseBody: { tipo: 'success' },
      // Entra, o aviso chega atrasado, o robô clica, a tela parece dentro e a
      // caixa de limite só abre depois, na conferência final.
      screens: [okScreen, inUseScreen, okScreen, limitScreen],
    })
    await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere }))
      .rejects.toMatchObject({ code: 'limite_usuarios' })
    expect(clickedUseHere(calls)).toBe(1)
    expect(onUseHere).toHaveBeenCalledTimes(1)
    const useHereIndex = calls.findIndex((call) => /^clicar .*usar aqui/i.test(call))
    expect(calls.slice(useHereIndex + 1).some((call) => call.startsWith('clicar'))).toBe(false)
  })

  it('caixa de limite já aberta antes do Usar Aqui: o robô não clica', async () => {
    for (const scenario of inUseScenarios) {
      const onUseHere = vi.fn()
      const { page, calls } = fakeLoginPage({ ...scenario, limitBeforeClick: true })
      await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere }), scenario.nome)
        .rejects.toMatchObject({ code: 'limite_usuarios' })
      expect(clickedUseHere(calls), scenario.nome).toBe(0)
      expect(onUseHere, scenario.nome).not.toHaveBeenCalled()
    }
  })

  it('verificação do Usar Aqui sem resposta no prazo: o robô para sem ler a tela', async () => {
    for (const scenario of inUseScenarios) {
      const onUseHere = vi.fn()
      const { page, calls } = fakeLoginPage({ ...scenario, verificationMissing: true })
      await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere }), scenario.nome)
        .rejects.toMatchObject({
          code: 'usar_aqui_falhou',
          message: 'O CNM não respondeu à verificação do Usar Aqui dentro do tempo limite.',
        })
      expect(clickedUseHere(calls), scenario.nome).toBe(1)
      expect(onUseHere, scenario.nome).toHaveBeenCalledTimes(1)
      const useHereIndex = calls.findIndex((call) => /^clicar .*usar aqui/i.test(call))
      expect(calls.slice(useHereIndex).some((call) => call.startsWith('ler tela')), scenario.nome).toBe(false)
    }
  })

  it('o prazo da verificação conta do clique: botão lento não encurta a espera', async () => {
    vi.useFakeTimers()
    try {
      // Botão leva 9 s e a verificação responde 6 s depois do clique: 15 s
      // depois de armada a espera, mas dentro dos 10 s contados do clique.
      const slow = fakeLoginPage({ ...inUseScenarios[0], useHereDelayMs: 9_000, verificationAfterClickMs: 6_000 })
      const entered = loginCnm(slow.page, config, credentialsForPage, exclusive)
      const enteredResult = entered.then(() => 'entrou', (error: unknown) => error)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await enteredResult).toBe('entrou')

      // Verificação que só responde 11 s depois do clique: passou do prazo.
      const late = fakeLoginPage({ ...inUseScenarios[0], verificationAfterClickMs: 11_000 })
      const stopped = loginCnm(late.page, config, credentialsForPage, exclusive)
      const stoppedResult = stopped.then(() => 'entrou', (error: unknown) => error)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await stoppedResult).toMatchObject({
        code: 'usar_aqui_falhou',
        message: 'O CNM não respondeu à verificação do Usar Aqui dentro do tempo limite.',
      })
      // O robô desistiu antes de ler a tela depois do clique.
      const useHereIndex = late.calls.findIndex((call) => /^clicar .*usar aqui/i.test(call))
      expect(late.calls.slice(useHereIndex).some((call) => call.startsWith('ler tela'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sem conseguir conferir a tela antes do Usar Aqui, o robô não clica', async () => {
    const onUseHere = vi.fn()
    const { page, calls } = fakeLoginPage({ ...inUseScenarios[0], limitCheckFails: true })
    await expect(loginCnm(page, config, credentialsForPage, { exclusiveUser: true, onUseHere })).rejects.toMatchObject({
      code: 'usar_aqui_falhou',
      message: 'O robô não conseguiu conferir a tela antes do Usar Aqui e não clicou.',
    })
    expect(clickedUseHere(calls)).toBe(0)
    expect(onUseHere).not.toHaveBeenCalled()
  })
})

// Depois de N leituras da tela, a próxima esgota o tempo.
function failScreenReadingsAfter(page: Page, okReadings: number): void {
  const original = page.waitForFunction.bind(page)
  let readings = 0
  ;(page as unknown as { waitForFunction: typeof original }).waitForFunction = (async (fn: unknown, arg: unknown) => {
    if (typeof arg !== 'string') {
      readings += 1
      if (readings > okReadings) throw new Error('tempo esgotado')
    }
    return (original as unknown as (fn: unknown, arg: unknown) => Promise<unknown>)(fn, arg)
  }) as unknown as typeof original
}

// A página recarrega nas primeiras leituras da tela, como o Playwright avisa
// quando a página troca durante a espera; fechada, a página não volta. A espera
// pela recarga fica na lista de chamadas da página falsa.
function reloadDuringScreenReadings(page: Page, reloads: number, closed = false): void {
  const fake = page as unknown as {
    waitForFunction: (fn: unknown, arg: unknown) => Promise<unknown>
    isClosed: () => boolean
    waitForLoadState: () => Promise<void>
    __calls: string[]
  }
  const original = fake.waitForFunction.bind(page)
  let left = reloads
  fake.isClosed = () => closed
  fake.waitForLoadState = async () => { fake.__calls.push('esperar recarga') }
  fake.waitForFunction = async (fn: unknown, arg: unknown) => {
    if (typeof arg !== 'string' && left > 0) {
      left -= 1
      throw new Error('page.waitForFunction: Execution context was destroyed, most likely because of a navigation')
    }
    return original(fn, arg)
  }
}

// Página falsa para o "Sair": roda a função da página contra um documento
// falso. O pedido de saída só nasce do clique no link, como no CNM.
function fakeLogoutPage(options: { link: boolean; requestOnClick: boolean; evaluateFails?: boolean }) {
  const clicks: string[] = []
  const selectors: string[] = []
  // Cliques já feitos quando a função da página devolveu o controle.
  const clicksWhenEvaluateReturned: number[] = []
  const pending: Array<() => void> = []
  const page = {
    evaluate: async (fn: (selector: string) => boolean, selector: string) => {
      if (options.evaluateFails) throw new Error('Execution context was destroyed')
      selectors.push(selector)
      const link = {
        click: () => {
          clicks.push(selector)
          if (options.requestOnClick) setTimeout(() => pending.splice(0).forEach((send) => send()), 5)
        },
      }
      vi.stubGlobal('document', { querySelector: () => (options.link ? link : null) })
      try {
        return fn(selector)
      } finally {
        clicksWhenEvaluateReturned.push(clicks.length)
        vi.unstubAllGlobals()
      }
    },
    waitForRequest: (predicate: (request: { url: () => string }) => boolean, { timeout }: { timeout: number }) =>
      new Promise((resolve, reject) => {
        const request = { url: () => `https://cnm.invalid/controleNaMaoService/${CNM_LOGOUT_ENDPOINT}` }
        const timer = setTimeout(() => reject(new Error('tempo esgotado')), timeout)
        if (!predicate(request)) return
        pending.push(() => {
          clearTimeout(timer)
          resolve(request)
        })
      }),
  }
  return { page: page as unknown as Page, clicks, selectors, clicksWhenEvaluateReturned }
}

describe('saída do CNM no fim da prova', () => {
  it('clica no Sair depois que a função da página volta e confirma pelo pedido que o clique gera', async () => {
    vi.useFakeTimers()
    try {
      const fake = fakeLogoutPage({ link: true, requestOnClick: true })
      const result = logoutCnm(fake.page, 1_000)
      await vi.advanceTimersByTimeAsync(0)
      expect(fake.selectors).toEqual([CNM_LOGOUT_SELECTOR])
      // O clique sai depois da função, para a recarga do CNM não a interromper.
      expect(fake.clicksWhenEvaluateReturned).toEqual([0])
      await vi.advanceTimersByTimeAsync(10)
      await expect(result).resolves.toBe(true)
      expect(fake.clicks).toEqual([CNM_LOGOUT_SELECTOR])
    } finally {
      vi.useRealTimers()
    }
  })

  it('sem link de Sair (login que não entrou) responde false sem esperar o prazo todo', async () => {
    vi.useFakeTimers()
    try {
      const { page, clicks } = fakeLogoutPage({ link: false, requestOnClick: true })
      const result = logoutCnm(page, 15_000)
      await vi.advanceTimersByTimeAsync(0)
      await expect(result).resolves.toBe(false)
      expect(clicks).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('falha da página ou pedido que não sai nunca vira erro nem passa do prazo', async () => {
    const broken = fakeLogoutPage({ link: true, requestOnClick: true, evaluateFails: true })
    await expect(logoutCnm(broken.page, 1_000)).resolves.toBe(false)

    vi.useFakeTimers()
    try {
      // O link existe e é clicado, mas o pedido de saída nunca sai.
      const silent = fakeLogoutPage({ link: true, requestOnClick: false })
      let settled: boolean | null = null
      void logoutCnm(silent.page, 15_000).then((value) => {
        settled = value
      })
      await vi.advanceTimersByTimeAsync(14_999)
      expect(settled).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sem tempo no prazo geral, nem tenta sair', async () => {
    const { page, selectors } = fakeLogoutPage({ link: true, requestOnClick: true })
    await expect(logoutCnm(page, 0)).resolves.toBe(false)
    await expect(logoutCnm(page, -5_000)).resolves.toBe(false)
    expect(selectors).toEqual([])
  })
})


describe('trava da saída pública', () => {
  function fakeTarget() {
    const stdout: string[] = []
    const stderr: string[] = []
    const consoleLines: string[] = []
    const record = (...data: unknown[]) => {
      consoleLines.push(data.map(String).join(' '))
    }
    // O log confirma a escrita chamando o callback, como o stdout real.
    const writer = (lines: string[]) => ((chunk: unknown, ...rest: unknown[]) => {
      lines.push(String(chunk))
      const callback = rest.find((arg) => typeof arg === 'function')
      if (callback) setTimeout(() => (callback as () => void)(), 0)
      return true
    }) as NodeJS.WritableStream['write']
    const target = {
      console: { log: record, info: record, warn: record, error: record, debug: record, trace: record, dir: record, table: record },
      stdout: { write: writer(stdout) },
      stderr: { write: writer(stderr) },
    }
    return { target, stdout, stderr, consoleLines }
  }

  it('só o resumo do robô chega ao log; o que a biblioteca escreve é contado e descartado', async () => {
    const { target, stdout, stderr, consoleLines } = fakeTarget()
    const output = guardCnmPublicOutput(target)
    try {
      target.console.error('ODS number format may be incorrect: Pão de Fermentação Natural')
      target.console.log('R$ 4.321,00')
      target.console.warn('aviso')
      target.stderr.write('stack com robo@pane.com')
      const callback = vi.fn()
      target.stdout.write('linha solta', callback)
      await Promise.resolve()
      expect(callback).toHaveBeenCalledTimes(1)
      await output.publish('{"ok":true}')
    } finally {
      output.restore()
    }
    expect(consoleLines).toEqual([])
    expect(stderr).toEqual([])
    expect(stdout).toEqual(['{"ok":true}\n'])
    expect(output.hiddenWrites()).toBe(5)

    target.console.error('depois de restaurar')
    expect(consoleLines).toEqual(['depois de restaurar'])
  })

  it('o leitor de planilha real repete texto do arquivo no console, e a trava o cala', () => {
    // Planilha ODS plana fictícia com um formato de número que o leitor não
    // entende: ele escreve a condição, texto do próprio arquivo, no console.
    const fods = new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">
<office:styles>
<number:number-style style:name="N1"><number:number number:decimal-places="2"/><style:map style:condition="PRODUTO_FICTICIO_123" style:apply-style-name="N0"/></number:number-style>
</office:styles>
<office:body><office:spreadsheet><table:table table:name="Plan1"><table:table-row><table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body>
</office:document>`)
    const read = () => {
      try {
        parseCnmSalesWorkbook(fods, { cnmLocation: 'Pane Salute', saleDate: '2026-12-01' })
      } catch {
        // A planilha fictícia não tem o relatório; só importa o que foi escrito.
      }
    }
    const leaked = (calls: readonly unknown[][]) => calls
      .some((call) => call.map(String).join(' ').includes('PRODUTO_FICTICIO_123'))

    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      read()
      expect(leaked(spy.mock.calls)).toBe(true)
      spy.mockClear()

      const streams = fakeTarget()
      const output = guardCnmPublicOutput({ console, stdout: streams.target.stdout, stderr: streams.target.stderr })
      try {
        read()
      } finally {
        output.restore()
      }
      expect(leaked(spy.mock.calls)).toBe(false)
      expect(output.hiddenWrites()).toBeGreaterThan(0)
      expect(streams.stdout.join('')).not.toContain('PRODUTO_FICTICIO_123')
      expect(streams.stderr.join('')).not.toContain('PRODUTO_FICTICIO_123')
    } finally {
      spy.mockRestore()
    }
  })
})


describe('encerramento da prova', () => {
  const failure = { dia: '2026-12-08', etapa: 'login', ok: false, codigo: 'erro_inesperado', mensagem: 'fixa', usarAquiClicado: true, sairClicado: false }

  function fakeDeps(appendSummary: (markdown: string) => Promise<void> = async () => undefined) {
    const published: string[] = []
    const exits: number[] = []
    const exitCodes: number[] = []
    const deps = {
      output: {
        publish: async (text: string) => {
          published.push(text)
        },
        hiddenWrites: () => 3,
      },
      appendSummary,
      exit: (code: number) => {
        exits.push(code)
      },
      setExitCode: (code: number) => {
        exitCodes.push(code)
      },
      graceMs: 10_000,
    }
    return { deps, published, exits, exitCodes }
  }

  it('espera o log confirmar o resumo, mas não para sempre', async () => {
    vi.useFakeTimers()
    try {
      const silent = { write: (() => true) as NodeJS.WritableStream['write'] }
      const quiet = () => undefined
      const fakeConsole = { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet, trace: quiet, dir: quiet, table: quiet }
      const output = guardCnmPublicOutput({ console: fakeConsole, stdout: silent, stderr: silent })
      let done = false
      void output.publish('resumo').then(() => {
        done = true
      })
      await vi.advanceTimersByTimeAsync(CNM_PUBLISH_FLUSH_MS - 1)
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(done).toBe(true)
      output.restore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('publica um resumo só, com a contagem do que foi calado', async () => {
    const { deps, published } = fakeDeps()
    const reporter = createCnmProofReporter(deps)
    await reporter.publish({ dia: '2026-12-08', etapa: 'concluida', ok: true, itens: 12, usarAquiClicado: true, sairClicado: true })
    await reporter.publish(failure)
    expect(published).toHaveLength(1)
    expect(JSON.parse(published[0] ?? '{}')).toMatchObject({
      ok: true,
      itens: 12,
      usarAquiClicado: true,
      sairClicado: true,
      escritasOcultas: 3,
    })
  })

  it('erro solto depois do resumo de sucesso deixa o job vermelho, sem publicar de novo', async () => {
    const { deps, published, exits, exitCodes } = fakeDeps()
    const reporter = createCnmProofReporter(deps)
    await reporter.publish({ dia: '2026-12-08', etapa: 'concluida', ok: true, usarAquiClicado: false, sairClicado: false })
    reporter.unexpected(failure)
    expect(exitCodes).toEqual([1])
    expect(published).toHaveLength(1)
    expect(exits).toEqual([])
  })

  it('erro solto antes do resumo publica erro_inesperado e encerra com 1', async () => {
    const { deps, published, exits } = fakeDeps()
    const reporter = createCnmProofReporter(deps)
    reporter.unexpected(failure)
    await vi.waitFor(() => expect(exits).toContain(1))
    expect(JSON.parse(published[0] ?? '{}')).toMatchObject({ codigo: 'erro_inesperado', ok: false, usarAquiClicado: true })
  })

  it('gravação do resumo pendurada não impede o encerramento pelo prazo', async () => {
    vi.useFakeTimers()
    try {
      const { deps, published, exits } = fakeDeps(() => new Promise<void>(() => undefined))
      const reporter = createCnmProofReporter(deps)
      reporter.failAndExit({ ...failure, codigo: 'tempo_esgotado' })
      await vi.advanceTimersByTimeAsync(9_999)
      expect(published).toHaveLength(1)
      expect(exits).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(exits).toEqual([1])
    } finally {
      vi.useRealTimers()
    }
  })
})


describe('encerramento com o resumo ainda saindo', () => {
  it('o prazo espera a publicação em andamento em vez de cortar o resumo', async () => {
    vi.useFakeTimers()
    try {
      const exits: number[] = []
      let finished = false
      const reporter = createCnmProofReporter({
        output: {
          // O log demora 1 s para confirmar a escrita.
          publish: () => new Promise<void>((resolve) => {
            setTimeout(() => {
              finished = true
              resolve()
            }, 1_000)
          }),
          hiddenWrites: () => 0,
        },
        appendSummary: async () => undefined,
        exit: (code) => {
          exits.push(code)
        },
        setExitCode: () => undefined,
        graceMs: 10_000,
      })
      void reporter.publish({ dia: '2026-12-08', etapa: 'concluida', ok: true, usarAquiClicado: false, sairClicado: false })
      reporter.failAndExit({ dia: '2026-12-08', etapa: 'concluida', ok: false, codigo: 'tempo_esgotado', usarAquiClicado: false, sairClicado: false })
      await vi.advanceTimersByTimeAsync(500)
      expect(exits).toEqual([])
      await vi.advanceTimersByTimeAsync(500)
      expect(finished).toBe(true)
      expect(exits).toEqual([1])
    } finally {
      vi.useRealTimers()
    }
  })
})
