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

// Public config for frontend
app.get('/api/config', (req, res) => {
  res.json({
    companyName: process.env.COMPANY_NAME || 'Apex Moving & Logistics',
    companyPhone: process.env.COMPANY_PHONE || '(800) 555-0199',
    companyEmail: process.env.COMPANY_EMAIL || 'dispatch@apexmoving.example.com'
  });
});

// Server-side address geocoding + driving distance calculation (no API key required)
async function geocodeAddress(query) {
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(query);
  const response = await fetch(url, {
    headers: { 'User-Agent': 'MovingCompanyQuoteEngine/2.0' }
  });
  if (!response.ok) return null;
  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) return null;
  return {
    lat: parseFloat(results[0].lat),
    lon: parseFloat(results[0].lon),
    displayName: results[0].display_name
  };
}

function haversineMiles(lat1, lon1, lat2, lon2) {
  const R = 3958.8; // Earth radius in miles
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

app.post('/api/distance', async (req, res) => {
  try {
    const { origin, destination } = req.body || {};
    if (!origin || !destination || origin.trim().length < 5 || destination.trim().length < 5) {
      return res.status(400).json({ error: 'Enter both pickup and drop-off addresses.' });
    }

    const [origGeo, destGeo] = await Promise.all([
      geocodeAddress(origin),
      geocodeAddress(destination)
    ]);

    if (!origGeo || !destGeo) {
      return res.json({
        miles: null,
        estimated: false,
        message: 'Could not pinpoint one of the addresses automatically—you can still adjust miles manually.'
      });
    }

    // Try OSRM road routing first for accurate driving miles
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
    } catch (_) {
      // Fallback to straight-line * 1.22 road factor
    }

    if (!drivingMiles) {
      const straight = haversineMiles(origGeo.lat, origGeo.lon, destGeo.lat, destGeo.lon);
      drivingMiles = Math.max(1, Math.round(straight * 1.22));
    }

    res.json({
      miles: drivingMiles,
      estimated: true
    });
  } catch (err) {
    res.json({ miles: null, estimated: false });
  }
});

// Authoritative server-side quote calculation matching every UI option
const SPECIALTY_PRICES = {
  over200: { label: 'Item Over 200 lbs', price: 150 },
  piano_upright: { label: 'Piano - Upright', price: 350 },
  safe_small: { label: 'Safe - Small', price: 350 },
  pool_table: { label: 'Pool Table', price: 400 },
  piano_grand: { label: 'Piano - Grand', price: 600 },
  safe_large: { label: 'Safe - Large', price: 600 }
};

const SUPPLY_PRICES = {
  smallBox: { label: 'Small Box', price: 3 },
  mediumBox: { label: 'Medium Box', price: 5 },
  packingTape: { label: 'Packing Tape', price: 5 },
  largeBox: { label: 'Large Box', price: 7 },
  movingStraps: { label: 'Moving Straps', price: 10 },
  bubbleWrap: { label: 'Bubble Wrap', price: 10 },
  movingBlankets: { label: 'Moving Blankets', price: 15 },
  shrinkWrap: { label: 'Shrink Wrap', price: 25 },
  wardrobeBox: { label: 'Wardrobe Box', price: 25 }
};

function calculateQuote(input = {}) {
  const truckIncluded = input.truckNeeded !== 'labor-only';
  const crew = [2, 3, 4].includes(Number(input.crewSize)) ? Number(input.crewSize) : 2;

  // Hourly rates: Labor-only vs With Our Truck
  const truckRates = { 2: 129, 3: 169, 4: 209 };
  const laborOnlyRates = { 2: 99, 3: 139, 4: 179 };

  const hourlyRate = truckIncluded ? truckRates[crew] : laborOnlyRates[crew];
  const minHours = truckIncluded ? 3 : 2;
  const requestedHours = Number(input.hours) || minHours;
  const billedHours = Math.max(minHours, Math.min(16, requestedHours));

  const laborTotal = hourlyRate * billedHours;

  // Mileage & truck fee:
  // If truck included: $45 dispatch base + $1.75/mile (long-distance 50+ mi adds $95 highway/fuel surcharge)
  // If labor-only: $0 truck/mileage fee
  const miles = Math.max(0, Number(input.distanceMiles) || 0);
  let travelFee = 0;
  if (truckIncluded) {
    const longDistSurcharge = miles >= 50 ? 95 : 0;
    travelFee = Math.round(45 + longDistSurcharge + miles * 1.75);
  }

  // Stairs fees
  const stairFees = { '0': 0, '1': 25, '2': 50, '3': 75, '4': 100 };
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
      const lineTotal = qty * spec.price;
      suppliesTotal += lineTotal;
      suppliesBreakdown.push({ key, label: spec.label, qty, unitPrice: spec.price, lineTotal });
    }
  }

  const exactEstimate = laborTotal + travelFee + stairsTotal + specialtyTotal + suppliesTotal;
  // Realistic estimate range (exact base up to +15% buffer for traffic/extra load time)
  const lowEstimate = exactEstimate;
  const highEstimate = Math.round(exactEstimate * 1.15);

  return {
    truckIncluded,
    crew,
    hourlyRate,
    minHours,
    billedHours,
    miles,
    laborTotal,
    travelFee,
    pickupStairsFee,
    dropoffStairsFee,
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

// Save confirmed move booking
app.post('/api/bookings', (req, res) => {
  try {
    const data = req.body || {};
    if (!data.fullName || !data.phone || !data.moveDate || !data.originAddress || !data.destinationAddress) {
      return res.status(400).json({ error: 'Please fill out your name, phone number, preferred date, and both addresses.' });
    }

    const quote = calculateQuote(data);
    const bookings = readBookings();

    const newBooking = {
      id: 'MV-' + Date.now().toString().slice(-6),
      createdAt: new Date().toISOString(),
      fullName: data.fullName.trim(),
      email: (data.email || '').trim(),
      phone: data.phone.trim(),
      moveDate: data.moveDate,
      timeWindow: data.timeWindow || 'Morning (8:00 AM - 10:00 AM)',
      originAddress: data.originAddress.trim(),
      destinationAddress: data.destinationAddress.trim(),
      truckNeeded: quote.truckIncluded ? 'Yes, include truck' : 'Labor only (no truck)',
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

// Admin dispatch endpoints
function checkAdmin(req, res, next) {
  const pw = req.headers['x-admin-password'];
  const expected = process.env.ADMIN_PASSWORD || 'changeme123';
  if (pw !== expected) {
    return res.status(401).json({ error: 'Invalid admin password' });
  }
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
  console.log(`Moving company server running on port ${PORT}`);
});
