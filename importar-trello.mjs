// importar-trello.mjs — Node.js 24+ (sem dependências externas)
// Importa cards de backup-trello.json via API do Rito, criando clientes, processos, prazos e tarefas.
//
// Uso (simulação):
//   DRY_RUN=1 node importar-trello.mjs
//
// Uso (real):
//   RITO_URL=http://127.0.0.1:3000 RITO_EMAIL=... RITO_SENHA=... node importar-trello.mjs
import fs from 'node:fs';

const BASE_URL = (process.env.RITO_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const EMAIL = process.env.RITO_EMAIL || '';
const SENHA = process.env.RITO_SENHA || '';
const ARQUIVO = process.env.TRELLO_JSON || './backup-trello.json';
const DRY_RUN = process.env.DRY_RUN === '1';

// Aceita 6 ou 7 dígitos no sequencial e hífen ou espaço antes do DV
const CNJ_RE = /\b(\d{6,7})[-\s]+(\d{2}\.\d{4}\.\d\.\d{2}\.\d{4})\b/g;

const PJ_RE = /\b(LTDA|S\/A|S\.A\.?|ME|EPP|EIRELI|S\/S|INSTITUTO|CONSTRUTORA|INDUSTRIA|INDÚSTRIA|COMERCIO|COMÉRCIO|DISTRIBUIDORA|EMPREENDIMENTOS|EMPRREENDIMENTOS|EMPREEENDIMENTOS|CLINICA|CLÍNICA|AUTO POSTO|POSTO|HOSPITAL|SINDICATO|TRANSPORTADORA|LOCAÇÃO|LOCACAO|LANCHES|BOUTIQUE|TRAJES|SOFTWARE|ENGENHARIA|VIGILÂNCIA|VIGILANCIA|TELECOMUNICAÇÕES|TELECOMUNICACOES)\b/i;

const IGNORAR_TITULO_RE = /^(Lista de tarefas a serem cumpridas|Guia do Trello|Nome completo:)/i;

const trunc = (s, max) => {
  const t = String(s || '').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const normChave = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

function normalizarCnj(seq, resto) {
  return `${seq.padStart(7, '0')}-${resto}`;
}

function extrairCnjs(card) {
  const textoCompleto = [
    card.titulo,
    card.descricao,
    ...(card.comentarios || []).map((c) => c?.texto || ''),
  ].join('\n');
  const encontrados = [];
  for (const m of textoCompleto.matchAll(CNJ_RE)) {
    const fmt = normalizarCnj(m[1], m[2]);
    if (!encontrados.includes(fmt)) encontrados.push(fmt);
  }
  return encontrados;
}

function detectarTipoPessoa(nome) {
  return PJ_RE.test(nome) ? 'PJ' : 'PF';
}

function limparNomeCliente(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—.:,\s]+/, '')
    .replace(/[-–—.:,\s]+$/, '')
    .replace(/^(X|x)\s+/, '')
    .trim();
}

function extrairClienteDoTitulo(tituloRaw) {
  const t = String(tituloRaw || '').replace(/\s+/g, ' ').trim();
  if (!t || IGNORAR_TITULO_RE.test(t)) return null;

  // Remove prefixos como "PROJETO - PROCESSO Nº <CNJ> -", "DEFESA - Nº <CNJ> X", "PROCESSO N. <CNJ>." etc.
  let resto = t;
  const aposCnj = t.match(/\b\d{6,7}[-\s]+\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b\s*(?:[-–—.]|\bX\b)?\s*(.+)$/i);
  if (aposCnj) {
    resto = aposCnj[1];
  } else {
    // Ex.: "PROJETO - PROCESSO Nº - CARLOS VERGILIO DE FARIA X EQUATORIAL..."
    const aposPrefixo = t.match(/^(?:PROJETO\s*[-–—]?\s*)?(?:PROCESSO|DEFESA)\s*(?:N[º°.:]*)?\s*[-–—]?\s*(.+)$/i);
    if (!aposPrefixo) return null;
    resto = aposPrefixo[1];
  }

  // Separa primeira parte (cliente) da parte contrária: primeiro tenta " X ", depois " - " (quando houver parte PJ/nome depois)
  let cliente = resto;
  const partesX = resto.split(/\s+[Xx]\s+/);
  if (partesX.length >= 2) {
    cliente = partesX[0];
  } else {
    const partesTraco = resto.split(/\s+[-–—]\s+/);
    if (partesTraco.length >= 2) {
      cliente = partesTraco[0];
    }
  }

  cliente = limparNomeCliente(cliente);
  if (!cliente || cliente.length < 3) return null;
  return {
    nome: trunc(cliente, 200),
    tipo_pessoa: detectarTipoPessoa(cliente),
  };
}

