require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DATA_DIR = path.join(__dirname, 'data');
const BOOKINGS_FILE = path.join(DATA_DIR, 'bookings.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BOOKINGS_FILE)) fs.writeFileSync(BOOKINGS_FILE, JSON.stringify([], null, 2));

function readBookings() {
  try {
    return JSON.parse(fs.readFileSync(BOOKINGS_FILE, 'utf8'));
  } catch (err) {
    return [];
  }
}

function writeBookings(bookings) {
  fs.writeFileSync(BOOKINGS_FILE, JSON.stringify(bookings, null, 2));
}

// Public config
app.get('/api/config', (req, res) => {
  res.json({
    companyName: process.env.COMPANY_NAME || 'QUDRA',
    companyTagline: process.env.COMPANY_TAGLINE || 'MOVING & HOME LOGISTICS',
    companyPhone: process.env.COMPANY_PHONE || '(800) 555-0199',
    companyEmail: process.env.COMPANY_EMAIL || 'dispatch@qudra.example.com'
  });
});

// Live Address Autocomplete (works immediately with zero API keys; uses Google Places if GOOGLE_MAPS_API_KEY is set)
app.get('/api/autocomplete', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 3) return res.json({ suggestions: [] });

  try {
    // Optional Google Places API support if user adds GOOGLE_MAPS_API_KEY in Railway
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

    // Free, instant OpenStreetMap Photon geocoder (no API key required)
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en`;
    const response = await fetch(photonUrl, {
      headers: { 'User-Agent': 'QudraMovingApp/3.0' }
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

// Geocode helper for distance calculation
async function geocodeAddress(query) {
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(query);
  const response = await fetch(url, {
    headers: { 'User-Agent': 'QudraMovingApp/3.0' }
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

    if (!origGeo && origin && origin.trim().length >= 5) {
      origGeo = await geocodeAddress(origin);
    }
    if (!destGeo && destination && destination.trim().length >= 5) {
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

// Market-beating QUDRA pricing (beats $129/hr 3-hr minimum competitors)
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

  // Competitive Launch Rates:
  // With Truck: 2 movers = $109/hr, 3 movers = $149/hr, 4 movers = $189/hr (2-hr min!)
  // Labor Only: 2 movers = $79/hr, 3 movers = $109/hr, 4 movers = $139/hr (2-hr min!)
  const truckRates = { 2: 109, 3: 149, 4: 189 };
  const laborOnlyRates = { 2: 79, 3: 109, 4: 139 };

  const hourlyRate = truckIncluded ? truckRates[crew] : laborOnlyRates[crew];
  const minHours = 2;
  const requestedHours = Number(input.hours) || minHours;
  const billedHours = Math.max(minHours, Math.min(16, requestedHours));

  const laborTotal = hourlyRate * billedHours;

  // Transparent mileage: First 10 local miles FREE, then $1.50/mile + $35 truck dispatch fee
  const miles = Math.max(0, Number(input.distanceMiles) || 0);
  let travelFee = 0;
  if (truckIncluded) {
    const billableMiles = Math.max(0, miles - 10);
    const longDistSurcharge = miles >= 50 ? 75 : 0;
    travelFee = Math.round(35 + longDistSurcharge + billableMiles * 1.5);
  }

  // Stairs fees ($20 per flight)
  const stairFees = { '0': 0, '1': 20, '2': 40, '3': 60, '4': 80 };
  const pickupStairsFee = stairFees[String(input.stairsPickup || '0')] || 0;
  const dropoffStairsFee = stairFees[String(input.stairsDropoff || '0')] || 0;
  const stairsTotal = pickupStairsFee + dropoffStairsFee;

  // Specialty items
  const selectedSpecialty = Array.isArray(input.specialtyItems) ? input.specialtyItems : [];
  let specialtyTotal = 0;
  const specialtyBreakdown = [];
  for (const key of selectedSpecialty) {
    if (SPECIALTY_PRICES[key]) {
      specialtyTotal += SPECIALTY_PRICES[key].price;
      specialtyBreakdown.push(SPECIALTY_PRICES[key]);
    }
  }

  // Moving supplies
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

app.patch('/api/admin/bookings/:id', checkAdmin, (req, res) => {
  const bookings = readBookings();
  const idx = bookings.findIndex(b => b.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Booking not found' });

  if (req.body.jobStatus) bookings[idx].jobStatus = req.body.jobStatus;
  if (req.body.paymentStatus) bookings[idx].paymentStatus = req.body.paymentStatus;
  writeBookings(bookings);
  res.json({ success: true, booking: bookings[idx] });
});

app.listen(PORT, () => {
  console.log(`QUDRA Moving Platform running on port ${PORT}`);
});
