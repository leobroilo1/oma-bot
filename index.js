require('dotenv').config();
const { Bot } = require('grammy');
const { GoogleGenAI, Type } = require('@google/genai');

// Função auxiliar que tenta refazer a conexão se a internet oscilar (ECONNRESET)
async function fetchComRetry(url, opcoes = {}, tentativas = 3) {
  for (let i = 1; i <= tentativas; i++) {
    try {
      return await fetch(url, opcoes);
    } catch (erro) {
      if (i === tentativas) throw erro; // Se falhar todas, repassa o erro
      console.log(`⚠️ Oscilação de rede (${erro.code || erro.message}). Tentando de novo (${i}/${tentativas})...`);
      await new Promise((resolve) => setTimeout(resolve, 2000)); // Espera 2s
    }
  }
}

// Puxa as IDs do arquivo .env
const telegramToken = process.env.TELEGRAM_TOKEN;
const trelloKey = process.env.TRELLO_API_KEY;
const trelloToken = process.env.TRELLO_TOKEN;
const trelloListId = process.env.TRELLO_LIST_ID;
const tavilyApiKey = process.env.TAVILY_API_KEY;

// Cria a instância do bot usando o grammy e acessa a IA do Gemini via Google GenAI
const bot = new Bot(telegramToken);
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Função que usa o Gemini para analisar texto ou imagem do flyer
async function extrairDadosDoPost(texto, imagemBase64 = null, mimeType = null) {
  const prompt = `
    Você é um assistente de produção musical da produtora OMA.
    Analise o conteúdo enviado (print de flyer ou texto de post do Instagram sobre festivais, editais ou casas para tocar).
    Extraia as informações principais. Se alguma informação não existir, deixe como null ou "Não informado".
    
    // NOVO: Regra do País
    Para o campo "pais": identifique o país do evento. Se o país não estiver citado explicitamente, mas o texto/flyer estiver em português (e não houver indício de Portugal ou outro país lusófono), considere "Brasil". Se estiver em outro idioma e não for possível determinar o país, retorne null.

    Para a dataLimiteISO, converta a data final de inscrição para o formato YYYY-MM-DD (considere o ano atual e não estiver explícito). Se não houver prazo claro, retorne null.
  `;

  // Monta o pacote de envio (texto + imagem, se houver)
  const conteudos = [prompt];
  if (texto) conteudos.push(`Texto/Link enviado:\n${texto}`);
  if (imagemBase64 && mimeType) {
    conteudos.push({
      inlineData: { data: imagemBase64, mimeType: mimeType }
    });
  }

 // Tenta até 3 vezes no gemini-3.5-flash-lite com uma pausa de 3 segundos se o servidor estiver ocupado (503)
  const maxTentativas = 3;
  let response = null;
  let ultimoErro = null;

  for (let tentativa = 1; tentativa <= maxTentativas; tentativa++) {
    try {
      response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: conteudos,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              nomeEvento: { type: Type.STRING, description: 'Nome do festival, edital ou casa de show' },
              cidadeEstado: { type: Type.STRING, description: 'Cidade e estado/região do evento' },
              pais: { type: Type.STRING, description: 'País do evento (Brasil por padrão se em português sem outro país citado, ou null se indeterminado)', nullable: true },
              dataLimiteTexto: { type: Type.STRING, description: 'Prazo de inscrição em texto legível (ex: 15 de Janeiro)' },
              dataLimiteISO: { type: Type.STRING, description: 'Data limite no formato YYYY-MM-DD ou null', nullable: true },
              linkInscricao: { type: Type.STRING, description: 'Link para inscrição ou perfil citado' },
              resumo: { type: Type.STRING, description: 'Resumo curto com requisitos, cachê, formato ou detalhes importantes' }
            },
            required: ['nomeEvento', 'cidadeEstado', 'dataLimiteTexto', 'linkInscricao', 'resumo']
          }
        }
      });
      break; // Deu certo! Sai do loop
    } catch (erro) {
      ultimoErro = erro;
      console.log(`⚠️ Tentativa ${tentativa}/${maxTentativas} falhou (${erro.status}). Aguardando 3s...`);
      if (tentativa < maxTentativas) {
        await new Promise((resolve) => setTimeout(resolve, 3000)); // Pausa de 3 segundos antes de tentar de novo
      }
    }
  }

  if (!response) {
    throw ultimoErro;
  }

  if (!response) {
    throw ultimoErro; // Se todos falharem, avisa o erro normalmente
  }

  return JSON.parse(response.text);
}

