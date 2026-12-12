# Start local APIE on Windows

In Windows PowerShell or a VS Code PowerShell terminal on this machine, run:

```powershell
Set-Location "$env:USERPROFILE\.codex\worktrees\apie-phase-6\New Blog"
powershell.exe -NoProfile -File .\scripts\start-apie-local.ps1
```

The launcher uses Node 24 for npm and its child processes, even if your terminal defaults to Node 25. It starts the authenticated loopback MongoDB replica set, then `npm run dev` in `backend` and `npm start` in `redirect`. It waits for the app and API proxy, prints log paths and process IDs, and leaves the processes running. Use the printed process IDs to stop the services you started, or stop the frontend and backend process trees through Task Manager and shut down MongoDB before restarting. If a required port is occupied, the launcher stops and names the port.

- App and login: [http://localhost:3000/login](http://localhost:3000/login)
- Private seller listings: [http://localhost:3000/seller/bookmark-listings](http://localhost:3000/seller/bookmark-listings)
- Backend health: [http://127.0.0.1:5000/health](http://127.0.0.1:5000/health)
- Logs: `%USERPROFILE%\.codex\local-data\apie-dev-mongo\startup-logs`

The default ports support the original Phase 4 profile. Use a separate data directory and free ports to run Phase 6 alongside it. For example:

```powershell
powershell.exe -NoProfile -File .\scripts\start-apie-local.ps1 -MongoData <phase-5-data-directory> -MongoPort 27619 -ApiPort 5600 -WebPort 3600
```

Initialize that replica set with its selected MongoDB port. Update `MONGODB_URI`, `PORT`, `FRONTEND_URL`, `PUBLIC_SITE_URL` and `BACKEND_PUBLIC_URL` in Phase 6's ignored `backend/.env` to match. The launcher uses a same-origin Vite proxy for the selected API port. For commerce, use the additive setup and optional feature flag in the [commerce runbook](COMMERCE_RUNBOOK.md). Apply the current scoped setup and indexes from the [operations runbook](OPERATIONS_RUNBOOK.md) before launching a database prepared at an earlier checkpoint.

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
