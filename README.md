# TableTurn

TableTurn is currently set up with an Express.js + TypeScript backend, Docker support, and a Render deployment.

## Current status

- Node.js 22 backend
- Express health-check endpoint: `GET /health`
- TypeScript build
- Dockerfile and Docker Compose configuration
- Render deployment support

> Order creation is implemented in the backend. The frontend is not built yet.

## Project structure

```text
TableTurn/
│
├── backend/
│   ├── src/
│   │   └── index.ts
│   ├── .dockerignore
│   ├── Dockerfile
│   ├── package.json
│   └── tsconfig.json
│
├── frontend/
│   └── web/
│       ├── public/
│       ├── src/
│       ├── .gitignore
│       ├── eslint.config.js
│       ├── index.html
│       ├── package-lock.json
│       ├── package.json
│       ├── README.md
│       ├── tsconfig.app.json
│       ├── tsconfig.json
│       ├── tsconfig.node.json
│       └── vite.config.ts
│
├── .gitignore
├── docker-compose.yml
└── README.md
```

## Requirements

- Node.js 22+
- npm
- Docker Desktop (optional, for containerized development)

## Run the backend locally

```bash
cd backend
npm install
npm run dev
```

The API runs at `http://localhost:3000`.

Test the health endpoint:

```text
http://localhost:3000/health
```

Expected response:

```json
{
  "status": "success",
  "message": "TableTurn API is running"
}
```

## Orders API

| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/v1/auth/login` | staff | `{ "loginId", "credential" }` returns a token |
| `POST /api/v1/orders` | staff or table QR | create an order |
| `GET /api/v1/orders/{id}` | staff | one order with lines and total |
| `POST /api/v1/orders/{id}/status` | staff | `{ "status", "reason" }` moves an order on |

Status moves: `PLACED` to `PREPARING` to `READY` to `SERVED`. Kitchen or Shift Manager sets the first two. Cancelling needs a reason, and only a Shift Manager can cancel once preparing starts. `SERVED` and `CANCELLED` are final. An order with no kitchen items can go straight from `PLACED` to `SERVED`.

Order body (money in responses is integer paise):

```json
{
  "channel": "CAPTAIN",
  "clientOrderId": "a UUID made by the device",
  "tableId": "table UUID",
  "items": [{ "portionId": "portion UUID", "qty": 2, "note": "less spicy" }]
}
```

| Channel | Who may use it | Table |
|---|---|---|
| `CAPTAIN` | Captain | required |
| `COUNTER` | Cashier, Shift Manager | optional |
| `ORDER_DESK` | Cashier, Shift Manager | optional |
| `TABLE_QR` | guest, `X-Table-Token` header, only if `ENABLE_QR_ORDERS=true` | from the token |

Sending the same `clientOrderId` again returns the first order (200 instead of 201).

### Set up and test

```bash
docker compose up -d db
cd backend
cp .env.example .env      # then fill in JWT_SECRET
npm install
npx prisma generate
npm run db:migrate
npm run db:seed           # sample data; prints ids to use
npm run dev
```

To show all four sources, the server total and a refused status change, set `ENABLE_QR_ORDERS=true` in `.env`, restart the server and run `npm run demo` in a second terminal (needs the sample data).

Tests wipe their database, so use a separate one whose name contains `test`:

```bash
docker compose exec db createdb -U postgres tableturn_test
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/tableturn_test
export JWT_SECRET=local-test-secret-local-test-secret
npm run db:migrate && npm test
```

### Assumptions and gaps

- "Order desk" and counter roles are not defined in the design document; the table above is an assumption.
- Table QR ordering is excluded from Release 1.0 in the design document, so it is off by default. A printed QR token does not prove the guest is at the table.
- Not built yet: bus groups and deals, add-ons, menu import, kitchen screens, billing, offline tablet storage.
- On Render, add a PostgreSQL database, set the variables above, and use `npm ci && npm run build && npm run db:migrate` as the build command.

## Build and run with Docker

From the repository root:

```bash
docker compose build
docker compose up -d
```

Check the container:

```bash
docker compose ps
docker compose logs -f backend
```

Stop the container:

```bash
docker compose down
```

The health endpoint is available at `http://localhost:3000/health`.

## Deploy on Render

For a Render Web Service connected to this repository, configure:

- **Root Directory:** `backend`
- **Build Command:** `npm ci && npm run build && npm run db:migrate`
- **Start Command:** `npm start`
- **Health Check Path:** `/health`

Render provides the `PORT` environment variable. The server uses it automatically.

## Useful scripts

Run these from `backend/`:

```bash
npm run dev     # Start development server with watch mode
npm run build   # Compile TypeScript into dist/
npm start       # Run compiled JavaScript
```

## Next development steps

1. Confirm the client's UI/UX references and required pages.
2. Agree on user roles and the first-release feature scope.
3. Define API contracts and database requirements.
4. Implement the menu and ordering modules.
5. Build the frontend and connect it to the backend.