// Busca informações adicionais sobre o evento usando a API gratuita da Tavily
async function pesquisarDetalhesNaWeb(nomeEvento, cidadeEstado, pais) {
  if (!tavilyApiKey || !nomeEvento || nomeEvento === 'Não informado') return '';

  try {
    const local = [cidadeEstado, pais].filter((v) => v && v !== 'Não informado').join(' ');
    const query = `${nomeEvento} ${local} festival edital inscricao site oficial (responda em portugues brasileiro)`.trim();

    const resposta = await fetchComRetry('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: tavilyApiKey,
        query: query,
        search_depth: 'basic',
        include_answer: true,
        max_results: 3
      })
    });

    if (!resposta.ok) {
      console.log('⚠️ Erro na Tavily:', resposta.status);
      return '';
    }

    const dadosBusca = await resposta.json();
    const partes = [];

    if (dadosBusca.answer) {
      partes.push(dadosBusca.answer);
    }

    if (dadosBusca.results && dadosBusca.results.length > 0) {
      const links = dadosBusca.results
        .map((r) => `- [${r.title}](${r.url})`)
        .join('\n');
      partes.push(`**Fontes encontradas:**\n${links}`);
    }

    return partes.join('\n\n');
  } catch (erro) {
    console.log('⚠️ Não foi possível buscar detalhes na Tavily:', erro.message);
    return '';
  }
}

// Função que envia uma requisição POST para a API do Trello criando o card
async function criarCardNoTrello(dados) {
  const url = `https://api.trello.com/1/cards?idList=${trelloListId}&key=${trelloKey}&token=${trelloToken}`;

  // Monta a localização: se tiver país, junta "Cidade/Estado - País"; se for null, usa só "Cidade/Estado"
  const localCompleto = dados.pais ? `${dados.cidadeEstado} - ${dados.pais}` : dados.cidadeEstado;
  const titulo = `${dados.nomeEvento} (${localCompleto})`;

  const descricao = [
    `📅 **Prazo de inscrição:** ${dados.dataLimiteTexto}`,
    `📍 **Local:** ${localCompleto}`,
    `🔗 **Link:** ${dados.linkInscricao}`,
    `\n📝 **Detalhes:**\n${dados.resumo}`
  ].join('\n');

  const corpoRequisicao = {
    name: titulo,
    desc: descricao,
    pos: 'top'
  };

  // Se a IA encontrou uma data válida, já agenda o prazo (Due Date) no card do Trello!
  if (dados.dataLimiteISO && /^\d{4}-\d{2}-\d{2}$/.test(dados.dataLimiteISO)) {
    corpoRequisicao.due = `${dados.dataLimiteISO}T18:00:00.000Z`;
  }

  const resposta = await fetchComRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpoRequisicao)
  });

  if (!resposta.ok) {
    const erro = await resposta.text();
    throw new Error(`Erro no Trello: ${erro}`);
  }

  return await resposta.json();
}

