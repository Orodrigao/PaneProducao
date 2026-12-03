import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { criarHandler, classificarCiencia, completa, CredencialRecusada, lerTokens, reduzirDocumento, sanear, type Dependencias, type Objeto } from '../../supabase/functions/notas-focus/robo'

const tokens = { rgf: 'token-ficticio-rgf', sf: 'token-ficticio-sf' }
const rgf = '55800425000177', sf = '58286372000106'
const chave = '43' + '0'.repeat(42) // Só a fila simulada; a validade fiscal é prova do pgTAP.
const empresas = [{ cnpj: rgf, apelido: 'rgf', ultima_versao: 7 }, { cnpj: sf, apelido: 'sf', ultima_versao: 0 }]
const json = (v: unknown, status = 200) => Response.json(v, { status })
const pedido = (method = 'POST', segredo: string | null = 'segredo-ficticio-cron') => new Request('https://funcao.exemplo', {
  method, headers: segredo ? { 'x-notas-focus-cron-secret': segredo } : {},
})
function cenario(opcoes: {
  tokens?: { rgf?: string; sf?: string }
  rpc?: (nome: string, args: Objeto, indice: number) => unknown
  focus?: (url: string, init: RequestInit, indice: number) => Response | Promise<Response>
} = {}) {
  let agora = 0
  const chamadas: { nome: string; args: Objeto }[] = []
  const consultas: { url: string; init: RequestInit; ms: number }[] = []
  const esperas: number[] = []
  const deps: Dependencias = {
    tokens: opcoes.tokens ?? { rgf: tokens.rgf }, agora: () => agora,
    dormir: async ms => { esperas.push(ms); agora += ms },
    rpc: async (nome, args) => {
      chamadas.push({ nome, args })
      const custom = opcoes.rpc?.(nome, args, chamadas.length - 1)
      if (custom !== undefined) return await custom
      if (nome === 'notas_focus_iniciar') return { resultado: 'iniciada', execucao: 'rodada-ficticia', empresas }
      if (nome === 'notas_focus_registrar_pagina') return { ultima_versao: 10, novas: 1 }
      if (nome === 'notas_focus_pendencias') return []
      if (nome === 'notas_focus_gravar_xml') return { resultado: 'completou' }
      return { resultado: 'concluida' }
    },
    fetch: async (input, init = {}) => {
      const url = String(input)
      consultas.push({ url, init, ms: agora })
      return await (opcoes.focus?.(url, init, consultas.length - 1) ?? json([]))
    },
  }
  return { chamadas, consultas, esperas, avancar: (ms: number) => { agora += ms },
    executar: (p = pedido()) => criarHandler(deps)(p),
    args: (nome: string) => chamadas.filter(c => c.nome === 'notas_focus_' + nome).map(c => c.args),
  }
}
const pendencia = (acao: string): Objeto[] => [{ chave, acao }]

