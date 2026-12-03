import { criarHandler, CredencialRecusada, lerLimitado, lerTokens, type Objeto } from './robo.ts'

const NOMES = ['notas_focus_iniciar', 'notas_focus_registrar_pagina', 'notas_focus_pendencias',
  'notas_focus_registrar_ciencia', 'notas_focus_gravar_xml', 'notas_focus_registrar_falha_xml', 'notas_focus_finalizar']
async function rpc(nome: string, args: Objeto): Promise<unknown> {
  if (!NOMES.includes(nome)) throw new Error('falha_rpc')
  const url = Deno.env.get('SUPABASE_URL')
  const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !chave) throw new Error('falha_rpc')
  const resposta = await fetch(url + '/rest/v1/rpc/' + nome, {
    method: 'POST', headers: { apikey: chave, Authorization: 'Bearer ' + chave, 'Content-Type': 'application/json' },
    body: JSON.stringify(args), signal: AbortSignal.timeout(15_000), redirect: 'error',
  })
  if (!resposta.ok) {
    await resposta.body?.cancel()
    if (resposta.status === 401 || resposta.status === 403) throw new CredencialRecusada()
    throw new Error('falha_rpc')
  }
  return JSON.parse(await lerLimitado(resposta, 1_000_000))
}
Deno.serve(criarHandler({
  rpc, fetch, dormir: ms => new Promise(resolve => setTimeout(resolve, ms)), agora: () => Date.now(),
  tokens: lerTokens(nome => Deno.env.get(nome)),
}))
