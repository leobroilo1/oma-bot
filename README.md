# 🤖 OMA Bot — Automação Telegram ↔ Trello

Bot em Node.js responsável por automatizar a triagem e o enriquecimento de editais, festivais e eventos da produtora **OMA**. Ele recebe prints de flyers, links ou legendas no Telegram para criar cards estruturados no Trello e, posteriormente, escuta comentários nos próprios cards para ler links adicionais e complementar a descrição automaticamente.

---

## 🔄 Fluxos de Funcionamento

### Fluxo 1: Criação de Cards (Telegram → Trello)
1. **Entrada (Telegram):** O usuário envia uma imagem (print de flyer/post) e/ou texto/link para o bot.
2. **Extração com IA (Gemini):** O modelo `gemini-3.5-flash-lite` lê a imagem e o texto, retornando um JSON estruturado com nome do evento, cidade/estado, país, prazo de inscrição (texto e data ISO), link e resumo.
3. **Pesquisa Web (Tavily Search):** O bot consulta a API da Tavily usando o nome e local do evento para buscar contexto adicional, site oficial e links relacionados.
4. **Criação do Card (Trello):** O card é criado no topo da lista configurada no Trello com título padronizado, data de entrega (*due date*) e descrição completa.

### Fluxo 2: Enriquecimento de Cards via Comentários (Trello Webhook → Trello)
1. **Gatilho (Webhook do Trello):** Quando um usuário comenta um ou mais links (`http://` ou `https://`) em qualquer card do quadro da OMA, o Trello dispara um evento `commentCard` (`POST`) para a rota `/trello-webhook` do servidor.
2. **Leitura de Páginas (Tavily Extract + Fallback):** O bot tenta extrair o texto completo dos links enviados usando a **Tavily Extract API**. Caso a página bloqueie leitura direta (ex: formulários), ele aciona um plano B via **Tavily Search** para buscar dados indexados sobre o link.
3. **Síntese com IA (Gemini):** O modelo `gemini-3.5-flash-lite` resume apenas os novos detalhes encontrados (prazos exatos, link de inscrição, cachê/ajuda de custo, documentos exigidos e regras) em um bloco chamado `### 📋 Detalhamento dos Links`.
4. **Atualização Não-Destrutiva:** O bot preserva 100% da descrição original do card intacta e anexa o novo bloco ao final, deixando um comentário de confirmação (`✅`) no card.

### Infraestrutura (Keep-Alive)
* **Monitor HTTP:** Um monitor externo envia requisições periódicas (a cada 5–14 minutos) para `https://oma-bot.onrender.com`, evitando que a instância gratuita no Render hiberne.

---

## 🧩 Serviços e APIs Conectados

| Serviço | Função no Projeto | Onde Gerenciar / Painel |
| :--- | :--- | :--- |
| **GitHub** | Armazena o código-fonte (`index.js`, `package.json`) e dispara deploys automáticos a partir da branch `main`. | `github.com` |
| **Render** | Hospeda o servidor Node.js na nuvem 24/7, servindo a rota raiz (keep-alive) e `/trello-webhook`. | `dashboard.render.com` |
| **Monitor Uptime** | Faz pings periódicos em `https://oma-bot.onrender.com` para impedir que o plano gratuito do Render hiberne por inatividade. | Painel do seu monitor (UptimeRobot / Cron-job.org) |
| **Telegram Bot API** | Interface de conversa onde os prints e links são enviados ao bot (via biblioteca `grammy`). | `@BotFather` no Telegram |
| **Google Gemini API** | Leitura multimodal de imagens/textos, estruturação dos cards e síntese dos links comentados (`gemini-3.5-flash-lite`). | `aistudio.google.com` |
| **Tavily API** | Pesquisa web complementar (`search`) e extração de conteúdo de URLs (`extract`) para enriquecer os cards (até 1.000 créditos/mês no plano gratuito). | `app.tavily.com` |
| **Trello REST API & Webhooks** | Criação automática dos cards e envio de eventos em tempo real (`commentCard`) para `/trello-webhook`. | `trello.com/power-ups/admin` |

---

## 🔐 Variáveis de Ambiente (Environment)

Por segurança, nenhuma chave fica salva no código do GitHub. Todas devem estar configuradas na aba **Environment** do serviço no Render (e no arquivo `.env` local, caso rode no computador):

* `TELEGRAM_TOKEN` — Token de acesso do bot gerado pelo `@BotFather`.
* `GEMINI_API_KEY` — Chave da API do Google AI Studio.
* `TAVILY_API_KEY` — Chave da API da Tavily (começa com `tvly-...`).
* `TRELLO_API_KEY` — Chave pública da conta Trello.
* `TRELLO_TOKEN` — Token de autorização de leitura/escrita no Trello.
* `TRELLO_LIST_ID` — ID da lista específica onde os novos cards são criados.
* `PORT` — Porta do servidor HTTP (definida automaticamente pelo Render).

---

## 🛠️ Manutenção Rápida

* **Atualizar o código com segurança:** Crie uma *branch* de teste no GitHub, valide as alterações e depois faça *Merge pull request* para a `main`. O Render inicia o deploy automático em ~1 minuto.
* **Forçar reinício manual:** No painel do Render, clique em **Manual Deploy > Deploy latest commit**.
* **Verificar erros:** Acesse a aba **Logs** no menu lateral do Render.
* **Testar se o servidor está acordado:** Acesse `https://oma-bot.onrender.com` no navegador — deve exibir `Bot da OMA rodando!`.
* **Conferir webhooks ativos no Trello:** Acesse no navegador `https://api.trello.com/1/tokens/SEU_TRELLO_TOKEN/webhooks/?key=SUA_TRELLO_API_KEY` para verificar se o webhook da rota `/trello-webhook` está com `"active": true`.