describe('entrada e fechamento do robô', () => {
  it('recusa método e cabeçalho ausente antes de chamar banco ou Focus', async () => {
    const c = cenario()
    expect((await c.executar(pedido('GET'))).status).toBe(405)
    expect((await c.executar(pedido('POST', null))).status).toBe(401)
    expect(c.chamadas).toEqual([])
    expect(c.consultas).toEqual([])
  })
  it.each([new Error(tokens.rgf), new DOMException(tokens.rgf, 'TimeoutError')])('banco indisponível ao iniciar responde 503 sem repetir a exceção (%s)', async erro => {
    const c = cenario({ rpc: () => { throw erro } })
    const r = await c.executar()
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ resultado: 'indisponivel' })
    expect(c.consultas).toEqual([])
  })
  it('recusa segredo sem repetir a exceção do banco', async () => {
    const c = cenario({ rpc: () => { throw new CredencialRecusada(tokens.rgf) } })
    const r = await c.executar()
    expect(r.status).toBe(401)
    expect(await r.json()).toEqual({ resultado: 'nao_autorizada' })
    expect(c.consultas).toEqual([])
  })
  it('rodada ocupada não consulta Focus nem finaliza a rodada alheia', async () => {
    const c = cenario({ rpc: () => ({ resultado: 'ocupado' }) })
    expect(await (await c.executar()).json()).toEqual({ resultado: 'ocupado' })
    expect(c.consultas).toEqual([])
    expect(c.chamadas).toHaveLength(1)
  })
  it('falta de tokens finaliza ambas as empresas sem consulta', async () => {
    const c = cenario({ tokens: {} })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('sem_token')
    expect(r.empresas.sf.resultado).toBe('sem_token')
    expect(c.consultas).toEqual([])
    expect(c.args('finalizar')[0].p_resultados).toEqual([
      { cnpj: rgf, resultado: 'sem_token', mensagem: null }, { cnpj: sf, resultado: 'sem_token', mensagem: null },
    ])
  })
  it('falha de RPC interrompe o trabalho e ainda tenta finalizar com duas empresas', async () => {
    const c = cenario({ tokens, rpc: nome => {
      if (nome === 'notas_focus_registrar_pagina') throw new Error('falha ' + tokens.sf)
    } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('erro')
    expect(c.consultas).toHaveLength(1)
    expect(c.args('finalizar')).toHaveLength(1)
    expect(c.args('finalizar')[0].p_resultados).toHaveLength(2)
    expect(JSON.stringify([r, c.chamadas])).not.toContain(tokens.sf)
  })
  it('falha do fechamento é sinalizada sem vazar exceção', async () => {
    const c = cenario({ rpc: nome => { if (nome === 'notas_focus_finalizar') throw new Error(tokens.rgf) } })
    expect((await (await c.executar()).json()).resultado).toBe('erro')
  })
})

