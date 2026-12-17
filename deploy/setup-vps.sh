#!/bin/bash
# ==============================================================================
# VPS provisioning for lichtmarketinglimited.org (Ubuntu 22.04/24.04, Debian 12)
# Run from the deploy/ folder as root: sudo bash setup-vps.sh
#
# The database is managed PostgreSQL (e.g. Supabase); nothing is installed locally.
# No passwords are set or printed by this script.
# ==============================================================================
set -euo pipefail

echo "--> Updating packages and installing Java 21, nginx, certbot, ufw"
apt update && apt upgrade -y
apt install -y openjdk-21-jre-headless nginx certbot python3-certbot-nginx curl ufw

echo "--> Firewall: SSH and HTTPS/HTTP only (the API port 8081 stays private)"
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "--> Service user and folders"
id -u licht >/dev/null 2>&1 || useradd --system --home /opt/licht --shell /usr/sbin/nologin licht
install -d -o licht -g licht -m 750 /opt/licht/backend /opt/licht/backend/logs
install -d -o root -g licht -m 750 /etc/licht
install -d -m 755 /var/www/lichtmarketinglimited.org/frontend /var/www/certbot

if [ ! -f /etc/licht/backend.env ]; then
  install -o root -g licht -m 640 backend.env.example /etc/licht/backend.env
  echo "    Created /etc/licht/backend.env - fill in every REQUIRED value before starting."
fi

echo "--> nginx"
install -d /etc/nginx/snippets
cp security-headers.conf /etc/nginx/snippets/licht-security-headers.conf
cp nginx.conf /etc/nginx/sites-available/lichtmarketinglimited.org
ln -sf /etc/nginx/sites-available/lichtmarketinglimited.org /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default

echo "--> systemd"
cp licht-backend.service /etc/systemd/system/licht-backend.service
systemctl daemon-reload
systemctl enable licht-backend

cat <<'NEXT'
==========================================================
 Base setup complete. Next:
 1. Edit /etc/licht/backend.env (sudoedit /etc/licht/backend.env).
 2. Copy the backend jar to /opt/licht/backend/app.jar (owner licht).
 3. Copy the React build/ contents to /var/www/lichtmarketinglimited.org/frontend/.
 4. sudo certbot --nginx -d lichtmarketinglimited.org -d www.lichtmarketinglimited.org
 5. sudo nginx -t && sudo systemctl reload nginx
 6. sudo systemctl start licht-backend && sudo journalctl -u licht-backend -f
==========================================================
NEXT
