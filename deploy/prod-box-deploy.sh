#!/bin/bash
# PROD box deploy (tandem.it.com): landing backend + website from main.
# Run by ~/deploymentscript.sh on the box AFTER it pulls, so this file is never edited mid-run.
# The website build here skips the Playwright prerender. For the prerendered pages (SEO), run
# deploy/deploy-frontend.sh prod from a laptop after this.
set -e
trap 'sudo service tandem start' EXIT   # the landing backend comes back up even if a build fails
cd /home/ubuntu/tandem_lead_gen

sudo service tandem stop
cd landing_page
sudo mvn clean install -DskipTests

cd ../lead-form-frontend
sudo npm ci --no-audit --no-fund
sudo VITE_TANDEM_API_BASE=https://api.tandem.it.com SITE_URL=https://tandem.it.com npm run build
sudo cp dist/index.html dist/spa.html  # nginx fallback name (1.6)
# An earlier laptop deploy left prerendered pages that load the OLD bundle; drop them so every route gets this build
sudo rm -f /var/www/leadform/{swipe,faq,bengaluru,mumbai}/index.html
sudo cp -r dist/* /var/www/leadform/
echo "Prod deployed"