it.each([401, 403, 500, 'timeout'] as const)('entrada Deno distingue recusa HTTP %s de indisponibilidade sem expor erro bruto', async status => {
  let handler: ((pedido: Request) => Promise<Response>) | undefined
  const mensagemBruta = 'erro-bruto-ficticio-' + tokens.rgf
  const ambienteFicticio: Record<string, string> = { SUPABASE_URL: 'https://banco-ficticio.invalid', SUPABASE_SERVICE_ROLE_KEY: 'chave-ficticia' }
  vi.stubGlobal('Deno', {
    env: { get: (nome: string) => ambienteFicticio[nome] },
    serve: (recebido: typeof handler) => { handler = recebido },
  })
  const transporte = vi.fn(async () => {
    if (status === 'timeout') throw new DOMException(mensagemBruta, 'TimeoutError')
    return new Response(mensagemBruta, { status })
  })
  vi.stubGlobal('fetch', transporte)
  try {
    vi.resetModules()
    // Carrega a entrada Deno com ambiente e transporte fictícios, sem rede.
    const entradaDeno = '../../supabase/functions/notas-focus/index.ts'
    await import(entradaDeno)
    expect(handler).toBeDefined()
    const resposta = await handler!(pedido())
    const recusada = status === 401 || status === 403
    expect(resposta.status).toBe(recusada ? 401 : 503)
    expect(await resposta.json()).toEqual({ resultado: recusada ? 'nao_autorizada' : 'indisponivel' })
    expect(transporte).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})

describe('busca, limites e ritmo', () => {
  it('pagina 100 e depois 3 usando o cursor do banco, com projeção fechada', async () => {
    const doc = { chave_nfe: chave, cnpj_destinatario: rgf, nome_emitente: '[TESTE] ' + tokens.rgf,
      valor_total: '10.00', data_emissao: '2026-11-25T10:00:00-03:00', situacao: 'autorizada',
      manifestacao_destinatario: null, nfe_completa: 'true', versao: 8, documento_emitente: 'omitido', outro: 'omitido' }
    const c = cenario({ focus: (_url, _init, n) => json(Array.from({ length: n === 0 ? 100 : 3 }, () => ({ ...doc, nfe_completa: n === 0 ? 'true' : true }))),
      rpc: nome => nome === 'notas_focus_registrar_pagina' ? { ultima_versao: 900, novas: 2 } : undefined })
    const r = await (await c.executar()).json()
    expect(c.consultas.map(c => c.url)).toEqual([
      'https://api.focusnfe.com.br/v2/nfes_recebidas?cnpj=' + rgf + '&versao=7',
      'https://api.focusnfe.com.br/v2/nfes_recebidas?cnpj=' + rgf + '&versao=900',
    ])
    const documentos = c.args('registrar_pagina').map(a => a.p_documentos as Objeto[])
    expect(documentos[0][0]).toEqual({ chave, cnpj_destinatario: rgf, nome_emitente: '[TESTE] ***', documento_emitente: null,
      valor_total: '10.00', data_emissao: doc.data_emissao, situacao: 'autorizada', manifestacao: null, nfe_completa: true, versao: 8 })
    expect(documentos[1][0].nfe_completa).toBe(true)
    expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', paginas: 2, novas: 4 })
    expect(c.esperas).toEqual([700])
    expect(c.consultas[1].ms - c.consultas[0].ms).toBeGreaterThanOrEqual(700)
    expect(c.consultas[0].init.headers).toMatchObject({ Authorization: 'Basic ' + btoa(tokens.rgf + ':'), Accept: 'application/json' })
    expect(c.consultas[0].init.redirect).toBe('error')
    expect(c.consultas[0].init.signal).toBeInstanceOf(AbortSignal)
  })
  it.each([true, 'true', 1, '1'])('aceita nfe_completa %s', v => expect(completa(v)).toBe(true))
  it.each([false, 'false', 0, null, {}, 'sim'])('não inventa XML completo em %s', v => expect(completa(v)).toBe(false))
  it('cursor parado e limite de cinco páginas terminam a busca', async () => {
    for (const parado of [true, false]) {
      let versao = 7
      const c = cenario({ focus: () => json(Array(100).fill({ versao: 1 })), rpc: nome =>
        nome === 'notas_focus_registrar_pagina' ? { ultima_versao: parado ? 7 : ++versao } : undefined })
      await c.executar()
      expect(c.consultas).toHaveLength(parado ? 1 : 5)
      expect(c.args('finalizar')).toHaveLength(1)
    }
  })
  it.each([{}, null, 'erro'])('200 sem array é erro (%s)', async body => {
    const c = cenario({ focus: () => json(body) })
    expect((await (await c.executar()).json()).empresas.rgf.resultado).toBe('erro')
  })
  it.each([[401, 'token_recusado'], [403, 'token_recusado'], [429, 'limite'], [500, 'focus_fora']])('HTTP %s na busca vira %s e segue a outra empresa', async (status, resultado) => {
    const c = cenario({ tokens, focus: (_u, _i, n) => n === 0 ? new Response(tokens.rgf, { status: Number(status) }) : json([]) })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe(resultado)
    expect(r.empresas.sf.resultado).toBe('ok')
    expect(c.consultas).toHaveLength(2)
    expect(JSON.stringify([r, c.chamadas])).not.toContain(tokens.rgf)
  })
  it('tempo e rede na busca viram focus_fora', async () => {
    for (const erro of [new DOMException('tempo', 'TimeoutError'), new Error('rede')]) {
      const c = cenario({ focus: () => { throw erro } })
      expect((await (await c.executar()).json()).empresas.rgf.resultado).toBe('focus_fora')
    }
  })
  it('orçamento esgotado após busca não puxa pendências e mantém ok', async () => {
    const c = cenario({ focus: () => { c.avancar(75_000); return json([]) } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('ok')
    expect(c.args('pendencias')).toEqual([])
    expect(c.args('finalizar')).toHaveLength(1)
  })
  it('orçamento esgotado entre pendências para de puxar trabalho', async () => {
    const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? [...pendencia('ciencia'), ...pendencia('xml')] : undefined,
      focus: (url) => { if (url.endsWith('/manifesto')) { c.avancar(75_000); return json({ status: 'evento_registrado' }) } return json([]) } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('ok')
    expect(c.consultas).toHaveLength(2)
    expect(c.args('registrar_ciencia')).toHaveLength(1)
    expect(c.args('finalizar')).toHaveLength(1)
  })
})

describe('ciência e XML', () => {
  it.each([
    [200, { status: 'evento_registrado', status_sefaz: '135' }, 'registrada'],
    [200, { status: 'erro', status_sefaz: '573' }, 'ja_registrada'],
    [200, { status: 'erro', status_sefaz: '999', mensagem_sefaz: 'Recusa ' + tokens.rgf }, 'recusada'],
    [400, {}, 'recusada'], [422, {}, 'recusada'], [404, {}, 'falha_temporaria'],
    [500, {}, 'falha_temporaria'], [200, {}, 'falha_temporaria'],
  ])('ciência HTTP %s resulta em %s', async (status, corpo, esperado) => {
    const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? pendencia('ciencia') : undefined,
      focus: url => url.endsWith('/manifesto') ? json(corpo, Number(status)) : json([]) })
    const r = await (await c.executar()).json()
    expect(c.args('registrar_ciencia')[0].p_resultado).toBe(esperado)
    expect(r.empresas.rgf.resultado).toBe('ok')
    expect(JSON.stringify(c.chamadas)).not.toContain(tokens.rgf)
    expect(c.consultas[1].init).toMatchObject({ method: 'POST', body: '{"tipo":"ciencia"}' })
    expect(c.esperas).toEqual([700])
  })
  it('ciência sem sentido e 404/500 são temporários; 573 numérico vale', () => {
    expect(classificarCiencia(200, null)).toBe('falha_temporaria')
    expect(classificarCiencia(404, { status_sefaz: '999' })).toBe('falha_temporaria')
    expect(classificarCiencia(500, { status_sefaz: '573' })).toBe('falha_temporaria')
    expect(classificarCiencia(200, { status_sefaz: 573 })).toBe('ja_registrada')
  })
  it.each([200, 404, 500, 413])('XML HTTP %s grava ou registra a falha', async status => {
    const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? pendencia('xml') : undefined,
      focus: url => url.endsWith('.xml') ? new Response('<nfeProc>fictício</nfeProc>', { status }) : json([]) })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('ok')
    expect(c.args('gravar_xml')).toHaveLength(status === 200 ? 1 : 0)
    expect(c.args('registrar_falha_xml')).toHaveLength(status === 200 ? 0 : 1)
    if (status === 200) expect(r.empresas.rgf.xml_gravados).toBe(1)
  })
  it.each(['x'.repeat(2_000_001), '<xml>' + tokens.rgf + '</xml>'])('não manda XML excessivo ou que repete token ao banco', async xml => {
    const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? pendencia('xml') : undefined,
      focus: url => url.endsWith('.xml') ? new Response(xml) : json([]) })
    await c.executar()
    expect(c.args('gravar_xml')).toEqual([])
    expect(c.args('registrar_falha_xml')).toHaveLength(1)
    expect(JSON.stringify(c.chamadas)).not.toContain(tokens.sf)
  })
  it('recusa de XML conta falha, e ja_tinha não conta nova gravação', async () => {
    for (const resultado of ['recusado', 'ja_tinha', 'gravou']) {
      const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? pendencia('xml') : nome === 'notas_focus_gravar_xml' ? { resultado } : undefined,
        focus: url => url.endsWith('.xml') ? new Response('<xml/>') : json([]) })
      const r = await (await c.executar()).json()
      expect(r.empresas.rgf.xml_gravados).toBe(resultado === 'gravou' ? 1 : 0)
      expect(r.empresas.rgf.falhas).toBe(resultado === 'recusado' ? 1 : 0)
    }
  })
  it.each(['ciencia', 'xml'])('401 em pendência %s encerra a empresa e não grava o corpo', async acao => {
    const c = cenario({ tokens, rpc: (nome, args) => nome === 'notas_focus_pendencias' && args.p_cnpj === rgf ? pendencia(acao) : undefined,
      focus: (url) => url.includes(chave) ? new Response(tokens.rgf, { status: 401 }) : json([]) })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('token_recusado')
    expect(r.empresas.sf.resultado).toBe('ok')
    expect(JSON.stringify([r,c.chamadas])).not.toContain(tokens.rgf)
    expect(c.args('registrar_falha_xml')).toEqual([])
    expect(c.args('registrar_ciencia')).toEqual([])
  })
})