// Lê o conteúdo de URLs públicas usando a Tavily Extract API (com plano B via Search)
async function extrairConteudoDasUrls(urls) {
  if (!tavilyApiKey || urls.length === 0) return '';

  const textosColetados = [];

  try {
    // Tentativa 1: Extração direta da página
    const resposta = await fetchComRetry('https://api.tavily.com/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: tavilyApiKey,
        urls: urls
      })
    });

    if (resposta.ok) {
      const dados = await resposta.json();
      if (dados.results && dados.results.length > 0) {
        dados.results.forEach((r) => {
          if (r.raw_content) {
            textosColetados.push(`Conteúdo de ${r.url}:\n${r.raw_content.slice(0, 4000)}`);
          }
        });
      }
    }

    // Tentativa 2 (Plano B): Se alguma URL não pôde ser extraída diretamente (ex: Google Forms), busca na web por ela
    if (textosColetados.length === 0) {
      for (const url of urls) {
        const resBusca = await fetchComRetry('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: tavilyApiKey,
            query: url,
            search_depth: 'basic',
            include_answer: true,
            max_results: 3
          })
        });

        if (resBusca.ok) {
          const dadosBusca = await resBusca.json();
          if (dadosBusca.answer) {
            textosColetados.push(`Resumo encontrado na web sobre ${url}:\n${dadosBusca.answer}`);
          }
          if (dadosBusca.results && dadosBusca.results.length > 0) {
            const trechos = dadosBusca.results
              .map((r) => `- ${r.title}: ${r.content}`)
              .join('\n');
            textosColetados.push(`Trechos indexados relacionados a ${url}:\n${trechos}`);
          }
        }
      }
    }

    return textosColetados.join('\n\n---\n\n');
  } catch (erro) {
    console.error('⚠️ Erro ao ler URLs na Tavily:', erro.message);
    return '';
  }
}

// Busca o card atual no Trello, enriquece com o conteúdo dos links e anexa na descrição sem apagar o original
async function enriquecerCardComLinks(cardId, comentarioTexto, urls) {
  const urlCard = `https://api.trello.com/1/cards/${cardId}?key=${trelloKey}&token=${trelloToken}`;

  // 1. Pega os dados atuais do card no Trello
  const resCard = await fetchComRetry(urlCard);
  if (!resCard.ok) return;
  const cardAtual = await resCard.json();

  // 2. Extrai o texto das páginas dos links enviados no comentário
  const conteudoPaginas = await extrairConteudoDasUrls(urls);
  if (!conteudoPaginas) {
    await fetchComRetry(`https://api.trello.com/1/cards/${cardId}/actions/comments?key=${trelloKey}&token=${trelloToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: '⚠️ Não consegui ler o conteúdo público desses links (podem exigir login ou bloquear leitura automática).'
      })
    });
    return;
  }

  // 3. Pede ao Gemini para gerar APENAS o complemento com base nos links novos
  const promptAtualizacao = `
Você é assistente de produção da produtora musical OMA.
Abaixo está o conteúdo extraído de links oficiais/editais comentados em um card do Trello.

COMENTÁRIO DO USUÁRIO:
${comentarioTexto}

CONTEÚDO EXTRAÍDO DOS LINKS:
${conteudoPaginas}

Gere um bloco complementar em português (pt-BR) resumindo os novos detalhes encontrados nesses links (prazo exato de inscrição, link direto do formulário/inscrição, cachê/ajuda de custo, requisitos/documentos exigidos e resumo das regras).
Use formatação limpa em Markdown com emojis, começando com o título "### 📋 Detalhamento dos Links". Não repita dados genéricos e não invente informações que não estejam nos textos.
`;

  const respostaIA = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: promptAtualizacao
  });

  const blocoNovo = respostaIA.text.trim();

  // 4. Mantém a descrição original 100% intacta e anexa o novo bloco ao final
  const novaDescricao = `${cardAtual.desc}\n\n---\n\n${blocoNovo}`;

  await fetchComRetry(urlCard, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ desc: novaDescricao })
  });

  // 5. Deixa um comentário de confirmação no próprio card
  await fetchComRetry(`https://api.trello.com/1/cards/${cardId}/actions/comments?key=${trelloKey}&token=${trelloToken}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: '✅ Detalhamento dos links adicionado ao final da descrição do card!'
    })
  });
}

