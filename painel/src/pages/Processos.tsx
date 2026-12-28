import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRight, Briefcase, Check, Plus, Upload, X } from 'lucide-react';
import { CardMonitoramento, ModalImportar } from './ProcessoDetalhe';
import { ProcessoAberto } from './ProcessoAberto';
import {
  clientesApi,
  equipeApi,
  ErroApi,
  processosApi,
  type Cliente,
  type MembroEquipe,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import { casosApi, type Caso } from '../lib/api-faturamento';

import { Avatar, Busca, Chips, dataBr, Grupo, Pagina, Pilula, Tabela, Topo, Vazio, type Coluna } from '../ui/kit';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onAtualizarResumo?: () => void;
  onAbrirCaso?: (casoId: number) => void;
  onLancarHoras?: (casoId: number, processoId?: number | null) => void;
}

type ColunaQuadroId = 'prazo' | 'novidades' | 'aguardando' | 'acompanhamento';

const COLUNAS_QUADRO: Array<{ id: ColunaQuadroId; titulo: string; descricao: string; tom?: 'urgente' | 'alerta' | 'ok' }> = [
  { id: 'prazo', titulo: 'Com prazo aberto', descricao: 'Tem prazo pendente', tom: 'urgente' },
  { id: 'novidades', titulo: 'Com novidades', descricao: 'Movimentações ou intimações novas', tom: 'alerta' },
  { id: 'aguardando', titulo: 'Sem andamento', descricao: 'Aguardando DataJud / DJEN' },
  { id: 'acompanhamento', titulo: 'Em acompanhamento', descricao: 'Andamentos em dia', tom: 'ok' },
];

function classificarColuna(p: ProcessoResumo): ColunaQuadroId {
  if (Number(p.prazos_abertos || 0) > 0) return 'prazo';
  if (Number(p.movimentacoes_novas || 0) > 0 || Number(p.intimacoes_novas || 0) > 0) return 'novidades';
  if (!p.ultimo_andamento) return 'aguardando';
  return 'acompanhamento';
}

const processoDaUrl = () => Number(new URLSearchParams(window.location.search).get('processo')) || null;

