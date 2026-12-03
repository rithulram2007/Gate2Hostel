# Gate2Hostel 🚀

A modern, secure, full-stack peer-to-peer campus delivery platform designed for university students. Gate2Hostel bridges hostel students who need items delivered from campus gates or stores with fellow student delivery partners heading in the same direction.

[Deployment, provider setup and local demo](docs/deployment.md) · [Read-only reconciliation and media review](docs/reconciliation.md)

---

## 📋 Table of Contents

- [Core Features](#-core-features)
- [Architecture & Tech Stack](#-architecture--tech-stack)
- [Repository Structure](#-repository-structure)
- [Getting Started](#-getting-started)
  - [Prerequisites](#prerequisites)
  - [Backend Setup](#1-backend-setup)
  - [Frontend Setup](#2-frontend-setup)
- [Environment Variables](#-environment-variables)
- [API Overview](#-api-overview)
- [Security & Production Hardening](#-security--production-hardening)
- [Testing & Quality Assurance](#-testing--quality-assurance)
- [License](#-license)

---

## ✨ Core Features

### 1. Peer-to-Peer Order Lifecycle
- **Order Creation:** Students create delivery requests specifying category, pickup gate, drop hostel/room, instructions, and delivery reward.
- **Partner Feed:** Delivery partners can browse available requests filtered by category, search terms, and reward amounts.
- **Order lifecycle:** `pending` → `accepted` → `picked_up` → `delivered`. Before pickup, the requester can cancel for a refund or the assigned partner can release the order back to discovery.
- **Delivery OTP:** Pickup activates a six-digit code for 30 minutes. Only the requester can view or renew it. Renewal is available after expiry, and five wrong attempts lock the current code.

### 2. Real-Time Tracking & Chat
- **Live State Updates:** Socket.IO publishes participant updates through `order_status_change` and `order_otp_renewed`, with discovery updates through `order_created`, `order_feed_changed`, and `order_cancelled`. Events carry no delivery codes.
- **In-App Messaging:** Order chat is scoped to the current assignment. Load older messages with `before`, or recover missed messages with `after`, using a message ID as the cursor.
- **In-App Notifications:** The dashboard bell shows persisted order updates and an unread count. `GET /api/notifications` returns the latest 20 notices and `PUT /api/notifications/read` marks the current user's notices as read.

### 3. In-App Wallet & Transactions
- **Simulated campus wallet:** Top-ups, reward reservations, delivery payouts, and refunds commit with their ledger entries in MongoDB transactions. New amounts accept up to two decimal places.
- **Safe retries:** Send an `Idempotency-Key` header on order creation, top-ups, security deposits, and security-deposit refunds. Reuse the same key for retries of the same action. Delivery and cancellation use the order itself to identify a completed settlement.

### 4. Reviews & Dispute Resolution
- **Peer Ratings:** Students and partners can rate and review completed delivery experiences.
- **Complaint Management:** Users can raise delivery disputes and complaints with administrative resolution workflows.

### 5. Role-Based Admin Portal
- **Platform Analytics:** Real-time metrics on users, active orders, platform revenue, and completion rates.
- **User & Order Moderation:** Role management, order inspection, and dispute escalation handling.

### 6. Discovery, Pagination & High-Performance Search (Unit 9)
- **Server-Side Pagination:** `GET /api/orders` supports `page` and `limit` with metadata (`page`, `limit`, `total`, `totalPages`). Live updates keep the current filters and page, unless that page no longer exists.
- **Whitelisted Sorting:** Secure sorting by `newest`, `oldest`, `reward_desc`, and `reward_asc`.
- **Literal Search:** Match item name, pickup location, visible hostel zone, or requester name. Search terms are capped at 100 characters and treated literally.
- **Compound Database Indexes:** Optimized queries backed by compound indexes (`{ status: 1, category: 1, createdAt: -1 }` and `{ status: 1, rewardAmount: -1 }`).

---

## 🛠 Architecture & Tech Stack

### Backend
- **Runtime:** Node.js (ES Modules)
- **Framework:** Express.js
- **Database:** MongoDB via Mongoose ODM
- **Real-Time:** Socket.IO
- **Authentication:** JWT (Access + Refresh tokens), Google OAuth 2.0 (`google-auth-library`), bcryptjs
- **Validation & Security:** Zod, Helmet, Express-Rate-Limit, CORS
- **Media Storage:** Cloudinary & Multer
- **Email:** Nodemailer (SMTP)

### Frontend
- **Framework:** React 19 + Vite
- **Styling:** Tailwind CSS + PostCSS
- **Animations:** Framer Motion
- **HTTP Client:** Axios (with automatic token refresh interceptors)
- **Real-Time:** Socket.IO Client
- **Icons:** React Icons
- **Forms:** React Hook Form
- **Linter:** Oxlint

---

## 📁 Repository Structure

```
gate2hostel_modern/
├── backend/
│   ├── config/              # MongoDB, Cloudinary, and service configs
│   ├── controllers/         # Business logic for auth, orders, admin, chat, etc.
│   ├── middleware/          # Auth, role-checking, rate-limiting, error handling
│   ├── models/              # Mongoose schemas (User, Order, Wallet, Complaint, etc.)
│   ├── routes/              # Express API route declarations
│   ├── utils/               # Token hashing, OTP generation, pagination helpers
│   ├── .env.example         # Backend environment template
│   ├── package.json
│   └── server.js            # Express & Socket.IO entry point
├── frontend/
│   ├── src/
│   │   ├── api/             # Axios API client functions
│   │   ├── components/      # UI components (Navbar, Cards, Modals, Pagination)
│   │   ├── context/         # AuthContext, SocketContext, ThemeContext
│   │   ├── hooks/           # Custom React hooks
│   │   ├── pages/           # Home, Login, Register, Dashboard, OrderDetails, Admin, Profile
│   │   ├── App.jsx          # App routing and layout
│   │   └── main.jsx         # React entry point
│   ├── .env.example         # Frontend environment template
│   ├── package.json
│   ├── vite.config.js
│   └── tailwind.config.js
├── README.md
└── .gitignore
```

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (20.19+ on the 20.x line, or 22.12+)
- [MongoDB](https://www.mongodb.com/) (replica set or sharded cluster for wallet writes, including a single-node replica set for local development). The API returns `503` for wallet writes against a standalone server.
- [Git](https://git-scm.com/)

---

### 1. Backend Setup

```bash
# Navigate to the backend directory
cd backend

# Install dependencies
npm install

# Create environment configuration
cp .env.example .env
# Edit .env with your MongoDB URI, JWT secrets, and optional Cloudinary/OAuth keys

# Start development server
npm run dev
# The API server runs at http://localhost:5000
```

---

### 2. Frontend Setup

```bash
# Navigate to the frontend directory
cd frontend

# Install dependencies
npm install

# Create environment configuration
cp .env.example .env

# Start development server
npm run dev
# The frontend development app runs at http://localhost:5173
```

---

## 🔐 Environment Variables

### Backend (`backend/.env`)

| Variable | Description | Default / Example |
|---|---|---|
| `PORT` | Express server port | `5000` |
| `NODE_ENV` | Environment mode | `development` |
| `MONGO_URI` | MongoDB replica-set connection string | `mongodb://127.0.0.1:27017/gate2hostel?replicaSet=rs0` |
| `JWT_ACCESS_SECRET` | Secret key for JWT access tokens | Random high-entropy string |
| `JWT_REFRESH_SECRET` | Secret key for JWT refresh tokens | Random high-entropy string |
| `JWT_ACCESS_EXPIRE` | Access token lifetime | `15m` |
| `JWT_REFRESH_EXPIRE` | Refresh token lifetime | `7d` |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID | `your_google_oauth_client_id` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name | `your_cloudinary_name` |
| `CLOUDINARY_API_KEY` | Cloudinary API key | `your_cloudinary_key` |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret | `your_cloudinary_secret` |
| `FRONTEND_URL` | Frontend origin for CORS | `http://localhost:5173` |

### Frontend (`frontend/.env`)

| Variable | Description | Default / Example |
|---|---|---|
| `VITE_API_URL` | Backend API base URL | `http://localhost:5000/api` |
| `VITE_GOOGLE_CLIENT_ID` | Client ID for Google OAuth login | `your_google_client_id` |

---

## 📡 API Overview

| Method | Endpoint | Access | Description |
|---|---|---|---|
| **Auth** | | | |
| `POST` | `/api/auth/register` | Public | Request campus email verification |
| `POST` | `/api/auth/verify-email` | Public | Use the emailed link to verify ownership and set a password |
| `POST` | `/api/auth/resend-verification` | Public | Request another verification link |
| `POST` | `/api/auth/forgot-password` | Public | Request a password-reset link |
| `POST` | `/api/auth/reset-password` | Public | Change the password and invalidate existing sessions |
| `POST` | `/api/auth/login` | Public | Authenticate user & issue tokens |
| `POST` | `/api/auth/google` | Public | Google Single Sign-On |
| `POST` | `/api/auth/refresh` | Refresh cookie | Rotate the refresh cookie and issue an access token |
| `POST` | `/api/auth/logout` | Session | Revoke the current session |
| **Orders** | | | |
| `GET` | `/api/orders` | Authenticated | Paginated order previews with search, filter, and sorting |
| `POST` | `/api/orders` | Student | Create a new delivery request |
| `GET` | `/api/orders/:id` | Authenticated | Fetch order details and show the active OTP to the requester |
| `PUT` | `/api/orders/:id/accept` | Signed-in user other than the requester | Claim an open order |
| `PUT` | `/api/orders/:id/pickup` | Assigned partner | Confirm pickup and activate the OTP |
| `PUT` | `/api/orders/:id/otp/renew` | Requester | Replace an expired code on a picked-up order |
| `PUT` | `/api/orders/:id/deliver` | Assigned partner | Confirm delivery with the OTP. `/complete` remains an alias. |
| `PUT` | `/api/orders/:id/cancel` | Requester or assigned partner | Cancel or release an order before pickup |
| **Profile & Wallet** | | | |
| `GET` | `/api/profile/me` | Authenticated | Retrieve your own profile and wallet balance |
| `GET` | `/api/transactions` | Authenticated | Retrieve wallet transaction ledger |
| **Admin** | | | |
| `GET` | `/api/admin/stats` | Admin | System dashboard metrics & analytics |
| `GET` | `/api/admin/orders` | Admin | Manage all platform orders |
| `GET` | `/api/admin/users` | Admin | User management and moderation |

---

## 🛡️ Security & Production Hardening

- Campus email ownership is required, including for accounts created before verification was introduced. Use **Verify campus email** on the sign-in page. Verification and reset links expire after 30 minutes and can be used once.
- Set `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_FROM`, `EMAIL_USER`, and `EMAIL_PASS` for an authenticated SMTP relay. A credential-free relay is supported on loopback for local testing. The application uses TLS for a remote relay and builds links from `FRONTEND_URL`.
- Google sign-in needs matching configured OAuth client IDs on the frontend and backend. Google Workspace proof for the campus domain can establish ownership directly. Eligible addresses without that proof use the campus inbox flow.
- Set `FRONTEND_URL` to the exact frontend origin. Production requires HTTPS and distinct JWT secrets of at least 32 bytes. Set `TRUST_PROXY_HOPS` only when the API is reachable through that number of trusted reverse proxies.
- Image uploads accept JPEG, PNG, and WebP up to 5 MB. Production requires Cloudinary credentials. New order attachments are retrieved by the API after a participant check. Previously uploaded public assets retain their existing Cloudinary permissions.

Gate2Hostel incorporates multi-layered defensive security practices:

- **Delivery OTP Confidentiality:** The code is excluded from ordinary MongoDB reads, discovery responses, partner responses, and socket events. Requester-only responses can show a valid, unlocked code.
- **Strict Query Sanitization:** Regex searches escape user input and enforce a 100-character boundary to eliminate Regular Expression Denial of Service (ReDoS).
- **Sort Whitelist:** Database sorting is restricted to explicit allowed tokens (`newest`, `oldest`, `reward_desc`, `reward_asc`), preventing injection.
- **Tiered Rate Limiting:** Dedicated rate limiters on authentication, order creation, wallet transfers, and public endpoints.
- **HTTP Security Headers:** Protected with `helmet` and secured CORS policies matching `FRONTEND_URL`.
- **Environment Isolation:** `.env` secret files are strictly excluded from version control (`.gitignore`).

---

## 🧪 Testing & Quality Assurance

- **Regression & Unit Tests:** Over 66 automated tests covering authentication, order workflows, wallet operations, rate limiting, and pagination.
- **Frontend Linter:** Zero errors verified via `oxlint`.
- **Production Build:** Verified clean Vite production builds (`npm run build`).

```bash
# Run frontend linting
cd frontend && npm run lint

# Run frontend build
cd frontend && npm run build
```

Run backend regression tests from the repository root against a loopback replica set. The tests create and remove uniquely named databases.

```bash
GATE2HOSTEL_TEST_MONGO_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' node --test backend/tests/*.test.js
```

---

## 📄 License

This project is licensed under the MIT License.
