// PRA FAZER — prazos abertos, tarefas pendentes, intimações novas e petições a protocolar numa lista só.
// O calendário de prazos é outra forma de ver a mesma coisa (botão Lista | Calendário).
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  CheckSquare,
  Gavel,
  ListChecks,
  Plus,
  Send,
  X,
} from 'lucide-react';
import {
  clientesApi,
  equipeApi,
  ErroApi,
  prazosApi,
  processosApi,
  type Cliente,
  type MembroEquipe,
  type Prazo,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import { tarefasApi, type Tarefa } from '../lib/api-agenda';
import { intimacoesApi, type IntimacaoResumo } from '../lib/api-intimacoes';
import { peticoesApi, type Peticao } from '../lib/api-peticoes';
import { diffDiasIso, hojeIso, somarDiasIso } from '../lib/format';
import { Busca, Chips, dataBr, Grupo, Pagina, Pilula, Tabela, Topo, Vazio, type Coluna } from '../ui/kit';
import { PaginaPrazos } from './Prazos';

type Tipo = 'prazo' | 'tarefa' | 'intimacao' | 'peticao';
type FiltroTipo = 'tudo' | 'atrasados' | Tipo;

interface Item {
  chave: string;
  tipo: Tipo;
  id: number;
  processo_id: number | null;
  cliente_id: number | null;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  atrasado: boolean;
  data: string;
  titulo: string;
  descricao: string | null;
  sub: string;
  situacao: { rotulo: string; tom?: 'urgente' | 'alerta' | 'ok' };
  ordem: string;
}

const ir = (secao: string) => window.dispatchEvent(new CustomEvent('rito:ir', { detail: secao }));
/** abre o processo na tela de Processos (?processo=ID) */
function abrirProcesso(id: number) {
  const url = new URL(window.location.href);
  url.searchParams.set('processo', String(id));
  window.history.replaceState(null, '', url);
  ir('processos');
}

export function PaginaPraFazer({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo?: () => void }) {
  const advogado = sessao.permissoes.advogado;
  const [vista, setVista] = useState<'lista' | 'calendario'>('lista');
  const [filtro, setFiltro] = useState<FiltroTipo>('tudo');
  const [respFiltro, setRespFiltro] = useState<string>('todos');
  const [busca, setBusca] = useState('');

  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [tarefas, setTarefas] = useState<Tarefa[]>([]);
  const [intimacoes, setIntimacoes] = useState<IntimacaoResumo[]>([]);
  const [peticoes, setPeticoes] = useState<Peticao[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);

  const [selecionados, setSelecionados] = useState<Set<string>>(() => new Set());
  const [processandoLote, setProcessandoLote] = useState(false);

  const [detalhe, setDetalhe] = useState<Item | null>(null);
  const [adiarData, setAdiarData] = useState('');
  const [adiarMotivo, setAdiarMotivo] = useState('');
  const [salvandoDetalhe, setSalvandoDetalhe] = useState(false);

  const [modalNovo, setModalNovo] = useState<'tarefa' | 'prazo' | null>(null);
  const [novoTitulo, setNovoTitulo] = useState('');
  const [novoDesc, setNovoDesc] = useState('');
  const [novoVenc, setNovoVenc] = useState('');
  const [novoProc, setNovoProc] = useState('');
  const [novoCli, setNovoCli] = useState('');
  const [novoResp, setNovoResp] = useState('');
  const [salvandoNovo, setSalvandoNovo] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null);

  const [carregando, setCarregando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    const [z, tr, i, t] = await Promise.all([
      prazosApi.listar('aberto', undefined, { porEquipe: true }).then((r) => r.prazos).catch(() => []),
      tarefasApi.listar('aberta').then((r) => r.tarefas).catch(() => []),
      intimacoesApi.listar({ novas: true, limite: 500 }).then((r) => r.intimacoes.filter((x) => !x.cancelada)).catch(() => []),
      peticoesApi.fila().then((r) => r.peticoes.filter((x) => x.situacao !== 'protocolada')).catch(() => []),
    ]);
    setPrazos(z);
    setTarefas(tr);
    setIntimacoes(i);
    setPeticoes(t);
    setCarregando(false);
  }

  useEffect(() => {
    void carregar();
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => {});
    processosApi.listar('', { limite: 500 }).then((r) => setProcessos(r.processos)).catch(() => {});
    clientesApi.listar('', 'ativos', 500).then((r) => setClientes(r.clientes)).catch(() => {});
  }, []);

  function abrirModalNovo(tipo: 'tarefa' | 'prazo') {
    setModalNovo(tipo);
    setNovoTitulo('');
    setNovoDesc('');
    setNovoVenc('');
    setNovoProc('');
    setNovoCli('');
    setNovoResp(String(sessao.usuario.id));
    setErroModal(null);
  }

  async function salvarNovo(e: FormEvent) {
    e.preventDefault();
    if (!modalNovo) return;
    setSalvandoNovo(true);
    setErroModal(null);
    try {
      const respId = novoResp ? Number(novoResp) : undefined;
      const procId = novoProc ? Number(novoProc) : undefined;
      const cliId = novoCli ? Number(novoCli) : undefined;
      if (modalNovo === 'tarefa') {
        await tarefasApi.criar({
          titulo: novoTitulo.trim(),
          descricao: novoDesc.trim() || null,
          vencimento: novoVenc || null,
          responsavel_id: respId ?? null,
          processo_id: procId ?? null,
          cliente_id: cliId ?? null,
        });
        setAviso('Tarefa criada.');
      } else {
        if (!novoVenc) {
          setErroModal('Informe a data de vencimento do prazo.');
          setSalvandoNovo(false);
          return;
        }
        await prazosApi.criar({
          descricao: novoTitulo.trim(),
          vencimento: novoVenc,
          processo_id: procId,
          cliente_id: cliId,
          responsavel_id: respId,
        });
        setAviso('Prazo criado.');
      }
      setModalNovo(null);
      await carregar();
      onAtualizarResumo?.();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Não foi possível salvar.');
    } finally {
      setSalvandoNovo(false);
    }
  }

  async function cumprir(id: number) {
    setErro(null);
    setAviso(null);
    try {
      await prazosApi.cumprir(id);
      setSelecionados((s) => { const n = new Set(s); n.delete(`prazo-${id}`); return n; });
      if (detalhe?.chave === `prazo-${id}`) setDetalhe(null);
      await carregar();
      onAtualizarResumo?.();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível cumprir o prazo.');
    }
  }

  async function concluirTarefa(id: number) {
    setErro(null);
    setAviso(null);
    try {
      await tarefasApi.acao(id, 'concluir');
      setSelecionados((s) => { const n = new Set(s); n.delete(`tar-${id}`); return n; });
      if (detalhe?.chave === `tar-${id}`) setDetalhe(null);
      await carregar();
      onAtualizarResumo?.();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível concluir a tarefa.');
    }
  }

  async function marcarLida(id: number) {
    setErro(null);
    setAviso(null);
    try {
      await intimacoesApi.marcarLida(id);
      setSelecionados((s) => { const n = new Set(s); n.delete(`int-${id}`); return n; });
      if (detalhe?.chave === `int-${id}`) setDetalhe(null);
      await carregar();
      onAtualizarResumo?.();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível marcar como lida.');
    }
  }

  async function adiarPrazo(e: FormEvent) {
    e.preventDefault();
    if (!detalhe || detalhe.tipo !== 'prazo') return;
    setSalvandoDetalhe(true);
    setErro(null);
    try {
      await prazosApi.adiar(detalhe.id, adiarData, adiarMotivo.trim());
      setAviso('Prazo adiado.');
      setDetalhe(null);
      setAdiarData('');
      setAdiarMotivo('');
      await carregar();
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível adiar o prazo.');
    } finally {
      setSalvandoDetalhe(false);
    }
  }

  const hoje = hojeIso();
  const em7 = somarDiasIso(hoje, 7);

  const itens: Item[] = useMemo(() => {
    const lista: Item[] = [
      ...prazos.map((z): Item => {
        const atrasado = z.vencimento < hoje;
        const d = diffDiasIso(z.vencimento);
        return {
          chave: `prazo-${z.id}`,
          tipo: 'prazo',
          id: z.id,
          processo_id: z.processo_id,
          cliente_id: z.cliente_id,
          responsavel_id: z.responsavel_id,
          responsavel_nome: z.responsavel_nome ?? null,
          atrasado,
          data: z.vencimento,
          ordem: z.vencimento,
          titulo: z.descricao,
          descricao: null,
          sub: [z.numero_cnj, z.cliente_nome, z.responsavel_nome].filter(Boolean).join(' · '),
          situacao: atrasado
            ? { rotulo: `Atrasado ${-d}d`, tom: 'urgente' }
            : z.vencimento <= em7
              ? { rotulo: d === 0 ? 'Vence hoje' : d === 1 ? 'Amanhã' : `Em ${d} dias`, tom: 'alerta' }
              : { rotulo: `Em ${d} dias` },
        };
      }),
      ...tarefas.map((tr): Item => {
        const venc = tr.vencimento || '';
        const d = venc ? diffDiasIso(venc) : null;
        const atrasado = Boolean(venc && venc < hoje);
        return {
          chave: `tar-${tr.id}`,
          tipo: 'tarefa',
          id: tr.id,
          processo_id: tr.processo_id,
          cliente_id: tr.cliente_id,
          responsavel_id: tr.responsavel_id,
          responsavel_nome: tr.responsavel_nome ?? null,
          atrasado,
          data: venc,
          ordem: venc || '9999-12-31',
          titulo: tr.titulo,
          descricao: tr.descricao,
          sub: [tr.numero_cnj, tr.cliente_nome, tr.responsavel_nome].filter(Boolean).join(' · '),
          situacao: !venc
            ? { rotulo: 'Sem data' }
            : atrasado
              ? { rotulo: `Atrasada ${-d!}d`, tom: 'urgente' }
              : venc <= em7
                ? { rotulo: d === 0 ? 'Vence hoje' : d === 1 ? 'Amanhã' : `Em ${d} dias`, tom: 'alerta' }
                : { rotulo: `Em ${d} dias` },
        };
      }),
      ...intimacoes.map((i): Item => ({
        chave: `int-${i.id}`,
        tipo: 'intimacao',
        id: i.id,
        processo_id: i.processo_id,
        cliente_id: null,
        responsavel_id: null,
        responsavel_nome: null,
        atrasado: false,
        data: (i.data_disponibilizacao || '').slice(0, 10),
        ordem: (i.data_disponibilizacao || '').slice(0, 10),
        titulo: i.resumo || i.tipo_comunicacao || 'Intimação',
        descricao: i.resumo || null,
        sub: [i.numero_cnj, i.sigla_tribunal, i.nome_orgao].filter(Boolean).join(' · '),
        situacao: { rotulo: i.tem_prazo ? 'Nova · com prazo' : 'Nova', tom: i.tem_prazo ? 'urgente' : undefined },
      })),
      ...peticoes.map((t): Item => ({
        chave: `pet-${t.id}`,
        tipo: 'peticao',
        id: t.id,
        processo_id: t.processo_id,
        cliente_id: null,
        responsavel_id: null,
        responsavel_nome: null,
        atrasado: false,
        data: (t.enviado_em || t.criado_em || '').slice(0, 10),
        ordem: t.prazo?.vencimento || (t.criado_em || '').slice(0, 10),
        titulo: t.titulo,
        descricao: t.mensagem || null,
        sub: [t.numero_cnj, t.tribunal?.toUpperCase(), t.mensagem].filter(Boolean).join(' · '),
        situacao: t.situacao === 'recusada'
          ? { rotulo: 'Recusada', tom: 'urgente' }
          : t.situacao === 'incerta'
            ? { rotulo: 'Conferir no PJe', tom: 'alerta' }
            : { rotulo: 'A protocolar' },
      })),
    ];
    return lista.sort((x, y) => x.ordem.localeCompare(y.ordem));
  }, [prazos, tarefas, intimacoes, peticoes, hoje, em7]);

  const termo = busca.trim().toLowerCase();
  const visiveis = useMemo(() => {
    return itens.filter((f) => {
      if (filtro === 'atrasados' && !f.atrasado) return false;
      if (filtro !== 'tudo' && filtro !== 'atrasados' && f.tipo !== filtro) return false;
      if (respFiltro === 'eu' && f.responsavel_id !== sessao.usuario.id) return false;
      if (respFiltro === 'sem' && f.responsavel_id !== null) return false;
      if (respFiltro !== 'todos' && respFiltro !== 'eu' && respFiltro !== 'sem' && String(f.responsavel_id ?? '') !== respFiltro) return false;
      if (termo && !`${f.titulo} ${f.sub}`.toLowerCase().includes(termo)) return false;
      return true;
    });
  }, [itens, filtro, respFiltro, termo, sessao.usuario.id]);

  const atrasadosCount = itens.filter((f) => f.atrasado).length;
  const prazosAtrasados = prazos.filter((z) => z.vencimento < hoje).length;

  const selecionaveis = visiveis.filter((f) => f.tipo === 'tarefa' || f.tipo === 'intimacao' || (f.tipo === 'prazo' && advogado));
  const todosSelecionados = selecionaveis.length > 0 && selecionaveis.every((f) => selecionados.has(f.chave));

  function alternarSelecao(chave: string) {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(chave)) next.delete(chave);
      else next.add(chave);
      return next;
    });
  }

  function alternarTodosVisiveis() {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (todosSelecionados) {
        for (const f of selecionaveis) next.delete(f.chave);
      } else {
        for (const f of selecionaveis) next.add(f.chave);
      }
      return next;
    });
  }

  async function executarLote() {
    const escolhidos = itens.filter((f) => selecionados.has(f.chave));
    if (!escolhidos.length) return;
    setProcessandoLote(true);
    setErro(null);
    setAviso(null);
    let ok = 0;
    let falhas = 0;
    const idsInt = escolhidos.filter((f) => f.tipo === 'intimacao').map((f) => f.id);
    if (idsInt.length) {
      try {
        const r = await intimacoesApi.marcarLidas(idsInt);
        ok += r.marcadas;
      } catch {
        falhas += idsInt.length;
      }
    }
    for (const f of escolhidos) {
      if (f.tipo === 'prazo' && advogado) {
        try { await prazosApi.cumprir(f.id); ok++; } catch { falhas++; }
      } else if (f.tipo === 'tarefa') {
        try { await tarefasApi.acao(f.id, 'concluir'); ok++; } catch { falhas++; }
      }
    }
    setSelecionados(new Set());
    await carregar();
    onAtualizarResumo?.();
    setProcessandoLote(false);
    if (falhas > 0) setErro(`${ok} concluído(s), ${falhas} falharam.`);
    else setAviso(`${ok} ${ok === 1 ? 'item concluído' : 'itens concluídos'}.`);
  }

  const colunas: Coluna<Item>[] = [
    {
      id: 'sel',
      titulo: (
        <input
          type="checkbox"
          aria-label="Selecionar todos os itens visíveis"
          checked={todosSelecionados}
          onChange={alternarTodosVisiveis}
          disabled={!selecionaveis.length}
          className="cursor-pointer accent-[#1c2026]"
        />
      ),
      largura: 36,
      celula: (f) => {
        const pode = f.tipo === 'tarefa' || f.tipo === 'intimacao' || (f.tipo === 'prazo' && advogado);
        return (
          <input
            type="checkbox"
            aria-label={`Selecionar ${f.titulo}`}
            checked={selecionados.has(f.chave)}
            disabled={!pode}
            onClick={(e) => e.stopPropagation()}
            onChange={() => alternarSelecao(f.chave)}
            className="cursor-pointer accent-[#1c2026] disabled:opacity-30"
          />
        );
      },
    },
    { id: 'quando', titulo: 'Quando', largura: 130, celula: (f) => <Pilula tom={f.situacao.tom}>{f.situacao.rotulo}</Pilula> },
    {
      id: 'item',
      titulo: 'O que fazer',
      celula: (f) => {
        const I = f.tipo === 'prazo' ? CalendarClock : f.tipo === 'tarefa' ? CheckSquare : f.tipo === 'intimacao' ? Gavel : Send;
        return (
          <div className="k-celula-nome">
            <I className="w-4 h-4 shrink-0 k-suave" strokeWidth={1.7} />
            <div className="min-w-0 max-w-[520px]">
              <b>{f.titulo}</b>
              <small>{f.sub || '—'}</small>
            </div>
          </div>
        );
      },
    },
    { id: 'data', titulo: 'Data', celula: (f) => <span className="tabular-nums k-suave">{dataBr(f.data)}</span> },
    {
      id: 'acao',
      titulo: '',
      classe: 'k-acao',
      celula: (f) => (
        <div className="flex gap-1.5 justify-end" onClick={(e) => e.stopPropagation()}>
          {f.tipo === 'prazo' && advogado && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void cumprir(f.id)}><Check className="w-3.5 h-3.5" /> Cumprir</button>}
          {f.tipo === 'tarefa' && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void concluirTarefa(f.id)}><Check className="w-3.5 h-3.5" /> Concluir</button>}
          {f.tipo === 'intimacao' && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void marcarLida(f.id)}><Check className="w-3.5 h-3.5" /> Lida</button>}
          {f.processo_id
            ? <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => abrirProcesso(f.processo_id!)}>Processo <ArrowRight className="w-3.5 h-3.5" /></button>
            : <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => ir(f.tipo === 'tarefa' ? 'agenda' : f.tipo === 'intimacao' ? 'intimacoes' : 'pecas')}>Ver <ArrowRight className="w-3.5 h-3.5" /></button>}
        </div>
      ),
    },
  ];

  return (
    <Pagina>
      <Topo
        titulo="Pra fazer"
        lado={prazosAtrasados > 0 ? <Pilula tom="urgente">{prazosAtrasados === 1 ? '1 prazo atrasado' : `${prazosAtrasados} prazos atrasados`}</Pilula> : undefined}
        acoes={<>
          <button type="button" className="sl-btn-claro" onClick={() => abrirModalNovo('tarefa')}><Plus className="w-4 h-4" /> Nova tarefa</button>
          {advogado && <button type="button" className="sl-btn-escuro" onClick={() => abrirModalNovo('prazo')}><Plus className="w-4 h-4" /> Novo prazo</button>}
          <nav className="k-abas" aria-label="Como ver">
            <button type="button" data-ativo={vista === 'lista'} onClick={() => setVista('lista')}>Lista</button>
            <button type="button" data-ativo={vista === 'calendario'} onClick={() => setVista('calendario')}>Calendário</button>
          </nav>
        </>}
      />
      {aviso && <div className="k-aviso" data-tom="ok"><Check className="w-4 h-4 mt-0.5" />{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      {vista === 'calendario' ? (
        <PaginaPrazos sessao={sessao} buscaGlobal="" onAtualizarResumo={() => { void carregar(); onAtualizarResumo?.(); }} embutida />
      ) : (
        <>
          {selecionados.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-[#1c2026] px-4 py-2.5 text-sm text-white">
              <span>{selecionados.size} {selecionados.size === 1 ? 'item selecionado' : 'itens selecionados'}</span>
              <div className="flex items-center gap-2">
                <button type="button" className="rounded-full bg-white/15 hover:bg-white/25 px-3 py-1 text-xs cursor-pointer" onClick={() => setSelecionados(new Set())}>Limpar</button>
                <button type="button" disabled={processandoLote} className="rounded-full bg-white text-[#1c2026] font-medium px-3.5 py-1 text-xs cursor-pointer disabled:opacity-50" onClick={() => void executarLote()}>
                  {processandoLote ? 'Concluindo…' : 'Concluir / cumprir selecionados'}
                </button>
              </div>
            </div>
          )}

          <Grupo
            pasta
            icone={ListChecks}
            titulo="O que fazer"
            meio={<Busca valor={busca} onChange={setBusca} placeholder="Processo, cliente ou assunto" />}
            extra={<>
              <select className="k-select" value={respFiltro} onChange={(e) => setRespFiltro(e.target.value)} aria-label="Responsável">
                <option value="todos">Todo o escritório</option>
                <option value="eu">Meus itens</option>
                <option value="sem">Sem responsável</option>
                {equipe.map((m) => <option key={m.id} value={String(m.id)}>{m.nome}</option>)}
              </select>
              <Chips valor={filtro} onChange={setFiltro} opcoes={[
                { id: 'tudo', rotulo: 'Tudo', qtd: itens.length },
                ...(atrasadosCount > 0 ? [{ id: 'atrasados' as const, rotulo: 'Atrasados', qtd: atrasadosCount }] : []),
                { id: 'prazo', rotulo: 'Prazos', qtd: prazos.length },
                { id: 'tarefa', rotulo: 'Tarefas', qtd: tarefas.length },
                { id: 'intimacao', rotulo: 'Intimações', qtd: intimacoes.length },
                { id: 'peticao', rotulo: 'Petições', qtd: peticoes.length },
              ]} />
            </>}
          >
            {carregando ? <div className="k-tabela-caixa"><div className="k-vazio">Carregando…</div></div> : (
              <Tabela
                colunas={colunas}
                linhas={visiveis}
                chave={(f) => f.chave}
                onLinha={(f) => {
                  setDetalhe(f);
                  setAdiarData(f.data || hoje);
                  setAdiarMotivo('');
                }}
                porPagina={15}
                reiniciarCom={`${filtro}|${respFiltro}|${termo}`}
                rotulo="itens"
                vazio={<Vazio icone={Check} titulo="Nada pendente">Sem prazo aberto, tarefa pendente, intimação nova ou petição esperando.</Vazio>}
              />
            )}
          </Grupo>
        </>
      )}

      {/* Modal: Detalhe rápido do item + adiar prazo */}
      {detalhe && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={() => setDetalhe(null)}>
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <Pilula tom={detalhe.situacao.tom}>{detalhe.situacao.rotulo}</Pilula>
                <h3 className="text-base font-semibold text-[#1c2026] leading-snug">{detalhe.titulo}</h3>
                {detalhe.sub && <p className="text-xs text-neutral-500">{detalhe.sub}</p>}
              </div>
              <button type="button" onClick={() => setDetalhe(null)} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>

            {detalhe.descricao && (
              <div className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-[#f6f5f2] border border-black/[0.06] p-3.5 text-xs text-neutral-700 leading-relaxed">
                {detalhe.descricao}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs text-neutral-600">
              <div><span className="block text-[11px] text-neutral-400">Data</span><b className="text-[#1c2026] tabular-nums">{dataBr(detalhe.data)}</b></div>
              <div><span className="block text-[11px] text-neutral-400">Responsável</span><b className="text-[#1c2026]">{detalhe.responsavel_nome || 'Não definido'}</b></div>
            </div>

            {detalhe.tipo === 'prazo' && advogado && (
              <form onSubmit={(e) => void adiarPrazo(e)} className="rounded-2xl border border-black/[0.08] bg-[#faf9f7] p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-[#1c2026]">Adiar prazo</div>
                <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-2">
                  <input type="date" required value={adiarData} onChange={(e) => setAdiarData(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs" />
                  <input type="text" required placeholder="Motivo do adiamento" value={adiarMotivo} onChange={(e) => setAdiarMotivo(e.target.value)} className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs" />
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={salvandoDetalhe} className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]">
                    {salvandoDetalhe ? 'Adiando…' : 'Adiar prazo'}
                  </button>
                </div>
              </form>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {detalhe.processo_id && (
                <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={() => { setDetalhe(null); abrirProcesso(detalhe.processo_id!); }}>
                  Abrir processo <ArrowRight className="w-4 h-4" />
                </button>
              )}
              {detalhe.tipo === 'prazo' && advogado && (
                <button type="button" className="sl-btn-escuro" onClick={() => void cumprir(detalhe.id)}>
                  <Check className="w-4 h-4" /> Cumprir prazo
                </button>
              )}
              {detalhe.tipo === 'tarefa' && (
                <button type="button" className="sl-btn-escuro" onClick={() => void concluirTarefa(detalhe.id)}>
                  <Check className="w-4 h-4" /> Concluir tarefa
                </button>
              )}
              {detalhe.tipo === 'intimacao' && (
                <button type="button" className="sl-btn-escuro" onClick={() => void marcarLida(detalhe.id)}>
                  <Check className="w-4 h-4" /> Marcar como lida
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Nova tarefa / Novo prazo */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={() => setModalNovo(null)}>
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">{modalNovo === 'tarefa' ? 'Nova tarefa' : 'Novo prazo'}</h3>
              <button type="button" onClick={() => setModalNovo(null)} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {erroModal && (
              <div role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{erroModal}</span>
              </div>
            )}
            <form onSubmit={(e) => void salvarNovo(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  {modalNovo === 'tarefa' ? 'Título' : 'Descrição do prazo'}
                </label>
                <input
                  required
                  value={novoTitulo}
                  onChange={(e) => setNovoTitulo(e.target.value)}
                  maxLength={modalNovo === 'tarefa' ? 200 : 300}
                  placeholder={modalNovo === 'tarefa' ? 'Ex.: Ligar para o cliente sobre documentação' : 'Ex.: Protocolar contestação'}
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-black/30"
                />
              </div>

              {modalNovo === 'tarefa' && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Detalhes (opcional)</label>
                  <textarea
                    rows={3}
                    value={novoDesc}
                    onChange={(e) => setNovoDesc(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2 text-sm focus:outline-none focus:bg-white focus:border-black/30"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">
                    Vencimento{modalNovo === 'tarefa' ? ' (opcional)' : ''}
                  </label>
                  <input
                    type="date"
                    required={modalNovo === 'prazo'}
                    value={novoVenc}
                    onChange={(e) => setNovoVenc(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Responsável</label>
                  <select value={novoResp} onChange={(e) => setNovoResp(e.target.value)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm">
                    <option value="">Sem responsável</option>
                    {equipe.map((m) => <option key={m.id} value={String(m.id)}>{m.nome}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Processo (opcional)</label>
                  <select value={novoProc} onChange={(e) => setNovoProc(e.target.value)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm">
                    <option value="">Nenhum</option>
                    {processos.map((p) => <option key={p.id} value={String(p.id)}>{p.numero_cnj}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente (opcional)</label>
                  <select value={novoCli} onChange={(e) => setNovoCli(e.target.value)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm">
                    <option value="">Nenhum</option>
                    {clientes.map((c) => <option key={c.id} value={String(c.id)}>{c.nome}</option>)}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setModalNovo(null)} className="sl-btn-claro border border-[var(--sl-linha)]">Cancelar</button>
                <button type="submit" disabled={salvandoNovo} className="sl-btn-escuro">
                  {salvandoNovo ? 'Salvando…' : modalNovo === 'tarefa' ? 'Criar tarefa' : 'Criar prazo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Pagina>
  );
}
