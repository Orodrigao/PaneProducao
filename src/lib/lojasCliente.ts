// src/lib/lojasCliente.ts — as lojas que compram da Pane como cliente (EX hoje;
// JA depois da venda), lidas de `public.list_lojas_cliente_romaneio`.
//
// Regras em docs/CONTAS_A_RECEBER.md (lojas clientes, fase 2). O Romaneio usa a
// lista para saber quando um destino segue as regras de cliente (Ciabatta em kg,
// reposição do que não foi aceito, destinatário impresso do cadastro) e o
// Fechamento, para saber de quais lojas a pessoa vê a cobrança. A EX segue as
// regras de cliente pelo código, como sempre: o cadastro só acrescenta lojas.

import { supabase } from '@/lib/supabase'

export interface LojaClienteRomaneio {
  /** Chave do cadastro: 'ex', 'ja'. */
  id: string
  /** Código do destino, em maiúsculas: 'EX', 'JA'. */
  destinationCode: string
  nome: string
  /** Primeiro dia em que os romaneios contam como venda (AAAA-MM-DD). */
  clienteDesde: string | null
  razaoSocial: string | null
  cnpj: string | null
  cidade: string | null
  /** A pessoa logada pode abrir o Fechamento desta loja. */
  leFechamento: boolean
}

