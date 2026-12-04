let distanceTimer = null;

function getSuppliesPayload() {
  const supplies = {};
  document.querySelectorAll('input[data-supply]').forEach((input) => {
    const key = input.getAttribute('data-supply');
    supplies[key] = Math.max(0, parseInt(input.value, 10) || 0);
  });
  return supplies;
}

function getFormPayload() {
  const specialtyItems = Array.from(document.querySelectorAll('input[name="specialtyItems"]:checked')).map(el => el.value);
  return {
    truckNeeded: document.getElementById('truckNeeded').value,
    crewSize: document.getElementById('crewSize').value,
    hours: document.getElementById('hours').value,
    distanceMiles: document.getElementById('distanceMiles').value,
    originAddress: document.getElementById('originAddress').value,
    destinationAddress: document.getElementById('destinationAddress').value,
    stairsPickup: document.getElementById('stairsPickup').value,
    stairsDropoff: document.getElementById('stairsDropoff').value,
    specialtyItems,
    supplies: getSuppliesPayload(),
    fullName: document.getElementById('fullName').value,
    phone: document.getElementById('phone').value,
    email: document.getElementById('email').value,
    moveDate: document.getElementById('moveDate').value,
    timeWindow: document.getElementById('timeWindow').value,
    notes: document.getElementById('notes').value
  };
}

function syncHoursMinimum() {
  const isLaborOnly = document.getElementById('truckNeeded').value === 'labor-only';
  const hoursSelect = document.getElementById('hours');
  const opt2hr = document.getElementById('opt2hr');

  if (isLaborOnly) {
    opt2hr.disabled = false;
  } else {
    opt2hr.disabled = true;
    if (Number(hoursSelect.value) < 3) {
      hoursSelect.value = '3';
    }
  }
}

async function refreshQuote() {
  syncHoursMinimum();
  const payload = getFormPayload();
  const res = await fetch('/api/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const q = await res.json();

  document.getElementById('estLow').textContent = '$' + q.lowEstimate.toLocaleString();
  document.getElementById('estHigh').textContent = '$' + q.highEstimate.toLocaleString();

  const truckPhrase = q.truckIncluded ? 'with our truck' : 'labor only';
  document.getElementById('estMeta').textContent =
    `${q.crew} movers, ${q.billedHours} hours, ${truckPhrase}, ~${q.miles} miles`;

  document.getElementById('distancePill').textContent = `📍 ~${q.miles} miles`;

  document.getElementById('bdLaborLabel').textContent =
    `Crew & Labor (${q.crew} movers @ $${q.hourlyRate}/hr × ${q.billedHours}h)`;
  document.getElementById('bdLabor').textContent = '$' + q.laborTotal;

  document.getElementById('bdTravelLabel').textContent =
    q.truckIncluded ? `Truck & Mileage (${q.miles} mi)` : 'Truck & Mileage (Labor Only)';
  document.getElementById('bdTravel').textContent = '$' + q.travelFee;

  document.getElementById('bdStairs').textContent = '$' + q.stairsTotal;
  document.getElementById('bdSpecialty').textContent = '$' + q.specialtyTotal;
  document.getElementById('bdSupplies').textContent = '$' + q.suppliesTotal;
}

async function autoCalculateDistance() {
  const origin = document.getElementById('originAddress').value.trim();
  const destination = document.getElementById('destinationAddress').value.trim();
  if (origin.length < 6 || destination.length < 6) return;

  const statusEl = document.getElementById('distanceStatus');
  statusEl.textContent = 'Calculating driving miles...';

  try {
    const res = await fetch('/api/distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin, destination })
    });
    const data = await res.json();
    if (data.miles) {
      document.getElementById('distanceMiles').value = data.miles;
      statusEl.textContent = 'Auto-calculated from addresses';
      await refreshQuote();
    } else {
      statusEl.textContent = 'Enter miles manually if needed';
    }
  } catch (_) {
    statusEl.textContent = 'Enter miles manually';
  }
}

function scheduleDistanceLookup() {
  clearTimeout(distanceTimer);
  distanceTimer = setTimeout(autoCalculateDistance, 850);
}

async function initApp() {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  document.getElementById('moveDate').min = tomorrow;
  document.getElementById('moveDate').value = tomorrow;

  try {
    const cfgRes = await fetch('/api/config');
    const cfg = await cfgRes.json();
    if (cfg.companyName) {
      document.getElementById('brandName').textContent = cfg.companyName.toUpperCase();
      document.getElementById('footerBrand').textContent = cfg.companyName.toUpperCase();
    }
    if (cfg.companyPhone) {
      const phoneEl = document.getElementById('topPhoneLink');
      phoneEl.textContent = 'Call Dispatch: ' + cfg.companyPhone;
      phoneEl.href = 'tel:' + cfg.companyPhone.replace(/[^0-9]/g, '');
    }
  } catch (_) {}

  ['truckNeeded', 'crewSize', 'hours', 'distanceMiles', 'stairsPickup', 'stairsDropoff'].forEach((id) => {
    document.getElementById(id).addEventListener('change', refreshQuote);
    document.getElementById(id).addEventListener('input', refreshQuote);
  });

  document.querySelectorAll('input[name="specialtyItems"]').forEach((cb) => {
    cb.addEventListener('change', refreshQuote);
  });

  document.querySelectorAll('input[data-supply]').forEach((input) => {
    input.addEventListener('change', refreshQuote);
    input.addEventListener('input', refreshQuote);
  });

  document.getElementById('originAddress').addEventListener('blur', autoCalculateDistance);
  document.getElementById('destinationAddress').addEventListener('blur', autoCalculateDistance);
  document.getElementById('originAddress').addEventListener('input', scheduleDistanceLookup);
  document.getElementById('destinationAddress').addEventListener('input', scheduleDistanceLookup);
  document.getElementById('recalcDistanceBtn').addEventListener('click', autoCalculateDistance);

  await refreshQuote();
}

function showError(msg) {
  const el = document.getElementById('formError');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function hideError() {
  document.getElementById('formError').classList.add('hidden');
}

document.getElementById('bookingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideError();

  const btn = document.getElementById('submitQuoteBtn');
  btn.disabled = true;
  btn.textContent = 'LOCKING IN QUOTE...';

  try {
    const payload = getFormPayload();
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not submit quote');

    document.getElementById('bookingForm').classList.add('hidden');
    const conf = document.getElementById('confirmationCard');
    conf.classList.remove('hidden');
    document.getElementById('confId').textContent = data.booking.id;
    document.getElementById('confStatus').textContent = data.booking.paymentStatus;
    document.getElementById('confSummary').textContent =
      `Estimated $${data.booking.quote.lowEstimate} – $${data.booking.quote.highEstimate} for ${data.booking.crewSize} movers (${data.booking.hours} hrs) on ${data.booking.moveDate} (${data.booking.timeWindow}) from ${data.booking.originAddress} to ${data.booking.destinationAddress}.`;
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
    btn.textContent = 'REQUEST THIS QUOTE →';
  }
});

initApp();
