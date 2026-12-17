# Start local APIE on Windows

## Keep the two profiles separate

Keep the regular application's `backend/.env` and `redirect/.env` in the main checkout. Leave `CATALOG_APIE_ENABLED=false` and `CATALOG_APIE_COMMERCE_ENABLED=false` there. Run `npm run dev` in `backend` and `npm start` in `redirect` for the regular application. Check the database and provider destinations before starting it.

Use a separate worktree and browser profile for APIE rehearsals. The prepared integration checkout uses its own ignored environment files, local MongoDB on 27622, backend on 5603 and frontend on 3603. The checkout runs its own Git revision. Changes in the main directory do not automatically carry over.

When all three test ports are free, start the prepared profile in PowerShell.

```powershell
Set-Location "$env:USERPROFILE\.codex\worktrees\apie-integration\New Blog"
$data = Get-Content "$env:USERPROFILE\.codex\local-data\apie-integration\launcher-path.txt"
powershell.exe -NoProfile -File .\scripts\start-apie-local.ps1 -MongoData $data -MongoPort 27622 -ApiPort 5603 -WebPort 3603
```

If the prepared MongoDB is already running, use two fresh PowerShell terminals instead. Start only the services that are stopped.

```powershell
Set-Location "$env:USERPROFILE\.codex\worktrees\apie-integration\New Blog\backend"
$env:BACKEND_BIND_HOST = '127.0.0.1'
npm run dev
```

```powershell
Set-Location "$env:USERPROFILE\.codex\worktrees\apie-integration\New Blog\redirect"
$env:APIE_LOCAL_PROXY_PORT = '5603'
npm start -- --host 127.0.0.1 --port 3603 --strictPort
```