export interface LojasClienteCarregadas {
  lojas: LojaClienteRomaneio[]
  /** Falso na janela do deploy: o site chegou antes da função no banco. */
  disponivel: boolean
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

function textoOuNulo(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function normalizarCodigoDestino(value: string | null | undefined): string {
  return (value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase()
}

/** Linha fora do formato some da lista: nunca vira loja cliente por engano. */
export function lojasClienteFromRows(rows: unknown): LojaClienteRomaneio[] {
  if (!Array.isArray(rows)) return []
  const lojas: LojaClienteRomaneio[] = []
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const id = textoOuNulo(row.loja_cliente_id)
    const destinationCode = normalizarCodigoDestino(textoOuNulo(row.destination_code))
    if (!id || !destinationCode) continue
    const clienteDesde = typeof row.cliente_desde === 'string' && DATE_KEY.test(row.cliente_desde) ? row.cliente_desde : null
    lojas.push({
      id,
      destinationCode,
      nome: textoOuNulo(row.nome) ?? destinationCode,
      clienteDesde,
      razaoSocial: textoOuNulo(row.razao_social),
      cnpj: textoOuNulo(row.cnpj),
      cidade: textoOuNulo(row.cidade),
      leFechamento: row.le_fechamento === true,
    })
  }
  return lojas
}

function funcaoAusente(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return error.code === 'PGRST202'
    || (error.code === '42883' && (error.message ?? '').includes('list_lojas_cliente_romaneio'))
}

/** Outro erro sobe: a tela trata como falha de carga, igual às outras leituras. */
export async function loadLojasClienteRomaneio(): Promise<LojasClienteCarregadas> {
  const { data, error } = await supabase.rpc('list_lojas_cliente_romaneio')
  if (error) {
    if (funcaoAusente(error)) return { lojas: [], disponivel: false }
    throw error
  }
  return { lojas: lojasClienteFromRows(data), disponivel: true }
}

/**
 * A loja cliente ligada que já era cliente naquele dia. Antes da data da venda
 * a JA era loja própria: o romaneio daquele dia não segue regra de cliente.
 */
export function lojaClienteNoDia(
  lojas: readonly LojaClienteRomaneio[],
  destinationCode: string | null | undefined,
  dia: string,
): LojaClienteRomaneio | null {
  const code = normalizarCodigoDestino(destinationCode)
  if (!code) return null
  // Sem data, como no banco (private.loja_cliente_no_dia): não é cliente.
  return lojas.find(loja => loja.destinationCode === code && loja.clienteDesde !== null && loja.clienteDesde <= dia) ?? null
}

/** Ciabatta em kg e reposição do que não foi aceito: EX sempre, mais as lojas clientes do dia. */
export function segueRegrasDeCliente(
  lojas: readonly LojaClienteRomaneio[],
  destinationCode: string | null | undefined,
  dia: string,
): boolean {
  return normalizarCodigoDestino(destinationCode) === 'EX' || lojaClienteNoDia(lojas, destinationCode, dia) !== null
}

export interface DestinatarioImpresso {
  name: string
  cnpj: string
  location?: string
}

/** Razão social e CNPJ do cadastro; sem os dois, nulo, e o impresso fica com o de sempre. */
export function destinatarioDoCadastro(loja: LojaClienteRomaneio | null): DestinatarioImpresso | null {
  if (!loja?.razaoSocial || !loja.cnpj) return null
  return loja.cidade
    ? { name: loja.razaoSocial, cnpj: loja.cnpj, location: loja.cidade }
    : { name: loja.razaoSocial, cnpj: loja.cnpj }
}

// ── Fechamento por loja ────────────────────────────────────────────

export interface FechamentoLoja {
  lojaId: string
  destinationCode: string
  /** Nulo para a EX na janela do deploy. */
  clienteDesde: string | null
}

const EX_LEGADO: FechamentoLoja = { lojaId: 'ex', destinationCode: 'EX', clienteDesde: null }

/**
 * As lojas cujo Fechamento a pessoa pode abrir. Na janela do deploy só existe
 * o Fechamento EX, com a regra de acesso de sempre, decidida no banco.
 */
export function fechamentoLojas(carregadas: LojasClienteCarregadas): FechamentoLoja[] {
  if (!carregadas.disponivel) return [EX_LEGADO]
  // A EX abre primeiro: é o Fechamento de toda semana e o roteiro antigo dela.
  return carregadas.lojas
    .filter(loja => loja.leFechamento)
    .sort((a, b) => Number(b.destinationCode === 'EX') - Number(a.destinationCode === 'EX')
      || a.destinationCode.localeCompare(b.destinationCode))
    .map(loja => ({ lojaId: loja.id, destinationCode: loja.destinationCode, clienteDesde: loja.clienteDesde }))
}

export interface FechamentoChamada {
  fn: 'list_romaneio_ex_fechamento' | 'list_loja_cliente_fechamento'
  args: Record<string, string>
}

/**
 * A EX continua na função de sempre: mesma regra de quem vê o valor cobrado e
 * nenhum corte de data. As outras lojas usam o Fechamento por loja, que corta
 * os dias antes da venda e só mostra o cobrado a admin e financeiro.
 */
export function fechamentoChamada(loja: Pick<FechamentoLoja, 'lojaId' | 'destinationCode'>, de: string, ate: string): FechamentoChamada {
  if (loja.destinationCode === 'EX') {
    return { fn: 'list_romaneio_ex_fechamento', args: { p_de: de, p_ate: ate } }
  }
  return { fn: 'list_loja_cliente_fechamento', args: { p_loja_cliente_id: loja.lojaId, p_de: de, p_ate: ate } }
}

export interface FechamentoSelecaoInicial {
  lojaId: string | null
  periodo: { from: string; to: string } | null
}

function diaExiste(value: string): boolean {
  if (!DATE_KEY.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) === value
}

/** `?loja=ja&de=2026-12-07&ate=2026-12-13`; data inválida ou invertida é ignorada. */
export function fechamentoSelecaoDaUrl(search: string): FechamentoSelecaoInicial {
  const params = new URLSearchParams(search)
  const loja = (params.get('loja') || '').trim().toLowerCase()
  const de = params.get('de') || ''
  const ate = params.get('ate') || ''
  const periodoValido = diaExiste(de) && diaExiste(ate) && de <= ate
  return {
    lojaId: /^[a-z][a-z0-9_]*$/.test(loja) ? loja : null,
    periodo: periodoValido ? { from: de, to: ate } : null,
  }
}

export function fechamentoHref(lojaId: string, de?: string, ate?: string): string {
  const params = new URLSearchParams({ loja: lojaId })
  if (de && ate) {
    params.set('de', de)
    params.set('ate', ate)
  }
  return `/relatorios/romaneios?${params.toString()}`
}
