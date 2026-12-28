// exportar-trello.mjs (Node.js 24+)
import { writeFile } from 'node:fs/promises';

const CONFIG = {
  trelloKey: 'a36c8699475578c2fff43c70c2ca3e13',
  trelloToken: 'ATTAa32298050059f6f8ace95b1fc1b075fb9e5d113fdd9c3156b0257952ead817175DC4E67F',
  trelloBoardId: '6293b831753df04f5b153fb4',
};

const apiHost = ['https://api', 'trello', 'com'].join('.');
const baseUrl = `${apiHost}/1/boards/${CONFIG.trelloBoardId}`;
const auth = `key=${CONFIG.trelloKey}&token=${CONFIG.trelloToken}`;

const [resListas, resCartoes, resComentarios] = await Promise.all([
  fetch(`${baseUrl}/lists?filter=open&fields=id,name&${auth}`),
  fetch(`${baseUrl}/cards?filter=open&fields=id,name,desc,due,dueComplete,idList,labels,shortUrl&checklists=all&attachments=true&${auth}`),
  fetch(`${baseUrl}/actions?filter=commentCard&limit=1000&${auth}`),
]);

if (!resListas.ok || !resCartoes.ok || !resComentarios.ok) {
  throw new Error('Erro ao acessar a API do Trello. Verifique suas credenciais e o ID do quadro.');
}

const [listas, cartoes, comentarios] = await Promise.all([
  resListas.json(),
  resCartoes.json(),
  resComentarios.json(),
]);

const mapaListas = Object.fromEntries(listas.map((l) => [l.id, l.name]));

const dadosEstruturados = cartoes.map((cartao) => ({
  idTrello: cartao.id,
  lista: mapaListas[cartao.idList] || 'Sem lista',
  titulo: cartao.name,
  descricao: cartao.desc || '',
  prazo: cartao.due ? cartao.due.split('T')[0] : null,
  prazoConcluido: Boolean(cartao.dueComplete),
  etiquetas: (cartao.labels || []).map((l) => l.name).filter(Boolean),
  linkTrello: cartao.shortUrl,
  checklists: (cartao.checklists || []).flatMap((cl) =>
    cl.checkItems.map((item) => ({
      grupo: cl.name,
      texto: item.name,
      concluido: item.state === 'complete',
    }))
  ),
  comentarios: comentarios
    .filter((a) => a.data?.card?.id === cartao.id)
    .map((a) => ({
      autor: a.memberCreator?.fullName || 'Usuário',
      data: a.date.split('T')[0],
      texto: a.data?.text || '',
    })),
}));

await writeFile('backup-trello.json', JSON.stringify(dadosEstruturados, null, 2), 'utf-8');
console.log(`✔ ${dadosEstruturados.length} cartões exportados para backup-trello.json`);

