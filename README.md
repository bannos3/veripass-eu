# VeriPass EU — Digital Product Passport (ESPR) & EU GPSR Compliance SaaS

Self-serve EU General Product Safety Regulation (Regulation (EU) 2023/988 Article 19) and Digital Product Passport (ESPR) generator for Etsy, Shopify, and independent e-commerce brands.

## Features
- **Multi-Tenant Merchant Accounts & Session Auth** (`server/db.js`, `server/index.js`)
- **Split-Pane Compliance Studio** with live 7-point EU GPSR & ESPR readiness gauge (`0–100%`)
- **3 Deliverable Outputs per SKU:**
  1. Hosted 5-Language Public Consumer Digital Product Passport (`/p/:sku` in `EN`, `DE`, `FR`, `ES`, `IT`) with W3C / GS1 JSON-LD schema
  2. Print-Ready Vector QR Code Labels (`A4 24-Up Sticker Sheet` & `SVG Download`)
  3. 1-Click Copy-Paste Disclosure Blocks for Etsy ("Product Safety") & Shopify Product Accordions
- **Automatic 3-SKU Free Tier Paywall & Stripe / Lemon Squeezy Webhook (`POST /api/webhooks/payment`)**
- **Programmatic SEO Free Micro-Tools** (`/tools/etsy-eu-gpsr-safety-generator`, `/tools/shopify-digital-product-passport-qr`, `/tools/candle-en15494-clp-label-generator`) + `/sitemap.xml`
- **Legal Liability Shield** (`/legal`)

## 1-Click Cloud Deployment (Render.com or Railway.app)
This repository includes a `Dockerfile` and `render.yaml` blueprint.
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Persistent Volume Mount:** `/app/data` (stores `veripass.db` SQLite database)
