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
      const initial = { quotes: [], inquiries: [], pricing: null };
      fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
      return initial;
    }
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return {
      quotes: Array.isArray(parsed.quotes) ? parsed.quotes : [],
      inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : [],
      pricing: parsed.pricing || null
    };
  } catch (err) {
    console.error('DB read error:', err);
    return { quotes: [], inquiries: [], pricing: null };
  }
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

function formatPhoneHref(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits ? `tel:${digits}` : 'tel:8005550199';
}

// Public runtime config from Railway variables
app.get('/api/config', (req, res) => {
  const companyName = process.env.COMPANY_NAME || 'QUDRA Integrated Services';
  const companyTagline = process.env.COMPANY_TAGLINE || '24/7 MOVING, CLEANING & JUNK REMOVAL';
  const companyPhone = process.env.COMPANY_PHONE || '(800) 555-0199';
  const companyEmail = process.env.COMPANY_EMAIL || 'dispatch@hirequdra.com';
  const reviewUrl =
    process.env.GOOGLE_REVIEW_URL ||
    (process.env.GOOGLE_PLACE_ID
      ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(process.env.GOOGLE_PLACE_ID)}`
      : 'https://search.google.com/local/writereview');

  res.json({
    companyName,
    companyTagline,
    companyPhone,
    companyPhoneHref: formatPhoneHref(companyPhone),
    companyEmail,
    reviewUrl,
    stripeEnabled: Boolean(process.env.STRIPE_PUBLISHABLE_KEY && process.env.STRIPE_SECRET_KEY),
    stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || ''
  });
});

// Address autocomplete proxy (Nominatim + fallback)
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

// Live Google Reviews (Supports Places API (New) AND Legacy Places Details)
let cachedReviews = null;
let cachedAt = 0;

app.get('/api/reviews', async (req, res) => {
  const apiKey = (process.env.GOOGLE_PLACES_API_KEY || '').trim();
  const placeId = (process.env.GOOGLE_PLACE_ID || '').trim();
  const reviewUrl =
    process.env.GOOGLE_REVIEW_URL ||
    (placeId
      ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`
      : 'https://search.google.com/local/writereview');

  if (!apiKey || !placeId) {
    return res.json({
      live: false,
      reason: 'Missing GOOGLE_PLACES_API_KEY or GOOGLE_PLACE_ID',
      rating: null,
      userRatingsTotal: 0,
      reviews: [],
      reviewUrl
    });
  }

  const forceRefresh = req.query.refresh === '1';
  if (!forceRefresh && cachedReviews && Date.now() - cachedAt < 1000 * 60 * 15) {
    return res.json(cachedReviews);
  }

  let lastError = '';

  // 1) Try Places API (New) first
  try {
    const newUrl = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;
    const rNew = await fetch(newUrl, {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'displayName,rating,userRatingCount,reviews,googleMapsUri'
      },
      signal: AbortSignal.timeout(7000)
    });

    if (rNew.ok) {
      const data = await rNew.json();
      const reviews = (data.reviews || []).map((rev) => ({
        author_name: rev.authorAttribution?.displayName || 'Verified Customer',
        rating: rev.rating || 5,
        relative_time_description: rev.relativePublishTimeDescription || 'Recent',
        text: rev.text?.text || rev.originalText?.text || ''
      }));

      const payload = {
        live: true,
        businessName: data.displayName?.text || process.env.COMPANY_NAME || 'QUDRA',
        rating: data.rating ?? 5.0,
        userRatingsTotal: data.userRatingCount ?? reviews.length,
        reviews,
        reviewUrl: process.env.GOOGLE_REVIEW_URL || data.googleMapsUri || reviewUrl
      };
      cachedReviews = payload;
      cachedAt = Date.now();
      return res.json(payload);
    } else {
      const errBody = await rNew.text();
      lastError = `Places API (New) HTTP ${rNew.status}: ${errBody.slice(0, 180)}`;
    }
  } catch (err) {
    lastError = err.message;
  }

  // 2) Fallback to Legacy Places Details API
  try {
    const legacyUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=name,rating,user_ratings_total,reviews,url&key=${encodeURIComponent(apiKey)}`;
    const rLeg = await fetch(legacyUrl, { signal: AbortSignal.timeout(7000) });
    if (rLeg.ok) {
      const json = await rLeg.json();
      if (json.status === 'OK' && json.result) {
        const reviews = (json.result.reviews || []).map((rev) => ({
          author_name: rev.author_name || 'Verified Customer',
          rating: rev.rating || 5,
          relative_time_description: rev.relative_time_description || 'Recent',
          text: rev.text || ''
        }));
        const payload = {
          live: true,
          businessName: json.result.name || process.env.COMPANY_NAME || 'QUDRA',
          rating: json.result.rating ?? 5.0,
          userRatingsTotal: json.result.user_ratings_total ?? reviews.length,
          reviews,
          reviewUrl: process.env.GOOGLE_REVIEW_URL || json.result.url || reviewUrl
        };
        cachedReviews = payload;
        cachedAt = Date.now();
        return res.json(payload);
      } else {
        lastError = `Legacy Places status: ${json.status} ${json.error_message || ''}`.trim();
      }
    }
  } catch (err) {
    lastError = err.message;
  }

  res.json({
    live: false,
    reason: lastError || 'Unable to fetch Google Place details',
    rating: null,
    userRatingsTotal: 0,
    reviews: [],
    reviewUrl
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

  const db = readDB();
  const quote = {
    id: 'QDR-' + Date.now().toString(36).toUpperCase(),
    createdAt: new Date().toISOString(),
    status: 'New',
    ...body
  };
  db.quotes.unshift(quote);
  writeDB(db);
  res.json({ ok: true, quote });
});

// Save Contact Dispatch Inquiry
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
  res.json({ quotes: db.quotes, inquiries: db.inquiries });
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

app.listen(PORT, () => {
  console.log(`QUDRA server running on port ${PORT}`);
});
