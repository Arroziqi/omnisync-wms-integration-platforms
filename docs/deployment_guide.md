# Deployment status

Only the landing page with the demo is deployed, on Vercel. The API, the workers and the live dashboard have not been deployed anywhere.

## What works

`docker compose up -d --build` starts PostgreSQL, Redis, the mock marketplace, the API, the dashboard and Nginx on one machine. CI builds and checks this setup on every pull request.

```bash
cp .env.example .env
docker compose up -d --build
docker compose run --rm seed
```

| Address | Service |
| :--- | :--- |
| http://localhost:3000 | Dashboard |
| http://localhost | Dashboard and API through Nginx |
| http://localhost:3001/health | API health check |

`NEXT_PUBLIC_API_URL` is compiled into the dashboard. Rebuild the `web` image after changing it.

## What is missing for production

`docker-compose.prod.yml`, `nginx/nginx.prod.conf`, `scripts/deploy-env.sh` and the staging workflow are drafts. They have never completed a deployment. At least this is missing:

1. **Migrations.** With `NODE_ENV=production` the API does not create tables, and `apps/api/src/database/migrations` does not cover all of them. `deploy-env.sh` stops at its migration step.
2. **First admin user.** The seed is for development and refuses to run in production.
3. **Marketplace calls.** The production file sets `MARKETPLACE_MODE=live`, where order and listing calls are not implemented.
4. **Staging workflow.** `.github/workflows/staging-deploy.yml` is rejected by GitHub as invalid, because it reads secrets in an `if` condition.

## Backup and restore

`scripts/backup-db.sh` writes a compressed dump of the Compose database to `/opt/omnisync/backups` on a server. To restore one into the local setup:

```bash
docker compose stop api
gunzip -c <file>.sql.gz | docker exec -i omnisync-postgres psql -U omnisync -d omnisync_db
docker compose start api
```

Restore into an empty database. A backup and restore has not been rehearsed.
