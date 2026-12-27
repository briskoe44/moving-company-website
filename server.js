require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Persistent storage directory (mount Railway Volume at /data)
const DATA_DIR = fs.existsSync('/data') ? '/data' : path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_FILE = path.join(DATA_DIR, 'qudra_db.json');

function readDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const initial = { quotes: [], inquiries: [], reviews: [], pricing: null };
      fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
      return initial;
    }
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return {
      quotes: Array.isArray(parsed.quotes) ? parsed.quotes : [],
      inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      pricing: parsed.pricing || null
    };
  } catch (err) {
    console.error('DB read error:', err);
    return { quotes: [], inquiries: [], reviews: [], pricing: null };
  }
}

function writeDB(data) {
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2));
  fs.renameSync(tmpFile, DB_FILE);
}

function formatPhoneHref(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits ? `tel:${digits}` : 'tel:8005550199';
}

function getReviewUrl() {
  const explicitUrl = (process.env.GOOGLE_REVIEW_URL || '').trim();
  if (explicitUrl) return explicitUrl;

  const placeId = (process.env.GOOGLE_PLACE_ID || '').trim();
  if (placeId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      process.env.COMPANY_NAME || 'QUDRA Integrated Services'
    )}&query_place_id=${encodeURIComponent(placeId)}`;
  }

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    process.env.COMPANY_NAME || 'QUDRA Integrated Services'
  )}`;
}

// Public runtime config from Railway variables
app.get('/api/config', (req, res) => {
  const companyName = process.env.COMPANY_NAME || 'QUDRA Integrated Services';
  const companyTagline = process.env.COMPANY_TAGLINE || '24/7 MOVING, CLEANING & JUNK REMOVAL';
  const companyPhone = process.env.COMPANY_PHONE || '(800) 555-0199';
  const companyEmail = process.env.COMPANY_EMAIL || 'dispatch@hirequdra.com';

  res.json({
    companyName,
    companyTagline,
    companyPhone,
    companyPhoneHref: formatPhoneHref(companyPhone),
    companyEmail,
    reviewUrl: getReviewUrl(),
    stripeEnabled: Boolean(process.env.STRIPE_PUBLISHABLE_KEY && process.env.STRIPE_SECRET_KEY),
    stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
    dispatchBaseAddress: process.env.DISPATCH_BASE_ADDRESS || 'Los Angeles, CA',
    travelBaseFee: Number(process.env.TRAVEL_BASE_FEE || 35),
    includedDispatchMiles: Number(process.env.TRAVEL_INCLUDED_MILES || 25),
    travelPerMile: Number(process.env.TRAVEL_PER_MILE || 1.25),
    rates: {
      truck: { 2: Number(process.env.RATE_TRUCK_2 || 115), 3: Number(process.env.RATE_TRUCK_3 || 159), 4: Number(process.env.RATE_TRUCK_4 || 205) },
      labor: { 2: Number(process.env.RATE_LABOR_2 || 119), 3: Number(process.env.RATE_LABOR_3 || 159), 4: Number(process.env.RATE_LABOR_4 || 199) }
    }
  });
});

// Address autocomplete proxy (Nominatim)
app.get('/api/places/autocomplete', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.json({ suggestions: [] });

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=us&limit=6&q=${encodeURIComponent(q)}`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'QUDRA-WebApp/1.0 (dispatch@hirequdra.com)',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return res.json({ suggestions: [] });
    const items = await r.json();
    const suggestions = (items || []).map((item) => ({
      label: item.display_name,
      lat: parseFloat(item.lat),
      lon: parseFloat(item.lon)
    }));
    res.json({ suggestions });
  } catch (err) {
    res.json({ suggestions: [] });
  }
});

// Reverse geocode coordinates -> nearby street / neighborhood for "Approximate Location"
app.post('/api/reverse-geocode', async (req, res) => {
  const lat = Number(req.body?.lat);
  const lon = Number(req.body?.lon);

  try {
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=17&addressdetails=1`;
      const r = await fetch(url, {
        headers: {
          'User-Agent': 'QUDRA-WebApp/1.0 (dispatch@hirequdra.com)',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        signal: AbortSignal.timeout(6500)
      });
      if (r.ok) {
        const data = await r.json();
        const a = data.address || {};
        const street = a.road || a.pedestrian || a.neighbourhood || a.suburb || '';
        const city = a.city || a.town || a.village || a.county || '';
        const state = a.state || '';
        const zip = a.postcode || '';
        const parts = [street ? `Near ${street}` : '', city, state, zip].filter(Boolean);
        const formatted = parts.length >= 2 ? parts.join(', ') : data.display_name;
        if (formatted) {
          return res.json({ ok: true, address: formatted, lat, lon });
        }
      }
    }

    // Fallback: IP-based approximate city/state if GPS coordinates failed
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const ipUrl = forwarded ? `https://ipapi.co/${encodeURIComponent(forwarded)}/json/` : 'https://ipapi.co/json/';
    const ipRes = await fetch(ipUrl, { signal: AbortSignal.timeout(5000) });
    if (ipRes.ok) {
      const ipData = await ipRes.json();
      if (ipData && ipData.city) {
        const approx = [ipData.city, ipData.region_code || ipData.region, ipData.postal].filter(Boolean).join(', ');
        return res.json({
          ok: true,
          address: `Approx. ${approx}`,
          lat: ipData.latitude || null,
          lon: ipData.longitude || null
        });
      }
    }

    res.status(400).json({ ok: false, error: 'Unable to detect nearby street. Please type your city or ZIP.' });
  } catch (err) {
    res.status(500).json({ ok: false, error: 'Location lookup timed out. Please enter your city or ZIP.' });
  }
});