function detectarPolo(titulo) {
  return /\bDEFESA\b/i.test(String(titulo || '')) ? 'passivo' : 'ativo';
}

function montarAnotacoes(card) {
  const linhas = [
    `[Importado do Trello] ${String(card.titulo || '').replace(/\s+/g, ' ').trim()}`,
    `Lista: ${card.lista || 'Sem lista'}`,
    card.etiquetas?.length ? `Etiquetas: ${card.etiquetas.join(', ')}` : '',
    card.linkTrello ? `Trello: ${card.linkTrello}` : '',
    card.descricao ? `\n--- Descrição ---\n${card.descricao.trim()}` : '',
  ].filter(Boolean);

  if (card.comentarios?.length) {
    linhas.push('\n--- Comentários ---');
    for (const c of card.comentarios) {
      const cab = [c.data, c.autor].filter(Boolean).join(' · ');
      linhas.push(`[${cab}] ${String(c.texto || '').trim()}`);
    }
  }
  return trunc(linhas.join('\n'), 5000);
}

let cookie = '';

async function api(metodo, caminho, corpo) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const res = await fetch(`${BASE_URL}${caminho}`, {
      method: metodo,
      headers: {
        ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });

    const setCookie = res.headers.getSetCookie?.() || [];
    if (setCookie.length) {
      cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    }

    if (res.status === 429 && tentativa < 2) {
      await new Promise((r) => setTimeout(r, 15000));
      continue;
    }

    const dados = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, dados };
  }
}

async function obterOuCriarCliente(info, cacheClientes, resumo) {
  if (!info) return null;
  const chave = normChave(info.nome);
  if (cacheClientes.has(chave)) return cacheClientes.get(chave);

  if (DRY_RUN) {
    const fakeId = cacheClientes.size + 1;
    cacheClientes.set(chave, fakeId);
    resumo.clientes++;
    return fakeId;
  }

  // Tenta localizar cliente já existente no Rito pela busca
  const busca = await api('GET', `/api/clientes?busca=${encodeURIComponent(info.nome)}&situacao=todos`);
  if (busca.ok) {
    const existente = (busca.dados.clientes || []).find((c) => normChave(c.nome) === chave);
    if (existente) {
      cacheClientes.set(chave, existente.id);
      resumo.clientesExistentes++;
      return existente.id;
    }
  }

  const resp = await api('POST', '/api/clientes', {
    nome: info.nome,
    tipo_pessoa: info.tipo_pessoa,
    observacoes: 'Cliente criado automaticamente na importação do Trello.',
  });
  if (resp.status === 201 && resp.dados.cliente?.id) {
    cacheClientes.set(chave, resp.dados.cliente.id);
    resumo.clientes++;
    return resp.dados.cliente.id;
  }
  console.error(`[ERRO CLIENTE] ${info.nome}:`, resp.status, resp.dados);
  resumo.erros++;
  return null;
}

