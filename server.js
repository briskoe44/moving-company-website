require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Clean URL routing (/admin and /contact)
app.get('/admin.html', (req, res) => res.redirect(301, '/admin'));
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/contact.html', (req, res) => res.redirect(301, '/contact'));
app.get('/contact', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'contact.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

// Persistent storage directory (supports Railway Volume via RAILWAY_VOLUME_MOUNT_PATH or DATA_DIR)
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const BOOKINGS_FILE = path.join(DATA_DIR, 'bookings.json');
const INQUIRIES_FILE = path.join(DATA_DIR, 'inquiries.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BOOKINGS_FILE)) fs.writeFileSync(BOOKINGS_FILE, JSON.stringify([], null, 2));
if (!fs.existsSync(INQUIRIES_FILE)) fs.writeFileSync(INQUIRIES_FILE, JSON.stringify([], null, 2));

let bookingsCache = null;
let inquiriesCache = null;

function readBookings() {
  if (Array.isArray(bookingsCache)) return bookingsCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(BOOKINGS_FILE, 'utf8'));
    bookingsCache = Array.isArray(parsed) ? parsed : [];
    return bookingsCache;
  } catch (err) {
    bookingsCache = [];
    return bookingsCache;
  }
}

function writeBookings(bookings) {
  bookingsCache = bookings;
  const tmpFile = `${BOOKINGS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(bookings, null, 2));
  fs.renameSync(tmpFile, BOOKINGS_FILE);
}

function readInquiries() {
  if (Array.isArray(inquiriesCache)) return inquiriesCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(INQUIRIES_FILE, 'utf8'));
    inquiriesCache = Array.isArray(parsed) ? parsed : [];
    return inquiriesCache;
  } catch (err) {
    inquiriesCache = [];
    return inquiriesCache;
  }
}

function writeInquiries(inquiries) {
  inquiriesCache = inquiries;
  const tmpFile = `${INQUIRIES_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(inquiries, null, 2));
  fs.renameSync(tmpFile, INQUIRIES_FILE);
}

// Public config (reads Railway Variables directly)
app.get('/api/config', (req, res) => {
  const companyPhone = (process.env.COMPANY_PHONE || '').trim() || '(800) 555-0199';
  const digits = companyPhone.replace(/\D/g, '');
  res.json({
    companyName: (process.env.COMPANY_NAME || '').trim() || 'QUDRA',
    companyTagline: (process.env.COMPANY_TAGLINE || '').trim() || '24/7 MOVING, CLEANING & JUNK REMOVAL',
    companyPhone,
    companyPhoneHref: digits ? `tel:${digits}` : 'tel:8005550199',
    companyEmail: (process.env.COMPANY_EMAIL || '').trim() || 'dispatch@hirequdra.com',
    companyHours: 'Open 24 Hours / 7 Days a Week (Same-Day & Emergency Dispatch)',
    googleReviewUrl: (process.env.GOOGLE_REVIEW_URL || '').trim() || 'https://search.google.com/local/writereview'
  });
});

