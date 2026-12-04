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

// Public config for frontend (company details; payments handled in person via Jim / on-site)
app.get('/api/config', (req, res) => {
  res.json({
    inPersonOnly: true,
    companyName: process.env.COMPANY_NAME || 'Apex Moving & Logistics',
    companyPhone: process.env.COMPANY_PHONE || '(800) 555-0199',
    companyEmail: process.env.COMPANY_EMAIL || 'dispatch@apexmoving.example.com'
  });
});

// Server-side authoritative quote calculator
function calculateQuote({ moveType, homeSize, distanceMiles, crewSize, hours, extras }) {
  const hourlyRates = {
    2: 119,
    3: 159,
    4: 199
  };

  const minHoursBySize = {
    studio: 2,
    '1bed': 3,
    '2bed': 4,
    '3bed': 5,
    '4bed': 6,
    commercial: 5
  };

  const crew = Number(crewSize) || 2;
  const hourlyRate = hourlyRates[crew] || 119;
  const minHours = minHoursBySize[homeSize] || 3;
  const billedHours = Math.max(Number(hours) || minHours, minHours);

  const laborTotal = hourlyRate * billedHours;
  const miles = Math.max(0, Number(distanceMiles) || 0);
  const travelFee = moveType === 'long-distance'
    ? Math.round(miles * 2.25)
    : Math.round(45 + miles * 1.15);

  let extrasTotal = 0;
  const selectedExtras = Array.isArray(extras) ? extras : [];
  if (selectedExtras.includes('packing')) extrasTotal += 140;
  if (selectedExtras.includes('supplies')) extrasTotal += 85;
  if (selectedExtras.includes('heavy')) extrasTotal += 110;
  if (selectedExtras.includes('assembly')) extrasTotal += 75;

  const subtotal = laborTotal + travelFee + extrasTotal;
  const depositAmount = Math.max(75, Math.round(subtotal * 0.25));

  return {
    hourlyRate,
    billedHours,
    laborTotal,
    travelFee,
    extrasTotal,
    subtotal,
    depositAmount
  };
}

app.post('/api/quote', (req, res) => {
  const quote = calculateQuote(req.body || {});
  res.json(quote);
});

// Save confirmed move booking (collected in person on move day)
app.post('/api/bookings', async (req, res) => {
  try {
    const data = req.body;
    if (!data.fullName || !data.phone || !data.moveDate || !data.originAddress || !data.destinationAddress) {
      return res.status(400).json({ error: 'Please complete all required contact and address fields.' });
    }

    const quote = calculateQuote(data);
    const paymentStatus = 'Pay In Person on Move Day';

    const bookings = readBookings();
    const newBooking = {
      id: 'MV-' + Date.now().toString().slice(-6),
      createdAt: new Date().toISOString(),
      fullName: data.fullName,
      email: data.email || '',
      phone: data.phone,
      moveDate: data.moveDate,
      timeWindow: data.timeWindow || 'Morning (8:00 AM - 10:00 AM)',
      originAddress: data.originAddress,
      destinationAddress: data.destinationAddress,
      moveType: data.moveType || 'local',
      homeSize: data.homeSize || '2bed',
      distanceMiles: Number(data.distanceMiles) || 15,
      crewSize: Number(data.crewSize) || 2,
      hours: quote.billedHours,
      extras: Array.isArray(data.extras) ? data.extras : [],
      notes: data.notes || '',
      quote,
      paymentStatus,
      paymentIntentId: null,
      jobStatus: 'Scheduled'
    };

    bookings.unshift(newBooking);
    writeBookings(bookings);

    res.status(201).json({ success: true, booking: newBooking });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin endpoints to view and update bookings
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