// Escuta mensagens (texto ou foto/print) no Telegram
bot.on('message', async (ctx) => {
  const texto = ctx.message.text || ctx.message.caption || '';
  const fotos = ctx.message.photo;

  if (!texto && !fotos) {
    await ctx.reply('⚠️ Me envie um print do flyer ou cole a legenda/link do post!');
    return;
  }

  try {
    await ctx.reply('🧠 Lendo informações com IA e montando o card da OMA...');

    let imagemBase64 = null;
    let mimeType = null;

    // Se você mandou uma foto/print, baixa a imagem dos servidores do Telegram
    if (fotos && fotos.length > 0) {
      const maiorFoto = fotos[fotos.length - 1]; // Pega a versão em maior resolução
      const arquivo = await ctx.api.getFile(maiorFoto.file_id);
      const urlDownload = `https://api.telegram.org/file/bot${telegramToken}/${arquivo.file_path}`;
      
      const resImagem = await fetchComRetry(urlDownload);
      const buffer = await resImagem.arrayBuffer();
      imagemBase64 = Buffer.from(buffer).toString('base64');
      mimeType = 'image/jpeg';
    }

    // 1. Extrai os dados estruturados com o Gemini
    const dadosExtraidos = await extrairDadosDoPost(texto, imagemBase64, mimeType);

    // 1.5. Busca informações extras na web via Tavily
    const infoWeb = await pesquisarDetalhesNaWeb(
      dadosExtraidos.nomeEvento,
      dadosExtraidos.cidadeEstado,
      dadosExtraidos.pais
    );

    if (infoWeb) {
      dadosExtraidos.resumo += `\n\n🌐 **Pesquisa Web:**\n${infoWeb}`;
    }

    // 2. Cria o card no Trello
    const cardCriado = await criarCardNoTrello(dadosExtraidos);

    // 3. Monta a localização para confirmar no Telegram
    const localTexto = dadosExtraidos.pais 
      ? `${dadosExtraidos.cidadeEstado} - ${dadosExtraidos.pais}` 
      : dadosExtraidos.cidadeEstado;

    await ctx.reply(
      `✅ **Card criado na lista da OMA!**\n\n` +
      `🎸 **Evento:** ${dadosExtraidos.nomeEvento}\n` +
      `📍 **Local:** ${localTexto}\n` +
      `📅 **Prazo:** ${dadosExtraidos.dataLimiteTexto}\n` +
      `🔗 ${cardCriado.shortUrl}`,
      { parse_mode: 'Markdown' }
    );
  } catch (erro) {
    console.error(erro);
    await ctx.reply('❌ Erro ao processar. Dá uma olhada no terminal do VS Code!');
  }
});

// Liga o bot
console.log('🤖 Bot da OMA iniciado! Pode mandar mensagem no Telegram...');

// Cria um servidor simples apenas para o Render manter o bot ativo
const http = require('http');
const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
  // Rota exclusiva para o Webhook do Trello
  if (req.url === '/trello-webhook') {
    // O Trello envia uma requisição HEAD para verificar se o servidor existe antes de criar o webhook
    if (req.method === 'HEAD') {
      res.writeHead(200);
      res.end();
      return;
    }

    // Quando alguém comenta no Trello, ele envia um POST com os dados do evento
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk.toString(); });
      req.on('end', () => {
        // Responde 200 imediatamente para o Trello não achar que deu timeout
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));

        try {
          const evento = JSON.parse(body);
          const acao = evento.action;

          // Filtra apenas comentários novos (commentCard) e ignora comentários feitos pelo próprio bot
          if (acao && acao.type === 'commentCard') {
            const textoComentario = acao.data?.text || '';
            const cardId = acao.data?.card?.id;

            // Ignora respostas automáticas do próprio bot para evitar loop infinito
            if (
              textoComentario.startsWith('✅ Card atualizado') ||
              textoComentario.startsWith('⚠️ Não consegui ler')
            ) {
              return;
            }

            // Procura por links (http:// ou https://) no comentário
            const urlsEncontradas = textoComentario.match(/https?:\/\/[^\s)]+/g);

            if (cardId && urlsEncontradas && urlsEncontradas.length > 0) {
              console.log(`🔎 Lendo ${urlsEncontradas.length} link(s) para atualizar o card ${cardId}...`);
              enriquecerCardComLinks(cardId, textoComentario, urlsEncontradas);
            }
          }
        } catch (err) {
          console.error('Erro ao processar webhook do Trello:', err.message);
        }
      });
      return;
    }
  }

  // Resposta padrão para o monitor de uptime (Keep-Alive)
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot da OMA rodando!');
}).listen(PORT, () => {
  console.log(`Servidor HTTP ativo na porta ${PORT}`);
});

bot.start();