# Gate2Hostel

Gate2Hostel is a campus delivery app for VIT Vellore students. A student who cannot reach the gate can post a pickup request. Another student heading back to a hostel can accept it, coordinate the handoff, and receive a simulated wallet reward.

## What works

- Campus email verification, password sign-in and reset, and optional Google sign-in.
- Searchable, paginated delivery requests with live updates that retain the selected filters.
- Order assignment, pickup, delivery confirmation, and pre-pickup cancellation or release.
- Private order chat with paginated history, persistent order notifications, and unread counts.
- Simulated wallet top-ups, reward reservations, payouts and refunds, with transaction history and a partner earnings summary.
- Participant reviews, student reports, and an admin dashboard for analytics, user moderation, and complaint resolution.

## Architecture

| Layer | Technology |
| --- | --- |
| Browser | React 19, Vite, React Router, Tailwind CSS, Axios, Socket.IO client |
| Server | Node.js, Express, Socket.IO, Mongoose |
| Data and providers | MongoDB replica set, Nodemailer SMTP, optional Google Identity Services and Cloudinary |

```mermaid
flowchart LR
    Browser["React browser app"] -->|"HTTPS and REST"| API["Express API and React build server"]
    Browser <-->|"Authenticated Socket.IO"| Live["Socket.IO"]
    Live --- API
    API -->|"Orders, sessions, chat and ledger"| DB[("MongoDB replica set")]
    API -->|"Verification and reset email"| SMTP["SMTP relay"]
    Browser -->|"Optional identity sign-in"| Google["Google Identity Services"]
    API -->|"Verify Google ID token"| Google
    API -->|"Optional authenticated order images"| Media["Cloudinary"]
```

## Order and wallet workflow

1. The requester posts an order. MongoDB commits the order, reward reservation and ledger entry together.
2. One partner can accept a pending order. Confirming pickup activates a six-digit delivery code visible to the requester.
3. At handoff, the partner enters the code. Delivery status, the payout and its ledger entry commit together. The partner earnings total comes from successful delivery credits.
4. Before pickup, the requester can cancel for a refund. The partner can release an accepted order back to the feed, which leaves the reward reserved. Wallet operations use idempotency keys or settlement checks to prevent repeated charges and payouts. Notification retries use a durable queue and deduplicate inbox entries.

## Security and privacy

Campus email ownership is verified before password sign-in. Verification and reset links expire and are single-use. Sessions rotate refresh tokens and support revocation. The bundled production setup uses a `Secure`, `HttpOnly`, `SameSite=Lax` refresh cookie. The API enforces origin checks and rate limits. Socket.IO checks the origin and authenticates sessions.

Public order previews omit private contact and room details. The API checks participant access to private order details, chat and attachments. Releasing or reassigning an order revokes the old chat room access. The delivery code expires after 30 minutes and locks after five incorrect attempts. Production order attachments are uploaded as authenticated Cloudinary assets when storage is configured.

## Local setup

Install Node.js 24, Git, and a running MongoDB replica set. A single-node `rs0` works for local development.

```sh
npm ci --prefix backend
npm ci --prefix frontend
node backend/scripts/demo.js
```

The demo prints a loopback URL and the path to a temporary access file for synthetic student, partner and admin accounts. It uses an isolated database and a local SMTP capture relay. Press Ctrl+C to remove the demo database and access file.

For separate development servers, copy each `.env.example` to `.env` in its own folder and fill in local settings. Start `npm run dev --prefix backend` and `npm run dev --prefix frontend` in separate terminals. Use `http://localhost:5173` for the browser and `http://localhost:5000/api` for the API. Keep the hostname consistent between the browser, API, and configured frontend origin.

### Environment variables

| Scope | Variables | Use |
| --- | --- | --- |
| Backend | `MONGO_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Replica-set URI and separate secrets. In production use at least 32 bytes per secret. |
| Backend | `FRONTEND_URL`, `PORT`, `NODE_ENV`, `SERVE_FRONTEND`, `TRUST_PROXY_HOPS` | Browser origin, listener and deployment settings. Render can supply the origin and port. Set trust only for known proxy hops. |
| Backend | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM` | SMTP for verification and password reset. The local demo supplies its own relay. |
| Backend and frontend | `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID` | Optional login. Use the same public OAuth web client ID in both. |
| Backend | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Required for image uploads in production. |
| Frontend | `VITE_API_URL` | API base URL. Use `/api` for bundled hosting. |

Keep backend credentials in the process environment or a local ignored `.env`. Vite embeds `VITE_*` values in the browser build.

## Testing

The Phase 10 local verification passed **18 regression tests**, **53 backend syntax checks**, frontend lint, and the production build. Chromium verified the bundled app with student, partner and admin accounts, including cookie persistence and WebSocket connectivity. Tests used isolated databases and a local SMTP relay.

For reproducible CI, see the [GitHub Actions workflow](.github/workflows/ci.yml). It builds the frontend and runs tests against a disposable MongoDB replica set and a standalone instance for the transaction guard. The [deployment guide](docs/deployment.md) describes the hosted smoke checks.

## Deployment

The [Render Blueprint](render.yaml) serves the frontend and backend from the same HTTPS origin and uses `/api/health` for readiness. Use a fresh Atlas replica-set database for the demo. Configure the intended origin, SMTP and any optional Google OAuth and Cloudinary integrations, then run the [deployment checklist](docs/deployment.md) before sharing the instance.

## Limitations and next steps

- The wallet is simulated. It has no real payments or withdrawals.
- Live provider checks are pending. Render Free can cold-start after idle periods.
- The current deployment targets one backend instance. If the app scales, add shared Socket.IO state and rate limiting.
- Review historical ledger discrepancies and the provider's media inventory privately before any data migration. See the [read-only reconciliation and media guide](docs/reconciliation.md).