// Service area checker for Contact page
app.post('/api/check-area', async (req, res) => {
  const query = String(req.body?.location || '').trim();
  if (query.length < 2) {
    return res.status(400).json({ error: 'Enter a city, state, or 5-digit ZIP code.' });
  }

  const normalized = query.toLowerCase();
  const zipMatch = query.match(/\b(\d{5})\b/);
  let detectedState = null;

  if (/\b(ca|california)\b/i.test(normalized)) detectedState = 'CA';
  if (/\b(nv|nevada)\b/i.test(normalized)) detectedState = 'NV';

  if (!detectedState && zipMatch) {
    const zipNum = Number(zipMatch[1]);
    if (zipNum >= 90001 && zipNum <= 96162) detectedState = 'CA';
    else if (zipNum >= 88901 && zipNum <= 89883) detectedState = 'NV';
  }

  if (!detectedState) {
    try {
      const geoUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`;
      const r = await fetch(geoUrl, { headers: { 'User-Agent': 'QudraMovingApp/3.3' } });
      if (r.ok) {
        const results = await r.json();
        if (Array.isArray(results) && results.length > 0) {
          const disp = (results[0].display_name || '').toLowerCase();
          if (disp.includes('california')) detectedState = 'CA';
          else if (disp.includes('nevada')) detectedState = 'NV';
        }
      }
    } catch (_) {}
  }

  if (detectedState === 'CA' || detectedState === 'NV') {
    const stateLabel = detectedState === 'CA' ? 'California' : 'Nevada';
    return res.json({
      covered: true,
      state: stateLabel,
      message: `Yes! Our 24/7 Moving, Cleaning & Junk Removal crews dispatch across ${stateLabel} (${query}).`
    });
  }

  return res.json({
    covered: true,
    state: 'Custom Dispatch',
    message: `We primarily dispatch statewide across California & Nevada and handle long-distance/custom routes for "${query}"—send a message below for 24/7 availability.`
  });
});

// Contact form submissions (persisted to inquiries.json)
app.post('/api/contact', (req, res) => {
  try {
    const data = req.body || {};
    if (!data.fullName || !data.phone || !data.serviceCategory) {
      return res.status(400).json({ error: 'Please provide your name, phone number, and reason for contact.' });
    }

    const inquiries = readInquiries();
    const newInquiry = {
      id: 'INQ-' + Date.now().toString().slice(-6),
      createdAt: new Date().toISOString(),
      fullName: String(data.fullName).trim(),
      phone: String(data.phone).trim(),
      email: String(data.email || '').trim(),
      location: String(data.location || '').trim(),
      serviceCategory: String(data.serviceCategory).trim(),
      serviceDetail: String(data.serviceDetail || '').trim(),
      preferredDate: String(data.preferredDate || '').trim(),
      preferredTime: String(data.preferredTime || '24/7 ASAP / Flexible').trim(),
      truckNeeded: Boolean(data.truckNeeded),
      message: String(data.message || '').trim(),
      status: 'New'
    };

    inquiries.unshift(newInquiry);
    writeInquiries(inquiries);

    res.status(201).json({ success: true, inquiry: newInquiry });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Live Google Reviews endpoint
let cachedReviews = { ts: 0, data: null };

app.get('/api/reviews', async (req, res) => {
  const apiKey = (process.env.GOOGLE_PLACES_API_KEY || '').trim();
  const placeId = (process.env.GOOGLE_PLACE_ID || '').trim();
  const reviewUrl = (process.env.GOOGLE_REVIEW_URL || '').trim() || 'https://search.google.com/local/writereview';

  if (cachedReviews.data && Date.now() - cachedReviews.ts < 1000 * 60 * 30) {
    return res.json(cachedReviews.data);
  }

  if (apiKey && placeId) {
    try {
      const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=name,rating,user_ratings_total,reviews,url&key=${encodeURIComponent(apiKey)}`;
      const r = await fetch(url);
      if (r.ok) {
        const json = await r.json();
        if (json.result) {
          const payload = {
            live: true,
            placeName: json.result.name || 'QUDRA',
            rating: json.result.rating ?? null,
            totalReviews: json.result.user_ratings_total ?? 0,
            reviewUrl: json.result.url || reviewUrl,
            reviews: Array.isArray(json.result.reviews)
              ? json.result.reviews.slice(0, 6).map((rev) => ({
                  author: rev.author_name || 'Verified Customer',
                  rating: rev.rating || 5,
                  relativeTime: rev.relative_time_description || '',
                  text: rev.text || ''
                }))
              : []
          };
          cachedReviews = { ts: Date.now(), data: payload };
          return res.json(payload);
        }
      }
    } catch (_) {}
  }

  res.json({
    live: false,
    placeName: (process.env.COMPANY_NAME || '').trim() || 'QUDRA',
    rating: null,
    totalReviews: 0,
    reviewUrl,
    reviews: []
  });
});

// Live Address Autocomplete
app.get('/api/autocomplete', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 3) return res.json({ suggestions: [] });

  try {
    if (process.env.GOOGLE_MAPS_API_KEY) {
      const gUrl = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(q)}&types=address&components=country:us&key=${process.env.GOOGLE_MAPS_API_KEY}`;
      const gRes = await fetch(gUrl);
      if (gRes.ok) {
        const gData = await gRes.json();
        if (Array.isArray(gData.predictions) && gData.predictions.length > 0) {
          return res.json({
            suggestions: gData.predictions.slice(0, 5).map(p => ({
              label: p.description,
              placeId: p.place_id
            }))
          });
        }
      }
    }

    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en`;
    const response = await fetch(photonUrl, {
      headers: { 'User-Agent': 'QudraMovingApp/3.3' }
    });
    if (!response.ok) return res.json({ suggestions: [] });

    const data = await response.json();
    const features = Array.isArray(data.features) ? data.features : [];

    const suggestions = [];
    const seen = new Set();

    for (const f of features) {
      const p = f.properties || {};
      if (p.countrycode && p.countrycode.toUpperCase() !== 'US') continue;

      const street = [p.housenumber, p.street || p.name].filter(Boolean).join(' ');
      const city = p.city || p.town || p.village || p.county || '';
      const state = p.state || '';
      const zip = p.postcode || '';

      const parts = [street, city, [state, zip].filter(Boolean).join(' ')].filter(Boolean);
      const label = parts.join(', ');

      if (label && !seen.has(label)) {
        seen.add(label);
        suggestions.push({
          label,
          lat: f.geometry?.coordinates?.[1] ?? null,
          lon: f.geometry?.coordinates?.[0] ?? null
        });
      }
      if (suggestions.length >= 5) break;
    }

    res.json({ suggestions });
  } catch (err) {
    res.json({ suggestions: [] });
  }
});