// Driving distance calculation (OSRM + Haversine fallback)
app.post('/api/distance', async (req, res) => {
  const { origin, destination, originCoords, destCoords } = req.body || {};

  async function resolveCoords(text, coords) {
    if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
      return coords;
    }
    if (!text) return null;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=us&limit=1&q=${encodeURIComponent(text)}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': 'QUDRA-WebApp/1.0 (dispatch@hirequdra.com)' },
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return null;
    const list = await r.json();
    if (!list || !list[0]) return null;
    return { lat: parseFloat(list[0].lat), lon: parseFloat(list[0].lon) };
  }

  try {
    const c1 = await resolveCoords(origin, originCoords);
    const c2 = await resolveCoords(destination, destCoords);
    if (!c1 || !c2) {
      return res.json({ ok: false, miles: 10, source: 'fallback' });
    }

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${c1.lon},${c1.lat};${c2.lon},${c2.lat}?overview=false`;
    const r = await fetch(osrmUrl, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const data = await r.json();
      const meters = data?.routes?.[0]?.distance;
      if (Number.isFinite(meters)) {
        const miles = Math.max(1, Math.round((meters / 1609.344) * 10) / 10);
        return res.json({ ok: true, miles, source: 'osrm' });
      }
    }

    // Haversine fallback * 1.22 road factor
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 3958.8;
    const dLat = toRad(c2.lat - c1.lat);
    const dLon = toRad(c2.lon - c1.lon);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(c1.lat)) * Math.cos(toRad(c2.lat)) * Math.sin(dLon / 2) ** 2;
    const straight = 2 * R * Math.asin(Math.sqrt(a));
    const miles = Math.max(1, Math.round(straight * 1.22 * 10) / 10);
    res.json({ ok: true, miles, source: 'estimate' });
  } catch (err) {
    res.json({ ok: false, miles: 10, source: 'fallback' });
  }
});

// Self-hosted persistent Google Reviews feed
app.get('/api/reviews', (req, res) => {
  const db = readDB();
  const reviews = db.reviews || [];
  const totalCount = reviews.length;
  const avgRating =
    totalCount > 0
      ? Number((reviews.reduce((sum, item) => sum + Number(item.rating || 5), 0) / totalCount).toFixed(1))
      : null;

  res.json({
    live: true,
    source: 'persistent-store',
    businessName: process.env.COMPANY_NAME || 'QUDRA Integrated Services',
    rating: avgRating,
    userRatingsTotal: totalCount,
    reviews,
    reviewUrl: getReviewUrl()
  });
});

// Service Area Check
app.post('/api/check-area', (req, res) => {
  const location = String(req.body?.location || '').trim();
  if (!location) {
    return res.status(400).json({ ok: false, error: 'Enter a city, state, or ZIP code.' });
  }
  const upper = location.toUpperCase();
  const isNV = /\bNV\b|NEVADA|LAS VEGAS|HENDERSON|RENO|SPARKS|NORTH LAS VEGAS|89\d{3}/.test(upper);
  const isCA = /\bCA\b|CALIFORNIA|LOS ANGELES|SAN DIEGO|SAN MARCOS|SAN FRANCISCO|SAN JOSE|SACRAMENTO|FRESNO|IRVINE|ANAHEIM|OAKLAND|9[0-6]\d{3}/.test(upper);

  if (isCA || isNV) {
    return res.json({
      ok: true,
      covered: true,
      message: `Yes! 24/7 Moving, Cleaning & Hauling dispatch is active in ${location}.`
    });
  }
  return res.json({
    ok: true,
    covered: true,
    message: `Interstate & custom dispatch available for ${location}. Submit below for immediate confirmation.`
  });
});

// Save Instant Quote Booking
app.post('/api/quotes', (req, res) => {
  const body = req.body || {};
  if (!body.fullName || !body.phone) {
    return res.status(400).json({ error: 'Full name and phone number are required.' });
  }

  const isLaborOnly = String(body.serviceType || '') === 'labor-only';
  const minimumHours = isLaborOnly ? 2 : 3;
  const requestedHours = Number(body.estimatedBillableHours || body.selectedHours || 0);
  if (!Number.isFinite(requestedHours) || requestedHours < minimumHours) {
    return res.status(400).json({ error: `This booking type requires a ${minimumHours}-hour minimum.` });
  }
  if (!body.origin || !body.destination || !body.moveDate || !Number.isFinite(Number(body.travelFee))) {
    return res.status(400).json({ error: 'Pickup, drop-off, service date and a calculated travel estimate are required.' });
  }

  const db = readDB();
  const quote = {
    id: 'QDR-' + Date.now().toString(36).toUpperCase(),
    createdAt: new Date().toISOString(),
    status: 'New',
    ...body,
    minimumHours
  };
  db.quotes.unshift(quote);
  writeDB(db);
  res.json({ ok: true, quote });
});

// Favicon route: serves public/favicon.ico if present, otherwise falls back to public/logo.jpg
app.get('/favicon.ico', (req, res) => {
  const icoPath = path.join(__dirname, 'public', 'favicon.ico');
  const jpgPath = path.join(__dirname, 'public', 'logo.jpg');
  if (fs.existsSync(icoPath)) {
    return res.sendFile(icoPath);
  }
  if (fs.existsSync(jpgPath)) {
    return res.type('image/jpeg').sendFile(jpgPath);
  }
  res.status(404).end();
});

// Save  Dispatch Inquiry
app.post('/api/contact', (req, res) => {
  const body = req.body || {};
  if (!body.fullName || !body.phone || !body.message) {
    return res.status(400).json({ error: 'Full name, phone number, and message are required.' });
  }

  const db = readDB();
  const inquiry = {
    id: 'MSG-' + Date.now().toString(36).toUpperCase(),
    createdAt: new Date().toISOString(),
    status: 'Open',
    ...body
  };
  db.inquiries.unshift(inquiry);
  writeDB(db);
  res.json({ ok: true, inquiry });
});

// Admin Endpoints
function requireAdmin(req, res, next) {
  const expected = process.env.ADMIN_PASSWORD || '';
  const provided = req.headers['x-admin-password'] || req.query.password || '';
  if (!expected || provided !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

app.get('/api/admin/data', requireAdmin, (req, res) => {
  const db = readDB();
  res.json({ quotes: db.quotes, inquiries: db.inquiries, reviews: db.reviews });
});

app.post('/api/admin/reviews', requireAdmin, (req, res) => {
  const { author_name, rating, relative_time_description, text } = req.body || {};
  if (!author_name || !text) {
    return res.status(400).json({ error: 'Reviewer name and review text are required.' });
  }

  const clampedRating = Math.max(1, Math.min(5, Number(rating) || 5));
  const db = readDB();
  const review = {
    id: 'REV-' + Date.now().toString(36).toUpperCase(),
    author_name: String(author_name).trim(),
    rating: clampedRating,
    relative_time_description: String(relative_time_description || 'Verified Google Review').trim(),
    text: String(text).trim(),
    createdAt: new Date().toISOString()
  };
  db.reviews.unshift(review);
  writeDB(db);
  res.json({ ok: true, review });
});

app.delete('/api/admin/reviews/:id', requireAdmin, (req, res) => {
  const db = readDB();
  const before = db.reviews.length;
  db.reviews = db.reviews.filter((r) => r.id !== req.params.id);
  if (db.reviews.length === before) {
    return res.status(404).json({ error: 'Review not found' });
  }
  writeDB(db);
  res.json({ ok: true });
});

app.patch('/api/admin/quotes/:id', requireAdmin, (req, res) => {
  const db = readDB();
  const item = db.quotes.find((q) => q.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Quote not found' });
  if (req.body.status) item.status = req.body.status;
  writeDB(db);
  res.json({ ok: true, quote: item });
});

app.patch('/api/admin/inquiries/:id', requireAdmin, (req, res) => {
  const db = readDB();
  const item = db.inquiries.find((i) => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Inquiry not found' });
  if (req.body.status) item.status = req.body.status;
  writeDB(db);
  res.json({ ok: true, inquiry: item });
});

// Clean route for /contact
app.get('/contact', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'contact.html'));
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`QUDRA server running on port ${PORT}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, closing HTTP server cleanly...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