Check [APIE readiness](http://127.0.0.1:5603/ready) and open [the test login](http://localhost:3603/login). Use only synthetic accounts. The following examples use the default ports for a **separate test checkout**. Never replace the regular application's configuration with these examples.

### Test the current Add Product UI against the isolated backend

Leave the isolated backend running on 5603. If an older frontend occupies port 3603, stop only that frontend. In the **main checkout**, run the following instead of starting the test worktree's frontend.

```powershell
Set-Location .\redirect
npm run start:apie
```

The rehearsal frontend ignores the main app's Vite environment files, uses a separate dependency cache and proxies to loopback port 5603. Sign in with the synthetic seller in a separate browser profile. Open [Add Product](http://localhost:3603/seller/add-product), select **Physical Product**, then choose a guided type and **Start guided listing**. The catalog supplies the currently active types. Validate and submit for QC in the same session. Suggestions require confirmation. These submissions stay private and never call the standard Publish endpoint.

On the regular app, physical products use the category-first editor and optional specification templates. The existing Save, Save as a draft and Publish actions still use the regular product workflow. Template fields are stored as product specifications. They do not create approved catalog records. If a device copy is restored, finish or cancel that copy before starting a new guided listing.

## Separate development terminals

Install Node.js 24 LTS with npm and run `npm ci --no-audit --no-fund` once from the repository root. The root lockfile covers both workspaces. The development scripts use Node 24 or the bundled Windows Node 24 at `%USERPROFILE%\.codex\tooling\node-24.24.0\node.exe` when available. The bundled fallback lets an existing system npm start development without changing the system Node installation. Use Node 24 with npm for workspace installs and builds.

Prepare the authenticated loopback replica set and scoped account in [one-time setup](#one-time-setup-for-another-machine-or-checkout). Configure the APIE backend in the ignored `backend/.env` using the values below. Match the MongoDB port to the selected profile. Set `FRONTEND_URL` and `PUBLIC_SITE_URL` to `http://localhost:3000`. In development, `PORT=5000` and `BACKEND_PUBLIC_URL=http://localhost:5000` keep the server on loopback without a separate bind setting. In the ignored `redirect/.env`, set `REACT_APP_API_URL=` so Vite proxies to port 5000. Keep provider credentials out of the isolated profile. Enable `CATALOG_APIE_COMMERCE_ENABLED=true` only if you need the offline checkout rehearsal.

On the machine with the prepared integration fixture, start MongoDB in a separate PowerShell terminal if port 27622 is free.

```powershell
$data = Get-Content "$env:USERPROFILE\.codex\local-data\apie-integration\launcher-path.txt"
$mongo = "$env:USERPROFILE\.codex\tooling\mongodb-win32-x86_64-windows-7.0.28\bin\mongod.exe"
& $mongo --dbpath $data --replSet apie_local_rs --bind_ip 127.0.0.1 --port 27622 --keyFile (Join-Path $data 'mongo-keyfile') --auth --wiredTigerCacheSizeGB 0.25
```

From the repository root, in separate PowerShell or VS Code terminals, run the backend and frontend commands.

```powershell
cd backend
npm run dev
```

```powershell
cd redirect
npm start
```

Open [the app](http://localhost:3000/login) and check [API readiness](http://127.0.0.1:5000/ready). The frontend startup synchronizes the display version from `redirect/package.json`. The frontend listens on loopback by default. A LAN rehearsal can explicitly pass `npm start -- --host 0.0.0.0`. Production APIE flags stay off.

## Optional combined launcher

From the APIE worktree root in Windows PowerShell, run the launcher.

```powershell
powershell.exe -NoProfile -File .\scripts\start-apie-local.ps1
```

The launcher uses Node 24 for npm and its child processes, even if your terminal defaults to Node 25. It starts the authenticated loopback MongoDB replica set, then `npm run dev` in `backend` and `npm start` in `redirect`. It waits for the app and API proxy, prints log paths and process IDs, and leaves the processes running. Use the printed process IDs to stop the services you started, or stop the frontend and backend process trees through Task Manager and shut down MongoDB before restarting. If a required port is occupied, the launcher stops and names the port.

- App and login: [http://localhost:3000/login](http://localhost:3000/login)
- Private seller listings: [http://localhost:3000/seller/bookmark-listings](http://localhost:3000/seller/bookmark-listings)
- Backend health: [http://127.0.0.1:5000/health](http://127.0.0.1:5000/health)
- Logs: `%USERPROFILE%\.codex\local-data\apie-dev-mongo\startup-logs`

Use a dedicated profile in a new worktree. Pass its initialized data directory with `-MongoData` and choose distinct free ports with `-MongoPort`, `-ApiPort` and `-WebPort`. Phase 7 used MongoDB port 27621, API port 5602 and web port 3602. Initialize that replica set with the chosen MongoDB port. Update `MONGODB_URI`, `PORT`, `FRONTEND_URL`, `PUBLIC_SITE_URL` and `BACKEND_PUBLIC_URL` in the worktree's ignored `backend/.env` to match. The launcher uses a same-origin Vite proxy for the selected API port. For commerce, use the additive setup and optional flag in the [commerce runbook](COMMERCE_RUNBOOK.md). Apply the current scoped setup and indexes from the [operations runbook](OPERATIONS_RUNBOOK.md) before launching a database prepared at an earlier checkpoint.

For the existing default profile on this machine, use the local `apie_local_seller` account. Open the private credentials file in VS Code and use its password:

```powershell
code "$env:USERPROFILE\.codex\local-data\apie-dev-mongo\seller-login.txt"
```

## One-time setup for another machine or checkout

1. Install Node.js 24 LTS with npm. From the worktree root, confirm `node --version` starts with `v24.` and run `npm.cmd ci --no-audit --no-fund`. This installs all workspaces from the root lockfile. The launcher also accepts `-NodeExe` and `-NpmCli` for a standalone Node installation.
2. Install MongoDB and prepare a dedicated single-member replica set named `apie_local_rs` at `127.0.0.1:27019`. Enable authentication with a local key file named `mongo-keyfile` in its data directory. Provision the rehearsal database, scoped roles, Bookmark and Notebook schemas, and SKU certification using the [setup sequence](IMPLEMENTATION_PLAN.md#run-and-rollback) and [governance runbook](GOVERNANCE_RUNBOOK.md). Name the runtime MongoDB user `catalogDevRuntime` and use a generated URL-safe password. For browser login in this disposable instance, give that runtime user an additional local role with `update` on the `users` collection so login can save `lastActive`. Create a synthetic, enabled seller account and keep its password outside Git.
3. Create an ignored `backend/.env` with the following keys. Replace the MongoDB and secret placeholders with fresh values. Generate each secret independently with Node 24 using `node -p "require('node:crypto').randomBytes(48).toString('base64url')"`. Store setup and governance credentials separately. The launcher refuses provider credentials, remote database URIs, and unexpected environment keys. The Groq value below is a placeholder needed by an existing startup constructor.

   ```dotenv
   NODE_ENV=development
   PORT=5000
   MONGODB_URI=mongodb://catalogDevRuntime:<LOCAL_PASSWORD>@127.0.0.1:27019/lekhon_catalog_rehearsal?directConnection=true
   JWT_SECRET=<GENERATE>
   JWT_EXPIRE=7d
   ENCRYPTION_KEY=<GENERATE>
   API_KEY_HASH_SECRET=<GENERATE>
   VERIFICATION_CODE_PEPPER=<GENERATE>
   TWO_FACTOR_SECRET=<GENERATE>
   TEMPORARY_STATE_SECRET=<GENERATE>
   CONTENT_VIEW_HASH_SECRET=<GENERATE>
   FRONTEND_URL=http://localhost:3000
   PUBLIC_SITE_URL=http://localhost:3000
   BACKEND_PUBLIC_URL=http://localhost:5000
   CATALOG_APIE_ENABLED=true
   CATALOG_PHYSICAL_PILOT_ENABLED=false
   CATALOG_PILOT_SELLER_SKU_ENFORCED=true
   CHAT_SOCKET_LOAD_WORKER=true
   QUEUE_ENABLED=false
   GROQ_API_KEY=local-offline-no-provider-access
   ```

4. Start the app with the launcher. Pass `-MongoExe` and `-MongoData` if the MongoDB executable or data directory differs from the defaults in the script. For the frontend, leave `REACT_APP_API_URL` and `REACT_APP_SENTRY_DSN` unset or empty in development so Vite uses the local API proxy.

This profile uses the app's existing development guard to keep unrelated background jobs off. It is for private APIE workflow development. Use distinct, fresh credentials for each new rehearsal database.