it('saneia tokens literais, quebras e tamanho antes da persistência', () => {
  expect(sanear(tokens.rgf + '\r\n' + tokens.sf, tokens)).toBe('*** ***')
  expect(sanear('a'.repeat(1000), tokens)).toHaveLength(300)
  expect(sanear(null, tokens)).toBe('')
})
it('nenhum token sai em respostas, argumentos de banco ou mensagens', async () => {
  const c = cenario({ tokens, focus: () => json([{ nome_emitente: tokens.rgf + tokens.sf, versao: 1, chave_nfe: chave, nfe_completa: true }]) })
  const resposta = await (await c.executar()).text()
  for (const token of Object.values(tokens)) expect(resposta + JSON.stringify(c.chamadas)).not.toContain(token)
  expect(resposta).not.toContain(chave)
  expect(resposta).not.toContain('nome_emitente')
})
it('contrato: cada chamada do robô existe no SQL com exatamente os mesmos parâmetros', async () => {
  const fonte = readFileSync('supabase/functions/notas-focus/robo.ts', 'utf8')
  const sql = readFileSync('supabase/migrations/20261203170143_robo_notas_focus.sql', 'utf8')
  const contratos: Record<string, string[]> = {
    iniciar: ['p_secret'], registrar_pagina: ['p_secret', 'p_execucao', 'p_cnpj', 'p_documentos'],
    pendencias: ['p_secret', 'p_execucao', 'p_cnpj', 'p_limite'], registrar_ciencia: ['p_secret', 'p_execucao', 'p_chave', 'p_resultado', 'p_mensagem'],
    gravar_xml: ['p_secret', 'p_execucao', 'p_chave', 'p_xml'], registrar_falha_xml: ['p_secret', 'p_execucao', 'p_chave', 'p_mensagem'],
    finalizar: ['p_secret', 'p_execucao', 'p_resultados'],
  }
  const nomes = [...fonte.matchAll(/(?:rpc|rodarRpc)\('(notas_focus_\w+)'/g)].map(m => m[1])
  expect(new Set(nomes)).toEqual(new Set(Object.keys(contratos).map(n => 'notas_focus_' + n)))
  const chamadas: { nome: string; args: Objeto }[] = []
  for (const falhaXml of [false, true]) {
    const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? [...pendencia('ciencia'), ...pendencia('xml')] : undefined,
      focus: url => url.endsWith('/manifesto') ? json({ status: 'evento_registrado' })
        : url.endsWith('.xml') ? new Response('<xml/>', { status: falhaXml ? 500 : 200 }) : json([]) })
    await c.executar()
    chamadas.push(...c.chamadas)
  }
  expect(new Set(chamadas.map(c => c.nome))).toEqual(new Set(nomes))
  for (const [nome, parametros] of Object.entries(contratos)) {
    const assinatura = sql.match(new RegExp('create function public.notas_focus_' + nome + '\\(([^)]*)\\)'))?.[1]
    expect(assinatura, nome).toBeDefined()
    expect(assinatura?.split(',').map(p => p.trim().split(' ')[0])).toEqual(parametros)
    for (const chamada of chamadas.filter(c => c.nome === 'notas_focus_' + nome)) {
      expect(Object.keys(chamada.args).sort(), chamada.nome).toEqual([...parametros].sort())
    }
  }
})

