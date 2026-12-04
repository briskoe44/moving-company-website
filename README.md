# Moving Company Full-Stack Website (Node.js + Express + Stripe)

A complete, ready-to-deploy moving company website featuring an interactive instant quote calculator, embedded on-site Stripe deposit checkout, and an admin dispatch portal.

## Included Files
- `server.js` – Express backend, server-side quote calculation engine, Stripe PaymentIntent API, and booking storage.
- `public/index.html` – Customer-facing landing page, service showcase, live quote calculator, and embedded Stripe checkout.
- `public/admin.html` – Password-protected dispatch dashboard to view reservations and update job statuses.
- `public/styles.css` – Responsive modern stylesheet.
- `public/app.js` – Frontend quote synchronization and Stripe Elements integration.
- `package.json` – Dependencies and start script for Railway.

## Deployment Steps (GitHub + Railway)
1. Upload all files in this folder to a new GitHub repository.
2. Create a new project in Railway and select **Deploy from GitHub repo**.
3. Open your Railway service **Variables** tab and add:
   - `STRIPE_SECRET_KEY` (from your Stripe Dashboard -> Developers -> API keys)
   - `STRIPE_PUBLISHABLE_KEY` (from your Stripe Dashboard -> Developers -> API keys)
   - `ADMIN_PASSWORD` (choose a strong password for `/admin.html`)
   - `COMPANY_NAME` (e.g., `Your Moving Company Name`)
   - `COMPANY_PHONE` (your business phone number)
4. Railway will automatically run `npm install` and `npm start`.