async function main() {
  const cards = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'));
  console.log(`Lidos ${cards.length} cards de ${ARQUIVO} (DRY_RUN=${DRY_RUN ? 'SIM' : 'NÃO'})\n`);

  if (!DRY_RUN) {
    if (!EMAIL || !SENHA) {
      throw new Error('Defina RITO_EMAIL e RITO_SENHA para executar a importação real.');
    }
    const login = await api('POST', '/api/auth/entrar', { email: EMAIL, senha: SENHA });
    if (!login.ok) throw new Error(`Falha no login (${login.status}): ${JSON.stringify(login.dados)}`);
    console.log(`Autenticado como ${login.dados.usuario?.nome || EMAIL}\n`);
  }

  const cacheClientes = new Map();
  const resumo = {
    totalCards: cards.length,
    clientes: 0,
    clientesExistentes: 0,
    clientesPF: 0,
    clientesPJ: 0,
    processos: 0,
    processosExistentes: 0,
    prazos: 0,
    prazosCumpridos: 0,
    tarefas: 0,
    ignorados: 0,
    erros: 0,
  };

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const tituloLimpo = String(card.titulo || '').replace(/\s+/g, ' ').trim();
    const num = String(i + 1).padStart(2, '0');

    if (IGNORAR_TITULO_RE.test(tituloLimpo)) {
      resumo.ignorados++;
      console.log(`${num} | [IGNORADO]  | ${trunc(tituloLimpo, 70)}`);
      continue;
    }

    const cnjs = extrairCnjs(card);
    const clienteInfo = extrairClienteDoTitulo(card.titulo);
    const clienteId = await obterOuCriarCliente(clienteInfo, cacheClientes, resumo);
    if (clienteInfo && DRY_RUN && clienteId === cacheClientes.size) {
      if (clienteInfo.tipo_pessoa === 'PJ') resumo.clientesPJ++;
      else resumo.clientesPF++;
    }
    const anotacoes = montarAnotacoes(card);

    if (cnjs.length > 0) {
      const numeroCnj = cnjs[0];
      const polo = detectarPolo(tituloLimpo);
      let processoId = null;

      if (DRY_RUN) {
        const cliTxt = clienteInfo ? `${clienteInfo.nome} (${clienteInfo.tipo_pessoa}, polo ${polo})` : '(sem cliente)';
        console.log(`${num} | [PROCESSO]  | ${numeroCnj} | cliente: ${cliTxt}${card.prazo ? ` | prazo: ${card.prazo}${card.prazoConcluido ? ' (ok)' : ''}` : ''}`);
        resumo.processos++;
      } else {
        const resp = await api('POST', '/api/processos', {
          numero_cnj: numeroCnj,
          anotacoes,
          ...(clienteId ? { cliente_ids: [clienteId], polo } : {}),
        });
        if (resp.status === 201) {
          processoId = resp.dados.processo?.id;
          resumo.processos++;
        } else if (resp.status === 409 && resp.dados?.id) {
          processoId = resp.dados.id;
          resumo.processosExistentes++;
        } else {
          console.error(`${num} | [ERRO PROCESSO] ${numeroCnj}:`, resp.status, resp.dados);
          resumo.erros++;
        }
      }

      if (card.prazo) {
        const descPrazo = trunc(`${card.lista}: ${tituloLimpo}`, 300);
        if (DRY_RUN) {
          resumo.prazos++;
          if (card.prazoConcluido) resumo.prazosCumpridos++;
        } else if (processoId) {
          const rp = await api('POST', '/api/prazos', {
            processo_id: processoId,
            ...(clienteId ? { cliente_id: clienteId } : {}),
            descricao: descPrazo,
            vencimento: card.prazo,
          });
          if (rp.status === 201) {
            resumo.prazos++;
            if (card.prazoConcluido && rp.dados.prazo?.id) {
              await api('POST', `/api/prazos/${rp.dados.prazo.id}/cumprir`, {});
              resumo.prazosCumpridos++;
            }
          } else {
            console.error(`${num} | [ERRO PRAZO] ${numeroCnj}:`, rp.status, rp.dados);
            resumo.erros++;
          }
        }
      }
    } else {
      const payload = {
        titulo: trunc(tituloLimpo, 200),
        descricao: anotacoes,
        ...(clienteId ? { cliente_id: clienteId } : {}),
        ...(card.prazo ? { vencimento: card.prazo } : {}),
      };
      if (DRY_RUN) {
        const cliTxt = clienteInfo ? `${clienteInfo.nome} (${clienteInfo.tipo_pessoa})` : '(sem cliente)';
        console.log(`${num} | [TAREFA]    | ${trunc(payload.titulo, 55)} | cliente: ${cliTxt}`);
        resumo.tarefas++;
      } else {
        const rt = await api('POST', '/api/tarefas', payload);
        if (rt.status === 201) {
          resumo.tarefas++;
          if (card.prazoConcluido && rt.dados.tarefa?.id) {
            await api('POST', `/api/tarefas/${rt.dados.tarefa.id}/concluir`, {});
          }
        } else {
          console.error(`${num} | [ERRO TAREFA] ${payload.titulo}:`, rt.status, rt.dados);
          resumo.erros++;
        }
      }
    }

    if (!DRY_RUN) await new Promise((r) => setTimeout(r, 120));
  }

  console.log('\nResumo:');
  console.log(JSON.stringify(resumo, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
