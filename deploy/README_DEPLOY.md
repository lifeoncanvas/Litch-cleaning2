# Deploying lichtmarketinglimited.org

How to run the website (React build) and the Spring Boot API on a Linux VPS
(Ubuntu 22.04/24.04 or Debian 12). The database is managed PostgreSQL.

```
Browsers ──HTTPS──► nginx ─┬─ /        ► /var/www/lichtmarketinglimited.org/frontend (React build)
                           └─ /api/    ► http://127.0.0.1:8081/api/ (Spring Boot, user "licht")
                                                     │
                                                     ▼
                                              PostgreSQL (managed)
```

## 1. DNS
Point `@` and `www` A records at the VPS public IP.

## 2. Server setup
Copy this `deploy/` folder to the server, then from inside it:
```bash
sudo bash setup-vps.sh
```
This installs Java 21, nginx and certbot, turns on the firewall, creates the
unprivileged `licht` service user, installs the nginx config and the systemd unit,
and creates `/etc/licht/backend.env` from `backend.env.example`.

## 3. Configure the backend
```bash
sudoedit /etc/licht/backend.env
```
Fill in every value marked REQUIRED: database URL and login, a new random
`APP_JWT_SECRET`, mail settings, PayPal credentials and webhook id, and the first
admin's email and password. After the first successful start, delete the
`INITIAL_ADMIN_PASSWORD` line; the admin account stays.

Never put secrets in the unit file, in this repository or in chat. Keep
`PAYPAL_MODE=sandbox` until a full sandbox payment and refund have been tested.

## 4. Upload the build
Build locally (`npm run build` in the frontend, `mvn -DskipTests package` in the
backend), then upload with your own SSH user:
```bash
scp -r build/* USER@SERVER:/tmp/frontend/
scp target/housing-cleaning-backend-*.jar USER@SERVER:/tmp/app.jar
```
On the server:
```bash
sudo rsync -a --delete /tmp/frontend/ /var/www/lichtmarketinglimited.org/frontend/
sudo install -o licht -g licht -m 640 /tmp/app.jar /opt/licht/backend/app.jar
```

## 5. HTTPS and start
```bash
sudo certbot --nginx -d lichtmarketinglimited.org -d www.lichtmarketinglimited.org
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl restart licht-backend
sudo journalctl -u licht-backend -f      # look for "PayPal mode: ..." and no errors
```

## 6. Check
- `https://lichtmarketinglimited.org` loads with a valid certificate.
- `curl -sI https://lichtmarketinglimited.org | grep -i -E 'strict-transport|content-security|server'`
  shows the security headers and `Server: nginx` with no version.
- `https://lichtmarketinglimited.org/api/health` returns `{"status":"UP"...}`.
- The admin portal is at `https://lichtmarketinglimited.org/admin`. Sign in with the
  admin account you configured. Admin accounts are created only on the server,
  never through the website.