export function PaginaProcessos({ sessao, buscaGlobal, onAtualizarResumo, onAbrirCaso, onLancarHoras }: Props) {
  const [vista, setVista] = useState<'lista' | 'quadro'>('lista');
  const [aba, setAba] = useState<'todos' | 'novidades' | 'meus'>('todos');
  const [tribunalFiltro, setTribunalFiltro] = useState('todos');
  const [respFiltro, setRespFiltro] = useState('todos');
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [totalProcessos, setTotalProcessos] = useState(0);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);

  const [selecionados, setSelecionados] = useState<Set<number>>(() => new Set());
  const [respLote, setRespLote] = useState('');
  const [salvandoLote, setSalvandoLote] = useState(false);

  // processo aberto na tela detalhada (fica na URL: ?processo=ID)
  const [abertoId, setAbertoId] = useState<number | null>(processoDaUrl);
  const [carregando, setCarregando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Modal cadastrar CNJ
  const [modalNovo, setModalNovo] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null); // erro do cadastro aparece dentro do modal, não atrás dele
  const [numeroCnj, setNumeroCnj] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<'ativo' | 'passivo' | 'terceiro'>('ativo');
  const [anotacoes, setAnotacoes] = useState('');
  const [salvando, setSalvando] = useState(false);
  // caso (pasta de cobrança, #58): escolhido no cadastro entre os casos abertos do cliente; depois, pelo processo aberto
  const [casoNovo, setCasoNovo] = useState('');
  const [casosDoCliente, setCasosDoCliente] = useState<Caso[]>([]);

  useEffect(() => {
    setCasoNovo('');
    setCasosDoCliente([]);
    if (!clienteId) return;
    let vivo = true;
    casosApi.listar({ cliente: Number(clienteId), situacao: 'ativo' })
      .then((r) => { if (vivo) setCasosDoCliente(r.casos); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [clienteId]);

  const [modalImportar, setModalImportar] = useState(false);
  const [buscaLocal, setBuscaLocal] = useState('');
  const [versaoMonitor, setVersaoMonitor] = useState(0);
  const juridico = sessao.permissoes.juridico;
  const advogado = sessao.permissoes.advogado;

  function abrir(id: number | null) {
    setAbertoId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('processo', String(id)); else url.searchParams.delete('processo');
    window.history.replaceState(null, '', url);
  }

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [pr, cl] = await Promise.all([
        processosApi.listar(buscaGlobal, { porEquipe: true, limite: 500 }),
        clientesApi.listar('', 'ativos', 500).catch(() => ({ clientes: [] })),
      ]);
      setProcessos(pr.processos);
      setTotalProcessos(pr.total ?? pr.processos.length);
      setClientes(cl.clientes);
      setVersaoMonitor((v) => v + 1);
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar processos.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [buscaGlobal]);

  useEffect(() => {
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => {});
  }, []);

  // a lista se atualiza sozinha enquanto houver processo sendo consultado no DataJud
  useEffect(() => {
    if (abertoId || !processos.some((p) => p.monitoramento?.sincronizando)) return;
    const t = window.setTimeout(() => void carregar(), 4000);
    return () => window.clearTimeout(t);
  }, [processos, abertoId]);

  const tribunais = useMemo(() => {
    const s = new Set<string>();
    for (const p of processos) if (p.tribunal) s.add(p.tribunal.toUpperCase());
    return [...s].sort();
  }, [processos]);

  const filtrados = useMemo(() => {
    return processos.filter((p) => {
      if (aba === 'novidades' && !(Number(p.movimentacoes_novas || 0) > 0 || Number(p.intimacoes_novas || 0) > 0)) return false;
      if (aba === 'meus' && p.responsavel?.id !== sessao.usuario.id) return false;
      if (tribunalFiltro !== 'todos' && (p.tribunal || '').toUpperCase() !== tribunalFiltro) return false;
      if (respFiltro === 'eu' && p.responsavel?.id !== sessao.usuario.id) return false;
      if (respFiltro === 'sem' && p.responsavel !== null) return false;
      if (respFiltro !== 'todos' && respFiltro !== 'eu' && respFiltro !== 'sem' && String(p.responsavel?.id ?? '') !== respFiltro) return false;
      return true;
    });
  }, [processos, aba, tribunalFiltro, respFiltro, sessao.usuario.id]);

  async function atribuirResponsavelEmLote() {
    if (!selecionados.size) return;
    setSalvandoLote(true);
    setErro(null);
    setAviso(null);
    const respId = respLote ? Number(respLote) : null;
    let ok = 0;
    let falhas = 0;
    for (const id of selecionados) {
      try {
        await processosApi.atualizar(id, { responsavel_id: respId });
        ok++;
      } catch {
        falhas++;
      }
    }
    setSelecionados(new Set());
    setRespLote('');
    await carregar();
    setSalvandoLote(false);
    if (falhas > 0) setErro(`${ok} atualizado(s), ${falhas} falharam.`);
    else setAviso(`Responsável atualizado em ${ok} ${ok === 1 ? 'processo' : 'processos'}.`);
  }

  async function atribuirIndividual(processoId: number, valor: string) {
    setErro(null);
    try {
      await processosApi.atualizar(processoId, { responsavel_id: valor ? Number(valor) : null });
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível alterar o responsável.');
    }
  }

  async function cadastrarProcesso(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroModal(null);
    try {
      const res = await processosApi.criar({
        numero_cnj: numeroCnj,
        cliente_ids: clienteId ? [Number(clienteId)] : [],
        polo,
        anotacoes: anotacoes.trim() || undefined,
      });
      // o processo já existe: se a ligação ao caso falhar, avisa e deixa ligar depois pelo processo aberto
      let avisoCaso = '';
      if (casoNovo) {
        try {
          await casosApi.ligarProcesso(Number(casoNovo), res.processo.id);
        } catch (err) {
          avisoCaso = ` Não deu para ligar ao caso: ${err instanceof ErroApi ? err.message : 'erro desconhecido'}. Use “Ligar a caso” no processo.`;
        }
      }
      setModalNovo(false);
      setNumeroCnj('');
      setAnotacoes('');
      setCasoNovo('');
      if (res.aviso) setAviso(res.aviso + avisoCaso);
      else setAviso('Processo cadastrado! Consulta inicial ao DataJud disparada em segundo plano.' + avisoCaso);
      await carregar();
      abrir(res.processo.id);
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Número CNJ inválido ou erro ao cadastrar.');
    } finally {
      setSalvando(false);
    }
  }

  if (abertoId) {
    return (
      <ProcessoAberto
        key={abertoId}
        id={abertoId}
        sessao={sessao}
        clientes={clientes}
        onVoltar={() => { abrir(null); void carregar(); }}
        onArquivado={(msg) => { abrir(null); setAviso(msg); void carregar(); }}
        onAtualizarResumo={onAtualizarResumo}
        onAbrirCaso={onAbrirCaso}
        onLancarHoras={onLancarHoras}
      />
    );
  }

  const buscaT = buscaLocal.trim().toLowerCase();
  const lista = filtrados.filter((p) => !buscaT || `${p.numero_cnj} ${p.classe || ''} ${p.tribunal || ''} ${p.clientes.map((c) => c.nome).join(' ')}`.toLowerCase().includes(buscaT)
    || p.numero_cnj.replace(/\D/g, '').includes(buscaT.replace(/\D/g, '') || '§'));

  const todosSelecionados = lista.length > 0 && lista.every((p) => selecionados.has(p.id));
  function alternarSelecao(id: number) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function alternarTodos() {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (todosSelecionados) {
        for (const p of lista) next.delete(p.id);
      } else {
        for (const p of lista) next.add(p.id);
      }
      return next;
    });
  }

  const colProc: Coluna<ProcessoResumo>[] = [
    ...(advogado ? [{
      id: 'sel',
      titulo: (
        <input
          type="checkbox"
          aria-label="Selecionar todos os processos visíveis"
          checked={todosSelecionados}
          onChange={alternarTodos}
          disabled={!lista.length}
          className="cursor-pointer accent-[#1c2026]"
        />
      ),
      largura: 36,
      celula: (p: ProcessoResumo) => (
        <input
          type="checkbox"
          aria-label={`Selecionar ${p.numero_cnj}`}
          checked={selecionados.has(p.id)}
          onClick={(e) => e.stopPropagation()}
          onChange={() => alternarSelecao(p.id)}
          className="cursor-pointer accent-[#1c2026]"
        />
      ),
    }] : []),
    { id: 'cnj', titulo: 'Processo', celula: (p) => (
      <div className="min-w-0 max-w-[290px]">
        <b className="k-mono block font-medium">{p.numero_cnj}</b>
        <small className="block text-[12.5px] k-suave truncate">{[p.tribunal ? p.tribunal.toUpperCase() : null, p.classe, p.orgao_julgador].filter(Boolean).join(' · ') || 'aguardando DataJud'}</small>
      </div>
    ) },
    { id: 'cli', titulo: 'Cliente', celula: (p) => (p.clientes[0]
      ? <div className="k-celula-nome"><Avatar nome={p.clientes[0].nome} tamanho={28} /><span className="truncate max-w-[150px]">{p.clientes[0].nome}{p.clientes.length > 1 ? ` +${p.clientes.length - 1}` : ''}</span></div>
      : <span className="k-suave">—</span>) },
    { id: 'and', titulo: 'Último andamento', celula: (p) => (p.ultimo_andamento
      ? <div className="min-w-0 max-w-[210px]"><span className="block truncate text-[13px]">{p.ultimo_andamento.nome}</span><small className="k-suave text-[12px]">{dataBr(p.ultimo_andamento.data)}</small></div>
      : <span className="k-suave text-[13px]">{p.monitoramento?.sincronizando ? 'consultando…' : '—'}</span>) },
    { id: 'nov', titulo: 'Novidades', classe: 'k-num', celula: (p) => (Number(p.movimentacoes_novas || 0) ? <Pilula>{Number(p.movimentacoes_novas)} {Number(p.movimentacoes_novas) === 1 ? 'nova' : 'novas'}</Pilula> : <span className="k-suave">—</span>) },
    { id: 'prz', titulo: 'Prazos', classe: 'k-num', celula: (p) => Number(p.prazos_abertos || 0) || <span className="k-suave">0</span> },
    { id: 'resp', titulo: 'Resp.', celula: (p) => (p.responsavel ? <Avatar nome={p.responsavel.nome} tamanho={28} /> : <span className="k-suave">—</span>) },
    { id: 'abrir', titulo: '', classe: 'k-acao', celula: () => <ArrowRight className="w-4 h-4 k-suave" /> },
  ];

  const agrupadoQuadro = useMemo(() => {
    const mapa: Record<ColunaQuadroId, ProcessoResumo[]> = {
      prazo: [],
      novidades: [],
      aguardando: [],
      acompanhamento: [],
    };
    for (const p of lista) mapa[classificarColuna(p)].push(p);
    return mapa;
  }, [lista]);

  return (
    <Pagina>
      <Topo
        titulo="Processos"
        lado={totalProcessos > processos.length ? <Pilula tom="alerta">{`Mostrando ${processos.length} de ${totalProcessos}`}</Pilula> : undefined}
        acoes={<>
          <nav className="k-abas" aria-label="Como ver">
            <button type="button" data-ativo={vista === 'lista'} onClick={() => setVista('lista')}>Lista</button>
            <button type="button" data-ativo={vista === 'quadro'} onClick={() => setVista('quadro')}>Quadro</button>
          </nav>
          {advogado && <button type="button" className="sl-btn-claro" onClick={() => setModalImportar(true)}><Upload className="w-4 h-4" /> Importar vários</button>}
          {advogado && <button type="button" className="sl-btn-escuro" onClick={() => { setErroModal(null); setModalNovo(true); }}><Plus className="w-4 h-4" /> Cadastrar processo</button>}
        </>}
      />

      {aviso && <div className="k-aviso" data-tom="ok"><Check className="w-4 h-4 mt-0.5" />{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      {advogado && vista === 'lista' && selecionados.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-[#1c2026] px-4 py-2.5 text-sm text-white">
          <span>{selecionados.size} {selecionados.size === 1 ? 'processo selecionado' : 'processos selecionados'}</span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={respLote}
              onChange={(e) => setRespLote(e.target.value)}
              aria-label="Novo responsável"
              className="rounded-full bg-white text-[#1c2026] px-3 py-1 text-xs"
            >
              <option value="">Sem responsável</option>
              {equipe.map((m) => <option key={m.id} value={String(m.id)}>{m.nome}</option>)}
            </select>
            <button type="button" disabled={salvandoLote} onClick={() => void atribuirResponsavelEmLote()} className="rounded-full bg-white text-[#1c2026] font-medium px-3.5 py-1 text-xs cursor-pointer disabled:opacity-50">
              {salvandoLote ? 'Atribuindo…' : 'Atribuir responsável'}
            </button>
            <button type="button" onClick={() => setSelecionados(new Set())} className="rounded-full bg-white/15 hover:bg-white/25 px-3 py-1 text-xs cursor-pointer">
              Limpar
            </button>
          </div>
        </div>
      )}

      <Grupo pasta icone={Briefcase} titulo="Processos" meio={<Busca valor={buscaLocal} onChange={setBuscaLocal} placeholder="Número, classe, tribunal ou cliente" autoFocus />} extra={<>
        {tribunais.length > 1 && (
          <select className="k-select" value={tribunalFiltro} onChange={(e) => setTribunalFiltro(e.target.value)} aria-label="Tribunal">
            <option value="todos">Todos os tribunais</option>
            {tribunais.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <select className="k-select" value={respFiltro} onChange={(e) => setRespFiltro(e.target.value)} aria-label="Responsável">
          <option value="todos">Qualquer responsável</option>
          <option value="eu">Meus</option>
          <option value="sem">Sem responsável</option>
          {equipe.map((m) => <option key={m.id} value={String(m.id)}>{m.nome}</option>)}
        </select>
        <Chips valor={aba} onChange={setAba} opcoes={[
          { id: 'todos', rotulo: 'Todos', qtd: processos.length },
          { id: 'novidades', rotulo: 'Com novidades', qtd: processos.filter((p) => Number(p.movimentacoes_novas || 0) > 0 || Number(p.intimacoes_novas || 0) > 0).length },
          { id: 'meus', rotulo: 'Meus', qtd: processos.filter((p) => p.responsavel?.id === sessao.usuario.id).length },
        ]} />
      </>}>
        {carregando && !processos.length ? (
          <div className="k-tabela-caixa"><div className="k-vazio">Carregando processos…</div></div>
        ) : vista === 'lista' ? (
          <Tabela colunas={colProc} linhas={lista} chave={(p) => p.id} onLinha={(p) => abrir(p.id)} reiniciarCom={`${aba}|${buscaLocal}|${tribunalFiltro}|${respFiltro}`} rotulo="processos" porPagina={15}
            vazio={<Vazio icone={Briefcase} titulo="Nenhum processo aqui">Cadastre pelo número CNJ: o Rito descobre o tribunal e acompanha o DataJud.</Vazio>} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 p-3">
            {COLUNAS_QUADRO.map((col) => {
              const cards = agrupadoQuadro[col.id];
              return (
                <section key={col.id} className="rounded-2xl bg-[#f6f5f2] border border-black/[0.06] p-3 flex flex-col gap-2.5 min-h-[220px]">
                  <header className="flex items-center justify-between gap-2 px-1">
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-[#1c2026]">{col.titulo}</h3>
                      <p className="text-[11px] text-neutral-500 truncate">{col.descricao}</p>
                    </div>
                    <Pilula tom={cards.length ? col.tom : undefined} semPonto>{cards.length}</Pilula>
                  </header>

                  <div className="flex flex-col gap-2 max-h-[62vh] overflow-y-auto pr-0.5">
                    {cards.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-black/10 px-3 py-6 text-center text-[11px] text-neutral-400">
                        Nenhum processo
                      </div>
                    ) : cards.map((p) => (
                      <article
                        key={p.id}
                        onClick={() => abrir(p.id)}
                        className="rounded-xl bg-white border border-black/[0.07] p-3 space-y-2 hover:border-black/20 transition cursor-pointer shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <b className="k-mono text-[11.5px] font-medium text-[#1c2026] leading-tight">{p.numero_cnj}</b>
                          {p.tribunal && <span className="rounded-full bg-[#f6f5f2] px-2 py-0.5 text-[10px] font-semibold text-neutral-600 shrink-0">{p.tribunal.toUpperCase()}</span>}
                        </div>

                        {p.clientes[0] && (
                          <div className="flex items-center gap-1.5 text-[11.5px] text-neutral-700 truncate">
                            <Avatar nome={p.clientes[0].nome} tamanho={18} />
                            <span className="truncate">{p.clientes[0].nome}{p.clientes.length > 1 ? ` +${p.clientes.length - 1}` : ''}</span>
                          </div>
                        )}

                        {p.ultimo_andamento && (
                          <div className="text-[11px] text-neutral-500 truncate">
                            {dataBr(p.ultimo_andamento.data)} · {p.ultimo_andamento.nome}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-black/[0.05]">
                          <div className="flex flex-wrap gap-1">
                            {Number(p.prazos_abertos || 0) > 0 && <Pilula tom="urgente" semPonto>{Number(p.prazos_abertos)} prazo{Number(p.prazos_abertos) === 1 ? '' : 's'}</Pilula>}
                            {Number(p.movimentacoes_novas || 0) > 0 && <Pilula tom="alerta" semPonto>{Number(p.movimentacoes_novas)} nova{Number(p.movimentacoes_novas) === 1 ? '' : 's'}</Pilula>}
                          </div>
                          {advogado ? (
                            <select
                              value={p.responsavel?.id ? String(p.responsavel.id) : ''}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => void atribuirIndividual(p.id, e.target.value)}
                              aria-label={`Responsável de ${p.numero_cnj}`}
                              className="max-w-[110px] truncate rounded-lg bg-[#f6f5f2] px-1.5 py-0.5 text-[10.5px] text-neutral-700 border border-black/[0.06]"
                            >
                              <option value="">Sem resp.</option>
                              {equipe.map((m) => <option key={m.id} value={String(m.id)}>{m.nome.split(' ')[0]}</option>)}
                            </select>
                          ) : p.responsavel ? (
                            <Avatar nome={p.responsavel.nome} tamanho={20} />
                          ) : null}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </Grupo>

      {juridico && <div className="k-embutido"><CardMonitoramento atualizarEm={versaoMonitor} /></div>}

      {modalImportar && (
        <ModalImportar onFechar={() => setModalImportar(false)} onImportado={() => void carregar()} />
      )}

      {/* Modal: Cadastrar processo CNJ */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Cadastrar processo pelo CNJ</h3>
              <button
                type="button"
                onClick={() => { setModalNovo(false); setErroModal(null); }}
                className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {erroModal && (
              <div role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{erroModal}</span>
              </div>
            )}
            <form onSubmit={cadastrarProcesso} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Número CNJ (validação automática de dígito verificador)
                </label>
                <input
                  required
                  value={numeroCnj}
                  onChange={(e) => setNumeroCnj(e.target.value)}
                  placeholder="0000000-00.0000.8.26.0100"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 font-mono text-sm focus:outline-none focus:bg-white focus:border-black/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente</label>
                  <select
                    value={clienteId}
                    onChange={(e) => setClienteId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Vincular depois</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Polo do cliente</label>
                  <select
                    value={polo}
                    onChange={(e) => setPolo(e.target.value as 'ativo' | 'passivo' | 'terceiro')}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="ativo">Polo ativo (autor)</option>
                    <option value="passivo">Polo passivo (réu)</option>
                    <option value="terceiro">Terceiro</option>
                  </select>
                </div>
              </div>

              {clienteId && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Caso (pasta de cobrança)</label>
                  {casosDoCliente.length ? (
                    <select
                      value={casoNovo}
                      onChange={(e) => setCasoNovo(e.target.value)}
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                    >
                      <option value="">Ligar depois</option>
                      {casosDoCliente.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.codigo ? `${k.codigo} · ` : ''}{k.titulo}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[11px] text-neutral-500">Este cliente ainda não tem caso aberto. Crie em Clientes › ficha do cliente › Casos e ligue o processo depois.</p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Observações / parte contrária (opcional)
                </label>
                <textarea
                  rows={3}
                  value={anotacoes}
                  onChange={(e) => setAnotacoes(e.target.value)}
                  placeholder="Área, resumo do caso ou parte contrária..."
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-black/30"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalNovo(false)}
                  className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="rounded-full bg-[#1c2026] hover:bg-black text-white px-5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                >
                  {salvando ? 'Validando...' : 'Cadastrar e monitorar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Pagina>
  );
}
