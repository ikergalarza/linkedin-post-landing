# LinkedIn Post Landing · Neety

Landing unificada con dos cosas:

1. **La guía** "LinkedIn no es una lotería" — playbook de 14 secciones (win/lose test, 3 pilares, 9 hooks, 5 estructuras, 5 levers, regla del UNO, formato, timing, checklist de 24 checks, plantillas, comentarios, sistema en 1 página).
2. **Un chat embebido** (Post Creator) gateado con HubSpot. Una vez el usuario deja su email, el chat se desbloquea (persistido en localStorage) y puede generar posts streaming desde Claude que aplican el playbook entero.

Todo en un solo Cloudflare Worker — frontend estático + backend serverless en el mismo dominio.

## Estructura

```
llaves/
├── wrangler.toml          ← config del Worker
├── package.json           ← scripts wrangler / deps
├── tsconfig.json
├── README.md
├── public/                ← assets estáticos servidos por el Worker
│   ├── index.html         (la landing entera, guía + chat)
│   ├── og-llaves.png      (preview LinkedIn 1200×630)
│   └── iker.jpeg
└── src/                   ← código del Worker
    ├── index.ts           (router · /api/chat + /api/health + assets)
    └── system.ts          (system prompt con el playbook entero)
```

## Setup local

```bash
# 1. Instalar dependencias
npm install

# 2. Definir la API key de Anthropic como secret local
# (crea .dev.vars con la línea: ANTHROPIC_API_KEY=sk-ant-…)
echo "ANTHROPIC_API_KEY=sk-ant-XXXXXXX" > .dev.vars

# 3. Arrancar el Worker en local (assets estáticos + /api/chat)
npm run dev
```

Wrangler levanta el Worker en `http://localhost:8787` con hot reload. La landing y el chat están en la misma URL — no hay CORS porque todo es same-origin.

## Deploy en Cloudflare

### Opción 1 · vía dashboard (Workers & Pages → Connect to Git)

1. Pega la URL del repo: `https://github.com/ikergalarza/linkedin_post_landing`
2. Cloudflare detecta `wrangler.toml` ✓ (ya no falla)
3. Build command: `npm install`
4. Deploy command: `npx wrangler deploy`
5. **CRÍTICO:** después del primer deploy, define la API key como secret:

   ```bash
   npx wrangler secret put ANTHROPIC_API_KEY
   # te pedirá pegar el valor (sk-ant-…)
   ```

   O en el dashboard: Workers → tu worker → Settings → Variables and Secrets → Add → tipo `Secret`.

### Opción 2 · CLI directo

```bash
# Login si es la primera vez
npx wrangler login

# Definir el secret
npx wrangler secret put ANTHROPIC_API_KEY

# Deploy
npm run deploy
```

## Variables de entorno

| Nombre | Tipo | Default | Descripción |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | **secret** | (requerido) | Tu API key de Anthropic. NO en `wrangler.toml`. |
| `ANTHROPIC_MODEL` | var | `claude-sonnet-4-5` | Modelo a usar. |
| `MAX_TOKENS` | var | `2048` | Max tokens por respuesta del bot. |

## Endpoints del Worker

- `GET /` (y rutas estáticas) → sirve `public/index.html` y assets
- `GET /api/health` → JSON con `{ ok, model, hasApiKey }`
- `POST /api/chat` → SSE streaming de Claude · body: `{ messages: ChatMessage[] }`

## Conectar dominio

Tras desplegar, el Worker está en `linkedin-post-landing.<tu-cuenta>.workers.dev`. Para usarlo en `llaves.neety.com`:

1. Cloudflare dashboard → Workers → tu worker → Settings → Triggers → **Add Custom Domain**
2. Pega `llaves.neety.com` (asume que el zone `neety.com` ya está en Cloudflare)
3. Cloudflare crea el registro automáticamente
4. Tras propagar, todo el tráfico a `llaves.neety.com` lo sirve el Worker

Ya puedes forzar re-scrape en LinkedIn Post Inspector apuntando a `https://llaves.neety.com/`.

## Cómo funciona el chat gateado

1. El usuario aterriza en la landing y ve la guía abierta. La sección "★ Pruébalo" tiene una card 🔒 con el HubSpot form.
2. Al enviar el form, HubSpot dispara `postMessage({ type: 'hsFormCallback', eventName: 'onFormSubmitted' })` desde su iframe.
3. El frontend escucha ese mensaje, oculta la card del lock, muestra el chat real, y guarda flag `llaves_chat_unlocked` en `localStorage`.
4. En visitas siguientes, el chat ya está abierto sin volver a pedir email.

## Modelos disponibles

Configurable vía variable `ANTHROPIC_MODEL`:

| Modelo | Cuándo |
|---|---|
| `claude-sonnet-4-5` | **Default**. Equilibrio coste/calidad imbatible para chatbots. |
| `claude-opus-4-5` | Calidad máxima · ~5× más caro. Solo si los posts no salen redondos con Sonnet. |
| `claude-haiku-4-5` | Más rápido y barato. Calidad inferior. |

## Troubleshooting

- **`ANTHROPIC_API_KEY not configured`** → no definiste el secret. Corre `npx wrangler secret put ANTHROPIC_API_KEY`.
- **El chat no se desbloquea tras enviar email** → comprueba en consola del navegador que llega el `hsFormCallback` con `onFormSubmitted`. Si HubSpot tiene un redirect configurado, quítalo (queremos confirmación inline).
- **No se ve streaming** → en local con `wrangler dev` funciona. En prod, asegúrate de no haber metido el Worker detrás de otro proxy con buffering.
- **`marked is not defined`** → la CDN está fallando. El frontend tiene fallback que renderiza texto plano con `<br>`.

---

Hecho con 🧡 en Neety · Iker Galarza
