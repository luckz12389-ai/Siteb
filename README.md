# Site do Exército (Railway)

Node + Express. Tudo por **ID** (grupos e jogadores), usando as APIs públicas do Roblox. Nenhuma chave do Roblox é obrigatória.

## Deploy na Railway
1. Suba esta pasta no GitHub → Railway → New Project → Deploy from GitHub.
2. **Banco** (escolha um):
   - **PostgreSQL (recomendado):** + New → Database → PostgreSQL. A variável `DATABASE_URL` aparece sozinha no serviço (referencie-a se necessário).
   - **Volume:** Settings → Volumes → monte em `/data` e defina `DATA_DIR=/data`.
3. Variables: copie o `.env.example` e preencha `SESSION_SECRET` e `GOOGLE_CLIENT_ID`.
4. Settings → Networking → Generate Domain. Use essa URL em `PUBLIC_URL`.
5. Google: console.cloud.google.com → Credenciais → ID do cliente OAuth (Web) → "Origens JavaScript autorizadas" = URL da Railway.

## Acesso
- Visitante: só vê **Verificação**. Depois de verificar (código no perfil do Roblox), liberam Início, Informações, Loja, Solicitações, Hierarquia, CGEX e CDE. A API também bloqueia quem não verificou.
- Admin: `luckz12389@gmail.com` (mais os de `ADMIN_EMAILS`) entra com Google e vê **Entrega** e **Admin**.

## Mecânicas
- **Solicitações de promoção:** membro pede com justificativa (1 por grupo a cada 24h); admin aprova (promove) ou recusa com motivo.
- **Cupons de desconto:** % off, limite de usos, validade e grupo; 100% entrega sem pagamento.
- **Condecorações:** admin concede medalhas (nome, emoji, motivo) que aparecem no perfil.
- **Comunicados** no Início e **atividade recente**.
- **Loja:** cargos à venda, preço, entrega automática, bloqueio por cargo/grupo/usuário, rank mínimo, loja aberta/fechada.
- **CGEX:** filtros por tipo, busca e exportação CSV. **Backup** em JSON na aba Sistema.
- **Discord (opcional):** `DISCORD_WEBHOOK_URL` avisa promoções, compras, medalhas, solicitações e comunicados.

## Aplicação do cargo no Roblox
Sem `ROBLOX_API_KEY`: promoções e compras pagas vão para a **Fila de aplicação** (Admin → Fila); aplique no grupo e marque. Com a chave (Open Cloud, escrita em grupos), o site aplica sozinho.

## Divisões
CIE, Brigada de Infantaria, BPE, BAC e BFE já vêm cadastradas por ID. Descrição, comandante e imagem: variável `DIVISIONS`.