it.each(['ciencia', 'xml'])('tempo esgotado numa pendência %s registra falha sem perder o ok da busca', async acao => {
  const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? pendencia(acao) : undefined,
    focus: url => { if (url.includes(chave)) throw new DOMException('tempo', 'TimeoutError'); return json([]) } })
  const r = await (await c.executar()).json()
  expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', falhas: 1 })
  expect(c.args(acao === 'xml' ? 'registrar_falha_xml' : 'registrar_ciencia')).toHaveLength(1)
  if (acao === 'ciencia') expect(c.args('registrar_ciencia')[0].p_resultado).toBe('falha_temporaria')
  expect(c.args('finalizar')).toHaveLength(1)
})

it.each([
  ['55.800.425/0001-77', rgf], ['', null], [' \r\n ', null], [null, null], [undefined, null],
  [tokens.rgf, null],
])('normaliza e saneia o CNPJ do destinatário (%s)', (valor, esperado) => {
  expect(reduzirDocumento({ cnpj_destinatario: valor }, tokens).cnpj_destinatario).toBe(esperado)
})

it('consulta iniciada aos 74 s reserva no máximo 16 s para a resposta e registra a ciência mesmo após timeout', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  try {
    const c = cenario({ rpc: nome => {
      if (nome === 'notas_focus_pendencias') { c.avancar(74_000); return pendencia('ciencia') }
    }, focus: url => {
      if (url.endsWith('/manifesto')) {
        c.avancar(16_000)
        throw new DOMException('tempo', 'TimeoutError')
      }
      return json([])
    } })
    const r = await (await c.executar()).json()
    expect(c.consultas.at(-1)?.init.signal).toBe(timeout.mock.results.at(-1)?.value)
    expect(timeout.mock.calls.at(-1)?.[0]).toBe(16_000)
    expect(c.consultas.at(-1)?.ms).toBe(74_000)
    expect(c.args('registrar_ciencia')).toEqual([expect.objectContaining({ p_chave: chave, p_resultado: 'falha_temporaria' })])
    expect(c.args('finalizar')).toHaveLength(1)
    expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', falhas: 1 })
  } finally { timeout.mockRestore() }
})

