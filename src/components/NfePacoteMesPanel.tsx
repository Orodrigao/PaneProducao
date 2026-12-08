'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { carregarPacoteResumo, dataBrasilia, gerarPacoteMes, mesAtualBrasilia, mesPadraoPacote,
  montarZipPacote, nomesPacote, type PacoteResumo } from '@/lib/nfePacoteMes'

export default function NfePacoteMesPanel({ refreshKey }: { refreshKey: unknown }) {
  const [mes, setMes] = useState(() => mesPadraoPacote())
  const [resumo, setResumo] = useState<PacoteResumo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [gerando, setGerando] = useState<string | null>(null)
  const [pronto, setPronto] = useState<string | null>(null)
  const ocupado = useRef(false)
  const ativo = useRef(true)
  const request = useRef(0)
  useEffect(() => {
    ativo.current = true
    return () => { ativo.current = false }
  }, [])
  const reload = useCallback(async () => {
    const atual = ++request.current
    setLoading(true)
    setError(null)
    try {
      const next = await carregarPacoteResumo(mes)
      if (atual === request.current) setResumo(next)
    } catch (err) {
      if (atual === request.current) setError(err instanceof Error ? err.message : 'Não foi possível carregar o mês.')
    } finally { if (atual === request.current) setLoading(false) }
  }, [mes])
  // Trocar o mês apaga o resultado anterior; recarregar a caixa só atualiza o resumo.
  useEffect(() => {
    setResumo(null)
    setPronto(null)
  }, [mes])
  useEffect(() => {
    void reload()
    return () => { request.current += 1 }
  }, [reload, refreshKey])

  async function baixar(cnpj: string) {
    if (ocupado.current) return
    ocupado.current = true
    setGerando(cnpj)
    setError(null)
    setPronto(null)
    try {
      const pacote = await gerarPacoteMes(cnpj, mes)
      if (!ativo.current) return
      const bytes = await montarZipPacote(pacote)
      if (!ativo.current) return
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
      const link = document.createElement('a')
      link.href = url
      link.download = nomesPacote(pacote).zip
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Dá tempo para o navegador iniciar a leitura antes de liberar o objeto.
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setPronto(`Pacote da ${pacote.sigla} gerado, geração ${pacote.geracao}. Envie o arquivo baixado para a contadora.`)
      await reload()
    } catch (err) {
      setError((err instanceof Error ? err.message : 'Não foi possível gerar o pacote.') +
        ' Se a geração já foi registrada, a próxima terá outro número. Você pode gerar de novo.')
    } finally {
      ocupado.current = false
      setGerando(null)
    }
  }

  return <section className="ps-card" aria-label="Pacote do mês para a contadora" style={{ marginTop: 14 }}>
    <h2 style={{ fontSize: 18, margin: '0 0 8px' }}>Pacote do mês para a contadora</h2>
    <p>O pacote traz as NF-e emitidas no mês pelo horário de Brasília. Não traz XML de eventos (cancelamento, carta de correção). Notas sem XML aparecem na lista com o motivo.</p>
    <label style={{ display: 'block' }}>Mês de emissão (Brasília)
      <input className="ps-input" type="month" value={mes} max={mesAtualBrasilia()} disabled={gerando !== null}
        onChange={event => { if (event.target.value) setMes(event.target.value) }} />
    </label>
    {loading && <p role="status">Carregando o resumo do mês…</p>}
    {gerando && <p role="status">Gerando o pacote e conferindo os XML. Aguarde terminar para baixar outro pacote.</p>}
    {pronto && <p role="status">{pronto}</p>}
    {error && <div role="alert"><p>{error}</p><button className="ps-btn ghost sm" disabled={gerando !== null} onClick={() => void reload()}>Tentar de novo</button></div>}
    {!loading && resumo?.empresas.length === 0 && <p>Nenhuma nota com emissão neste mês.</p>}
    {resumo && <>
      {resumo.avisos.sem_data > 0 && <p role="status">{resumo.avisos.sem_data} notas sem data de emissão não entram em mês nenhum.</p>}
      {resumo.avisos.meses_alterados.map(aviso => <p key={aviso.sigla + aviso.mes} role="status">
        {aviso.sigla}: {aviso.mes.slice(0, 7)} mudou depois do pacote gerado em {dataBrasilia(aviso.gerado_em)} ({aviso.mudaram} notas).
      </p>)}
      {resumo.empresas.map(empresa => {
        const ultima = empresa.geracoes[0]
        return <article key={empresa.cnpj} className="ps-card" style={{ marginTop: 10 }}>
          <b>{empresa.sigla}: {empresa.com_xml} com XML, {empresa.sem_xml} sem XML</b>
          <p>{[empresa.canceladas ? empresa.canceladas + ' canceladas' : '', empresa.denegadas ? empresa.denegadas + ' denegadas' : '',
            empresa.sem_pagamento ? empresa.sem_pagamento + ' sem pagamento' : ''].filter(Boolean).join(', ')}</p>
          {!empresa.robo_ligado && <p>{empresa.sigla}: busca automática não confirmada (robô sem acesso ou sem resultado registrado). O pacote traz os XML já guardados no ERP; confira na lista se falta alguma nota.</p>}
          {ultima && <p>Último pacote gerado em {dataBrasilia(ultima.gerado_em)} por {ultima.gerado_por} (geração {ultima.numero}).</p>}
          {ultima && <p>{empresa.mudaram} notas mudaram desde o último pacote.</p>}
          <button className="ps-btn primary" disabled={gerando !== null || loading} onClick={() => void baixar(empresa.cnpj)}>
            {gerando === empresa.cnpj ? 'Gerando…' : 'Baixar pacote da ' + empresa.sigla}
          </button>
        </article>
      })}
    </>}
  </section>
}
