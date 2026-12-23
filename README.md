# 🤖 OMA Bot — Automação Telegram para Trello

Bot em Node.js responsável por receber prints de flyers, links ou legendas de eventos/editais no Telegram, extrair as informações principais com Inteligência Artificial, enriquecer os dados com pesquisa na web e criar cards organizados automaticamente no Trello da produtora **OMA**.

---

## 🔄 Fluxo de Funcionamento

1. **Entrada (Telegram):** O usuário envia uma imagem (print de flyer/post) e/ou texto/link para o bot.
2. **Extração com IA (Gemini):** O modelo `gemini-3.5-flash-lite` lê a imagem e o texto, retornando um JSON estruturado com nome do evento, cidade/estado, país, prazo de inscrição (texto e data ISO), link e resumo.
3. **Pesquisa Web (Tavily):** O bot consulta a API da Tavily usando o nome e local do evento para buscar contexto adicional, site oficial e links relacionados.
4. **Criação do Card (Trello):** O card é criado no topo da lista configurada no Trello com título padronizado, data de entrega (`due date`) e descrição completa.
5. **Keep-Alive (Monitor HTTP):** Um monitor externo envia requisições periódicas (a cada 5–14 minutos) para o servidor HTTP do bot no Render, evitando que a instância gratuita hiberne.

---

## 🧩 Serviços e APIs Conectados

| Serviço | Função no Projeto | Onde Gerenciar / Painel |
| :--- | :--- | :--- |
| **GitHub** | Armazena o código-fonte (`index.js`, `package.json`) e dispara deploys automáticos. | `github.com/leobroilo1/oma-bot` |
| **Render** | Hospeda o servidor Node.js na nuvem 24/7 com servidor HTTP ativo. | `dashboard.render.com` |
| **Monitor Uptime (ex: UptimeRobot / Cron-job.org)** | Faz *pings* periódicos em `https://oma-bot.onrender.com` para impedir que o plano gratuito do Render hiberne por inatividade. | Painel do seu monitor (UptimeRobot / Cron-job.org) |
| **Telegram Bot API** | Interface de conversa onde os prints e links são enviados ao bot (via biblioteca `grammy`). | `@BotFather` no Telegram |
| **Google Gemini API** | Leitura multimodal de imagens/textos e estruturação dos dados (`gemini-3.5-flash-lite`). | `aistudio.google.com` |
| **Tavily Search API** | Pesquisa web complementar gratuita (até 1.000 buscas/mês) para enriquecer os cards. | `app.tavily.com` |
| **Trello REST API** | Criação automática dos cards com título, descrição e data de entrega na lista da OMA. | `trello.com/power-ups/admin` |

---

## 🔐 Variáveis de Ambiente (`Environment`)

Por segurança, nenhuma chave fica salva no código do GitHub. Todas devem estar configuradas na aba **Environment** do serviço no **Render** (e no arquivo `.env` local, caso rode no computador):

* `TELEGRAM_TOKEN` — Token de acesso do bot gerado pelo `@BotFather`.
* `GEMINI_API_KEY` — Chave da API do Google AI Studio.
* `TAVILY_API_KEY` — Chave da API da Tavily (começa com `tvly-...`).
* `TRELLO_API_KEY` — Chave pública da conta Trello.
* `TRELLO_TOKEN` — Token de autorização de escrita no Trello.
* `TRELLO_LIST_ID` — ID da lista específica onde os cards são criados.
* `PORT` — Porta do servidor HTTP (definida automaticamente pelo Render).

---

## 🛠️ Manutenção Rápida

* **Atualizar o código:** Edite o `index.js` no GitHub e faça *Commit changes*. O Render iniciará o deploy automaticamente em ~1 minuto.
* **Forçar reinício manual:** No painel do Render, clique em **Manual Deploy > Deploy latest commit**.
* **Verificar erros:** Acesse a aba **Logs** no menu lateral do Render.
* **Testar se o servidor está acordado:** Acesse `https://oma-bot.onrender.com` no navegador — deve exibir `Bot da OMA rodando!`.
