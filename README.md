# Minha Vaga — Condomínio Alto dos Franceses (São Luís, MA)

Plataforma de produção em **Next.js (App Router) + TypeScript + PostgreSQL (Prisma) + Three.js** para aluguel de vagas (diária ou mensalidade) no **Condomínio Alto dos Franceses** (Av. dos Franceses, São Luís — MA), com anunciante único (`/admin`), **0% de comissão** e confirmação automática de pagamento via **Mercado Pago**, **Apple Pay (Stripe)** e **NuPay**.

---

## Principais recursos

- **Maquete 3D + Visão Topográfica (`Three.js`):** modelo 3D fiel às torres **Rio Sena** e **Rio Anil**, área de lazer central (piscina, salão e quadra) e estacionamento ao ar livre ao redor das torres, com seleção direta de vagas e visão de cima.
- **Reserva mobile-first em 2 etapas:** calendário em tempo real com cálculo automático de diária ou mensalidade, hold exclusivo de 10 minutos durante o checkout e confirmação automática por webhook + polling (sem precisar de WhatsApp).
- **Multirrecebedores sem comissão (0%):** cadastre sua vaga inicialmente e, posteriormente, vagas de outros condôminos no `/admin` com repasse direto (Mercado Pago, Stripe Connect 0% taxa, NuPay ou Pix direto).
- **Segurança endurecida:** autenticação fail-closed em produção com cookie `HttpOnly` + `Secure` (24h), proteção CSRF de mesma origem, criptografia **AES-256-GCM** em repouso para tokens de recebedores, lock transacional `FOR UPDATE` contra *double-booking* (com estorno automático em conflito tardio), verificação HMAC de webhooks com proteção contra replay e headers OWASP (CSP, HSTS, `X-Frame-Options: DENY`).

---

## Deploy Seguro com Docker (Produção)

### 1. Configure o `.env` no servidor (nunca commite este arquivo)

```bash
cp .env.example .env
```

Gere chaves aleatórias fortes para `ADMIN_SESSION_SECRET` e `CREDENTIALS_ENCRYPTION_KEY`:

```bash
openssl rand -hex 32
```

Preencha obrigatoriamente no `.env`:
- `POSTGRES_PASSWORD` (senha forte do banco)
- `NEXT_PUBLIC_APP_URL` (URL HTTPS pública, ex.: `https://vagas.seudominio.com.br`)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `CREDENTIALS_ENCRYPTION_KEY`
- Credenciais dos gateways que ativar (**Mercado Pago**, **Stripe / Apple Pay** e/ou **NuPay**).

### 2. Suba a aplicação e inicialize o PostgreSQL

```bash
# 1. Constrói a imagem endurecida e sobe PostgreSQL (rede interna) + App
docker compose up -d --build

# 2. Aplica o schema Prisma e cria a vaga inicial no banco (execução única)
docker compose --profile setup run --rm db-setup

# 3. Verifique a saúde do container
curl http://127.0.0.1:3000/api/health
```

### 3. Deploy avulso via `Dockerfile` (Render, Railway, Fly.io, Coolify, VPS)

O [Dockerfile](./Dockerfile) usa build **multi-stage** (`node:22-alpine` + `next build` em modo `standalone`), roda com usuário **não-root (`nextjs`, UID 1001)**, não inclui `devDependencies` nem segredos na imagem e traz `HEALTHCHECK` nativo em `/api/health`:

```bash
docker build --target runner -t minha-vaga:latest .
docker run -d --name minha-vaga \
  --read-only --tmpfs /tmp:noexec,nosuid,size=64m \
  --security-opt no-new-privileges:true --cap-drop ALL \
  --env-file .env \
  -p 127.0.0.1:3000:3000 \
  minha-vaga:latest
```

> **HTTPS obrigatório em produção:** exponha a porta `127.0.0.1:3000` atrás de um proxy reverso com TLS/HTTPS (Caddy, Nginx + Certbot, Traefik ou Cloudflare Tunnel). O cookie de sessão do `/admin` exige HTTPS em `NODE_ENV=production`, assim como os webhooks e o Apple Pay.

---

## Webhooks de Confirmação Automática

Cadastre estas URLs HTTPS no painel de cada provedor ativado:
- **Mercado Pago:** `https://SEU-DOMINIO/api/webhooks/mercadopago`
- **Stripe (Apple Pay / Cartão):** `https://SEU-DOMINIO/api/webhooks/stripe` *(eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`)*
- **NuPay:** `https://SEU-DOMINIO/api/webhooks/nupay`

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