it('páginas lentas param na cota de RGF e deixam SF buscar na mesma rodada', async () => {
  let versao = 7
  const c = cenario({ tokens,
    focus: url => {
      if (url.includes('cnpj=' + rgf)) { c.avancar(19_000); return json(Array(100).fill({ versao: ++versao })) }
      return json([])
    }, rpc: nome => nome === 'notas_focus_registrar_pagina' ? { ultima_versao: versao } : undefined })
  const r = await (await c.executar()).json()
  expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', paginas: 2 })
  expect(r.empresas.sf).toMatchObject({ resultado: 'ok', paginas: 1 })
  expect(c.consultas.filter(c => c.url.includes('cnpj=' + rgf))).toHaveLength(2)
  expect(c.consultas.find(c => c.url.includes('cnpj=' + sf))?.ms).toBe(38_000)
  expect(c.args('pendencias').map(a => a.p_cnpj)).toEqual([sf])
})

it('cota esgotada antes de qualquer página marca erro com motivo e ainda busca SF', async () => {
  const c = cenario({ tokens, rpc: nome => { if (nome === 'notas_focus_iniciar') c.avancar(37_500) } })
  const r = await (await c.executar()).json()
  expect(r.empresas.rgf).toMatchObject({ resultado: 'erro', paginas: 0 })
  expect(r.empresas.sf).toMatchObject({ resultado: 'ok', paginas: 1 })
  expect(c.args('finalizar')[0].p_resultados).toContainEqual({ cnpj: rgf, resultado: 'erro',
    mensagem: 'A rodada acabou o tempo antes de concluir esta empresa.' })
  expect(c.consultas.every(c => c.url.includes('cnpj=' + sf))).toBe(true)
})
it('429 durante XML encerra a empresa como limite sem pedir outra pendência', async () => {
  const c = cenario({ rpc: nome => nome === 'notas_focus_pendencias' ? [...pendencia('xml'), ...pendencia('ciencia')] : undefined,
    focus: url => url.endsWith('.xml') ? new Response('', { status: 429 }) : json([]) })
  const r = await (await c.executar()).json()
  expect(r.empresas.rgf.resultado).toBe('limite')
  expect(c.consultas).toHaveLength(2)
  expect(c.args('registrar_ciencia')).toEqual([])
})


