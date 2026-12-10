# Minha Vaga — Condomínio Alto dos Franceses (São Luís, MA)

Plataforma de produção em **Next.js (App Router) + TypeScript + PostgreSQL (Prisma) + Three.js** para aluguel de vagas (diária ou mensalidade) no **Condomínio Alto dos Franceses** (Av. dos Franceses, São Luís — MA), com anunciante único (`/admin`), **0% de comissão**, pagamento online via **Mercado Pago (Pix e Cartão/Saldo)** com confirmação automática e opção de **WhatsApp**.

---

## Principais recursos

- **Maquete 3D + Visão Topográfica (`Three.js`):** modelo 3D fiel às torres **Rio Sena** e **Rio Anil**, área de lazer central (piscina, salão e quadra) e estacionamento ao ar livre ao redor das torres, com seleção direta de vagas e visão de cima.
- **Reserva mobile-first em 2 etapas:** calendário em tempo real com cálculo automático de diária ou mensalidade, hold exclusivo de 10 minutos durante o checkout e confirmação automática via **Mercado Pago** (Pix ou Cartão/Saldo), além da opção de combinar ou tirar dúvidas pelo **WhatsApp**.
- **Multirrecebedores sem comissão (0%):** cadastre sua vaga inicialmente e, posteriormente, vagas de outros condôminos no `/admin` com repasse direto (Access Token próprio do Mercado Pago ou chave Pix direta).
- **Segurança endurecida:** autenticação fail-closed em produção com cookie `HttpOnly` + `Secure` (24h), proteção CSRF de mesma origem, criptografia **AES-256-GCM** em repouso para tokens de recebedores, lock transacional `FOR UPDATE` contra *double-booking* (com estorno automático em conflito tardio), verificação HMAC do webhook do Mercado Pago com janela anti-replay e headers OWASP (CSP, HSTS, `X-Frame-Options: DENY`).

---

## Deploy Seguro com Docker / Coolify (Produção)

### 1. Variáveis de ambiente (`.env` ou Coolify)

```bash
cp .env.example .env
```

Gere chaves aleatórias fortes para `ADMIN_SESSION_SECRET` e `CREDENTIALS_ENCRYPTION_KEY`:

```bash
openssl rand -hex 32
```

Preencha obrigatoriamente:
- `DATABASE_URL` (ou `POSTGRES_PASSWORD` usando `docker-compose.yml`)
- `NEXT_PUBLIC_APP_URL` (URL HTTPS pública, ex.: `https://vagas.seudominio.com.br`)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `CREDENTIALS_ENCRYPTION_KEY`
- `NEXT_PUBLIC_WHATSAPP_NUMBER` (DDI + DDD + número)
- **Mercado Pago:** `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_PUBLIC_KEY`, `MERCADOPAGO_WEBHOOK_SECRET`

### 2. Webhook do Mercado Pago
No painel [Mercado Pago Developers](https://www.mercadopago.com.br/developers/panel/app) → **Webhooks**, cadastre:
- **URL de produção:** `https://SEU-DOMINIO/api/webhooks/mercadopago`
- **Eventos:** `Pagamentos` (`payment`)
- Copie a **Assinatura secreta** gerada para `MERCADOPAGO_WEBHOOK_SECRET`.

### 3. Subindo via Docker Compose

```bash
# 1. Constrói a imagem endurecida e sobe PostgreSQL (rede interna) + App
docker compose up -d --build

# 2. Aplica o schema Prisma e cria a vaga inicial no banco (execução única)
docker compose --profile setup run --rm db-setup

# 3. Verifique a saúde do container
curl http://127.0.0.1:3000/api/health
```

### 4. Deploy via Coolify (`Dockerfile`)
- **Build Pack:** `Dockerfile` (`/Dockerfile`)
- **Port:** `3000`
- **Healthcheck Path:** `/api/health`
- Conecte um banco **PostgreSQL 16** interno do Coolify, preencha as variáveis acima e rode `npx prisma db push && npm run db:seed` uma única vez para inicializar as tabelas.

---

## Desenvolvimento Local & Testes

```bash
npm install
npm run db:generate
npm run dev
```

Suíte automatizada (unitários, integração, auditoria OWASP e E2E Playwright):

```bash
npm run test
npm run test:e2e
```