async function geocodeAddress(query) {
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(query);
  const response = await fetch(url, {
    headers: { 'User-Agent': 'QudraMovingApp/3.3' }
  });
  if (!response.ok) return null;
  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) return null;
  return {
    lat: parseFloat(results[0].lat),
    lon: parseFloat(results[0].lon)
  };
}

function haversineMiles(lat1, lon1, lat2, lon2) {
  const R = 3958.8;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

app.post('/api/distance', async (req, res) => {
  try {
    const { origin, destination, originCoords, destCoords } = req.body || {};
    let origGeo = originCoords && originCoords.lat ? originCoords : null;
    let destGeo = destCoords && destCoords.lat ? destCoords : null;

    if (!origGeo && origin && origin.trim().length >= 3) {
      origGeo = await geocodeAddress(origin);
    }
    if (!destGeo && destination && destination.trim().length >= 3) {
      destGeo = await geocodeAddress(destination);
    }

    if (!origGeo || !destGeo) {
      return res.json({ miles: null, estimated: false });
    }

    let drivingMiles = null;
    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origGeo.lon},${origGeo.lat};${destGeo.lon},${destGeo.lat}?overview=false`;
      const routeRes = await fetch(osrmUrl);
      if (routeRes.ok) {
        const routeData = await routeRes.json();
        if (routeData.routes && routeData.routes.length > 0) {
          drivingMiles = Math.max(1, Math.round(routeData.routes[0].distance * 0.000621371));
        }
      }
    } catch (_) {}

    if (!drivingMiles) {
      const straight = haversineMiles(origGeo.lat, origGeo.lon, destGeo.lat, destGeo.lon);
      drivingMiles = Math.max(1, Math.round(straight * 1.22));
    }

    res.json({ miles: drivingMiles, estimated: true });
  } catch (err) {
    res.json({ miles: null, estimated: false });
  }
});

const SPECIALTY_PRICES = {
  over200: { label: 'Item Over 200 lbs', price: 125 },
  piano_upright: { label: 'Piano - Upright', price: 295 },
  safe_small: { label: 'Safe - Small', price: 295 },
  pool_table: { label: 'Pool Table', price: 350 },
  piano_grand: { label: 'Piano - Grand', price: 525 },
  safe_large: { label: 'Safe - Large', price: 525 }
};

const SUPPLY_PRICES = {
  smallBox: { label: 'Small Box', price: 2.5 },
  mediumBox: { label: 'Medium Box', price: 4 },
  packingTape: { label: 'Packing Tape', price: 4 },
  largeBox: { label: 'Large Box', price: 6 },
  movingStraps: { label: 'Moving Straps', price: 9 },
  bubbleWrap: { label: 'Bubble Wrap', price: 9 },
  movingBlankets: { label: 'Moving Blankets', price: 12 },
  shrinkWrap: { label: 'Shrink Wrap', price: 20 },
  wardrobeBox: { label: 'Wardrobe Box', price: 20 }
};

function calculateQuote(input = {}) {
  const truckIncluded = input.truckNeeded !== 'labor-only';
  const crew = [2, 3, 4].includes(Number(input.crewSize)) ? Number(input.crewSize) : 2;

  const truckRates = { 2: 109, 3: 149, 4: 189 };
  const laborOnlyRates = { 2: 79, 3: 109, 4: 139 };

  const hourlyRate = truckIncluded ? truckRates[crew] : laborOnlyRates[crew];
  const minHours = 2;
  const requestedHours = Number(input.hours) || minHours;
  const billedHours = Math.max(minHours, Math.min(16, requestedHours));

  const laborTotal = hourlyRate * billedHours;

  const miles = Math.max(0, Number(input.distanceMiles) || 0);
  let travelFee = 0;
  if (truckIncluded) {
    const billableMiles = Math.max(0, miles - 10);
    const longDistSurcharge = miles >= 50 ? 75 : 0;
    travelFee = Math.round(35 + longDistSurcharge + billableMiles * 1.5);
  }

  const stairFees = { '0': 0, '1': 20, '2': 40, '3': 60, '4': 80 };
  const pickupStairsFee = stairFees[String(input.stairsPickup || '0')] || 0;
  const dropoffStairsFee = stairFees[String(input.stairsDropoff || '0')] || 0;
  const stairsTotal = pickupStairsFee + dropoffStairsFee;

  const selectedSpecialty = Array.isArray(input.specialtyItems) ? input.specialtyItems : [];
  let specialtyTotal = 0;
  const specialtyBreakdown = [];
  for (const key of selectedSpecialty) {
    if (SPECIALTY_PRICES[key]) {
      specialtyTotal += SPECIALTY_PRICES[key].price;
      specialtyBreakdown.push(SPECIALTY_PRICES[key]);
    }
  }

  const suppliesInput = input.supplies && typeof input.supplies === 'object' ? input.supplies : {};
  let suppliesTotal = 0;
  const suppliesBreakdown = [];
  for (const [key, spec] of Object.entries(SUPPLY_PRICES)) {
    const qty = Math.max(0, Math.min(200, Math.floor(Number(suppliesInput[key]) || 0)));
    if (qty > 0) {
      const lineTotal = Math.round(qty * spec.price * 100) / 100;
      suppliesTotal += lineTotal;
      suppliesBreakdown.push({ key, label: spec.label, qty, unitPrice: spec.price, lineTotal });
    }
  }

  const exactEstimate = Math.round(laborTotal + travelFee + stairsTotal + specialtyTotal + suppliesTotal);
  const lowEstimate = exactEstimate;
  const highEstimate = Math.round(exactEstimate * 1.12);

  return {
    truckIncluded,
    crew,
    hourlyRate,
    minHours,
    billedHours,
    miles,
    laborTotal,
    travelFee,
    stairsTotal,
    specialtyTotal,
    specialtyBreakdown,
    suppliesTotal,
    suppliesBreakdown,
    exactEstimate,
    lowEstimate,
    highEstimate
  };
}

app.post('/api/quote', (req, res) => {
  res.json(calculateQuote(req.body || {}));
});

app.post('/api/bookings', (req, res) => {
  try {
    const data = req.body || {};
    if (!data.fullName || !data.phone || !data.moveDate || !data.originAddress || !data.destinationAddress) {
      return res.status(400).json({ error: 'Please complete your name, phone number, move date, and both addresses.' });
    }

    const quote = calculateQuote(data);
    const bookings = readBookings();

    const newBooking = {
      id: 'QD-' + Date.now().toString().slice(-6),
      createdAt: new Date().toISOString(),
      fullName: data.fullName.trim(),
      email: (data.email || '').trim(),
      phone: data.phone.trim(),
      moveDate: data.moveDate,
      timeWindow: data.timeWindow || 'Morning (8:00 AM - 10:00 AM)',
      originAddress: data.originAddress.trim(),
      destinationAddress: data.destinationAddress.trim(),
      approximateAddress: Boolean(data.approximateAddress),
      truckNeeded: quote.truckIncluded ? 'Truck + Crew' : 'Labor Only',
      crewSize: quote.crew,
      hours: quote.billedHours,
      distanceMiles: quote.miles,
      stairsPickup: data.stairsPickup || '0',
      stairsDropoff: data.stairsDropoff || '0',
      specialtyItems: quote.specialtyBreakdown,
      supplies: quote.suppliesBreakdown,
      notes: (data.notes || '').trim(),
      quote,
      paymentStatus: 'Pay In Person on Move Day',
      jobStatus: 'Scheduled'
    };

    bookings.unshift(newBooking);
    writeBookings(bookings);

    res.status(201).json({ success: true, booking: newBooking });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function checkAdmin(req, res, next) {
  const pw = req.headers['x-admin-password'];
  const expected = process.env.ADMIN_PASSWORD || 'changeme123';
  if (pw !== expected) return res.status(401).json({ error: 'Invalid admin password' });
  next();
}

app.get('/api/admin/bookings', checkAdmin, (req, res) => {
  res.json(readBookings());
});

app.get('/api/admin/inquiries', checkAdmin, (req, res) => {
  res.json(readInquiries());
});

app.patch('/api/admin/bookings/:id', checkAdmin, (req, res) => {
  const bookings = readBookings();
  const idx = bookings.findIndex(b => b.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Booking not found' });

  if (req.body.jobStatus) bookings[idx].jobStatus = req.body.jobStatus;
  if (req.body.paymentStatus) bookings[idx].paymentStatus = req.body.paymentStatus;
  writeBookings(bookings);
  res.json({ success: true, booking: bookings[idx] });
});

app.delete('/api/admin/bookings/:id', checkAdmin, (req, res) => {
  const bookings = readBookings();
  const filtered = bookings.filter(b => b.id !== req.params.id);
  if (filtered.length === bookings.length) return res.status(404).json({ error: 'Booking not found' });
  writeBookings(filtered);
  res.json({ success: true });
});

app.delete('/api/admin/inquiries/:id', checkAdmin, (req, res) => {
  const inquiries = readInquiries();
  const filtered = inquiries.filter(i => i.id !== req.params.id);
  if (filtered.length === inquiries.length) return res.status(404).json({ error: 'Inquiry not found' });
  writeInquiries(filtered);
  res.json({ success: true });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`QUDRA 24/7 Moving, Cleaning & Junk Removal Platform running on port ${PORT} (Data Dir: ${DATA_DIR})`);
});