it('não inicia consulta quando os 700 ms de intervalo cruzam o orçamento', async () => {
  const c = cenario({ rpc: nome => {
    if (nome === 'notas_focus_pendencias') { c.avancar(74_800); return [...pendencia('ciencia'), ...pendencia('xml')] }
  }, focus: url => url.endsWith('/manifesto') ? json({ status: 'evento_registrado' }) : json([]) })
  const r = await (await c.executar()).json()
  expect(c.consultas).toHaveLength(2)
  expect(c.esperas).toEqual([700])
  expect(c.args('registrar_ciencia')).toHaveLength(1)
  expect(c.args('gravar_xml')).toEqual([])
  expect(c.args('finalizar')).toHaveLength(1)
  expect(r.empresas.rgf.resultado).toBe('ok')
})

describe('tokens colados no painel', () => {
  it('tira espaços e quebras de linha das duas empresas', () => {
    const valores: Record<string, string> = { FOCUS_NFE_TOKEN_RGF: '  ' + tokens.rgf + ' ', FOCUS_NFE_TOKEN_SF: '\r\n' + tokens.sf + '\r\n' }
    expect(lerTokens(nome => valores[nome])).toEqual(tokens)
  })
  it.each(['   \r\n ', undefined])('token vazio ou ausente vira sem_token (%s)', async valor => {
    const lidos = lerTokens(() => valor)
    expect(lidos).toEqual({ rgf: undefined, sf: undefined })
    const c = cenario({ tokens: lidos })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('sem_token')
    expect(r.empresas.sf.resultado).toBe('sem_token')
    expect(c.consultas).toEqual([])
  })
})

it.each([
  ['95000000000199', '95000000000199'], ['95000000001', '95000000001'], ['950000000001', null],
  [95000000001, null], [' 95000000001', null], ['95000000001\n', null], ['95000000000199\r\n', null], [null, null], [undefined, null],
])('projeção leva apenas documento emitente de 11 ou 14 dígitos (%s)', (valor, esperado) => {
  expect(reduzirDocumento({ documento_emitente: valor }, tokens).documento_emitente).toBe(esperado)
})

