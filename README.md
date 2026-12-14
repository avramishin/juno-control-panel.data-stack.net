# Juno Control Panel

Juno is a desktop operations dashboard for one Vakotrade trader account. The browser uses a same-origin NestJS API and WebSocket. The backend communicates with the exchange through fixed GraphQL operations over HTTP and a shared price subscription.

## Development

1. Use Node.js 22.12 or later and create an empty MySQL database with a user that can run schema migrations.
2. Run `npm ci` and copy `.env.example` to `.env`. Set the database connection, and generate a local encryption key with `openssl rand -base64 32`.
3. Run `npm run start:dev` and open [Juno on localhost](http://127.0.0.1:3000). When there are no administrators, the login page redirects to setup. Enter the trader API credentials and the first administrator's credentials. Scan the generated QR code and verify the authenticator code to complete setup.
4. Run `npm run check` to verify the TypeScript build and regression tests.

Select **DEV Server** for the default development exchange. Setup and Exchange connection also offer **NEXUS LIVE**, **NEXUS UAT**, **DEMO UAT**, and **DEMO LIVE**. Provision an active trader key for the selected environment, authorize Juno's egress IP on the exchange, and give the key the permissions required by the enabled operations. The setup check verifies authenticated trader identity and access to the MAIN wallet. Test crypto and fiat withdrawals against the specific payment routes configured in staging, including a key with withdrawal MFA enabled.

## Production

Run the app behind HTTPS with the correct trust proxy hops. Preserve the browser-facing `Host` header at the reverse proxy. Juno permits the five preset exchange endpoints. Existing non-preset connections use the legacy HTTPS host allowlist in `EXCHANGE_ALLOWED_HOSTS`. Set `SSM_PARAMETER_PATH` or the service/environment pair. The app reads `DATA_ENCRYPTION_KEY` from the AWS SSM SecureString at startup. Keep that key available for backups and restores. Cookie security is enforced in production.

Complete initial setup on a trusted network before opening the service to users. The wizard and its endpoints are available while the administrators table is empty. Invites expire after 48 hours and can be revoked. A reset of administrator MFA revokes the administrator's sessions and requires TOTP enrollment after their next password check.

If the exchange requires a withdrawal code, the operator enters a separate TOTP from the trader account. The dashboard records whether each submission was accepted or needs reconciliation. Withdrawals and conversions with an uncertain outcome can be checked by reference. For uncertain transfers, consult the exchange's wallet transfer history using the operation time, wallets, currency and amount before resubmitting.