describe('tempo dividido entre empresas com token', () => {
  it('RGF para as pendências perto de 37,5 s e SF busca e trata suas próprias pendências', async () => {
    const c = cenario({ tokens, rpc: (nome, args) => nome === 'notas_focus_pendencias'
      ? args.p_cnpj === rgf ? Array(60).fill({ chave, acao: 'ciencia' }) : pendencia('xml') : undefined,
    focus: url => {
      if (url.endsWith('/manifesto')) { c.avancar(1000); return json({ status: 'evento_registrado' }) }
      if (url.endsWith('.xml')) return new Response('<xml/>')
      return json([])
    } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', ciencias: 37 })
    expect(r.empresas.sf).toMatchObject({ resultado: 'ok', paginas: 1, xml_gravados: 1 })
    expect(c.args('pendencias').map(a => a.p_cnpj)).toEqual([rgf, sf])
    const consultaSf = c.consultas.find(c => c.url.includes('cnpj=' + sf))
    expect(consultaSf?.ms).toBeGreaterThanOrEqual(37_500)
    expect(consultaSf?.ms).toBeLessThan(38_500)
  })
  it('só SF com token usa as pendências depois dos 37,5 s', async () => {
    const c = cenario({ tokens: { sf: tokens.sf },
      rpc: nome => nome === 'notas_focus_pendencias' ? Array(60).fill({ chave, acao: 'ciencia' }) : undefined,
      focus: url => {
        if (url.endsWith('/manifesto')) { c.avancar(1000); return json({ status: 'evento_registrado' }) }
        return json([])
      } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('sem_token')
    expect(r.empresas.sf).toMatchObject({ resultado: 'ok', ciencias: 60 })
    expect(c.consultas.at(-1)?.ms).toBeGreaterThan(37_500)
    expect(c.args('pendencias').map(a => a.p_cnpj)).toEqual([sf])
  })
  it('segunda página sem tempo preserva a primeira página registrada como ok', async () => {
    const c = cenario({ focus: () => json(Array(100).fill({ versao: 8 })),
      rpc: nome => { if (nome === 'notas_focus_registrar_pagina') c.avancar(75_000) } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', paginas: 1 })
    expect(c.consultas).toHaveLength(1)
    expect(c.args('pendencias')).toEqual([])
    expect(c.args('finalizar')[0].p_resultados).toContainEqual({ cnpj: rgf, resultado: 'ok', mensagem: null })
  })
  it('SF não alcançada recebe erro com motivo de tempo no fechamento e não consulta Focus', async () => {
    const c = cenario({ tokens, focus: () => { c.avancar(75_000); return json([]) } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', paginas: 1 })
    expect(r.empresas.sf).toMatchObject({ resultado: 'erro', paginas: 0 })
    expect(c.args('finalizar')[0].p_resultados).toContainEqual({ cnpj: sf, resultado: 'erro',
      mensagem: 'A rodada acabou o tempo antes de concluir esta empresa.' })
    expect(c.consultas).toHaveLength(1)
    expect(c.consultas.every(c => (c.init.headers as Record<string, string>).Authorization === 'Basic ' + btoa(tokens.rgf + ':'))).toBe(true)
  })
  it('sem tempo antes da primeira página registra motivo de tempo', async () => {
    const c = cenario({ rpc: nome => { if (nome === 'notas_focus_iniciar') c.avancar(75_000) } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf).toMatchObject({ resultado: 'erro', paginas: 0 })
    expect(c.consultas).toEqual([])
    expect(c.args('finalizar')[0].p_resultados).toContainEqual({ cnpj: rgf, resultado: 'erro',
      mensagem: 'A rodada acabou o tempo antes de concluir esta empresa.' })
  })
  it('busca além da cota de RGF não consulta sua fila e segue para SF', async () => {
    const c = cenario({ tokens, focus: (_u, _i, n) => { if (n === 0) c.avancar(37_500); return json([]) } })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf.resultado).toBe('ok')
    expect(r.empresas.sf.resultado).toBe('ok')
    expect(c.args('pendencias').map(a => a.p_cnpj)).toEqual([sf])
  })
  it.each(['ciencia', 'xml'])('intervalo de 700 ms não inicia %s depois da cota de RGF', async acao => {
    const c = cenario({ tokens,
      rpc: (nome, args) => { if (nome === 'notas_focus_pendencias' && args.p_cnpj === rgf) { c.avancar(37_300); return [...pendencia('ciencia'), ...pendencia(acao)] } },
      focus: url => url.endsWith('/manifesto') ? json({ status: 'evento_registrado' }) : json([]) })
    const r = await (await c.executar()).json()
    expect(r.empresas.rgf).toMatchObject({ resultado: 'ok', ciencias: 1, falhas: 0 })
    expect(r.empresas.sf.resultado).toBe('ok')
    expect(c.consultas).toHaveLength(3)
    expect(c.args('registrar_ciencia')).toHaveLength(1)
    expect(c.args('gravar_xml')).toEqual([])
    expect(c.args('registrar_falha_xml')).toEqual([])
  })
})
