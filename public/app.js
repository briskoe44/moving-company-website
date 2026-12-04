let currentStep = 1;
let originCoords = null;
let destCoords = null;
let distanceTimer = null;

function goToStep(step) {
  currentStep = step;
  document.querySelectorAll('.w-tab').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.step) === step);
  });
  document.querySelectorAll('.wizard-panel').forEach(panel => {
    panel.classList.remove('active');
  });
  const target = document.getElementById('panel-' + step);
  if (target) target.classList.add('active');
}

// Address Autocomplete Setup
function setupAutocomplete(inputId, listId, isOrigin) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  let debounce = null;

  input.addEventListener('input', () => {
    if (isOrigin) originCoords = null;
    else destCoords = null;

    clearTimeout(debounce);
    const q = input.value.trim();
    if (q.length < 3) {
      list.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    debounce = setTimeout(async () => {
      try {
        const res = await fetch('/api/autocomplete?q=' + encodeURIComponent(q));
        const data = await res.json();
        const items = data.suggestions || [];
        if (!items.length) {
          list.classList.add('hidden');
          return;
        }

        list.innerHTML = items.map((item, idx) =>
          `<li data-idx="${idx}"><span class="sug-pin">📍</span> ${escapeHtml(item.label)}</li>`
        ).join('');
        list.classList.remove('hidden');

        list.querySelectorAll('li').forEach((li, idx) => {
          li.addEventListener('mousedown', async (e) => {
            e.preventDefault();
            const chosen = items[idx];
            input.value = chosen.label;
            if (chosen.lat && chosen.lon) {
              if (isOrigin) originCoords = { lat: chosen.lat, lon: chosen.lon };
              else destCoords = { lat: chosen.lat, lon: chosen.lon };
            }
            list.classList.add('hidden');
            await autoCalculateDistance();
          });
        });
      } catch (_) {
        list.classList.add('hidden');
      }
    }, 280);
  });

  input.addEventListener('blur', () => {
    setTimeout(() => list.classList.add('hidden'), 180);
    scheduleDistanceLookup();
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

async function refreshQuote() {
  const payload = getFormPayload();
  const res = await fetch('/api/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const q = await res.json();

  document.getElementById('estLow').textContent = '$' + q.lowEstimate.toLocaleString();
  document.getElementById('estHigh').textContent = '$' + q.highEstimate.toLocaleString();

  const serviceText = q.truckIncluded ? 'movers + truck' : 'movers (labor only)';
  document.getElementById('estMeta').textContent =
    `${q.crew} ${serviceText} • ${q.billedHours} hrs @ $${q.hourlyRate}/hr • ~${q.miles} mi`;

  document.getElementById('distancePill').textContent =
    `🛣️ Estimated Distance: ~${q.miles} miles (First 10 mi FREE)`;

  document.getElementById('bdLabor').textContent = '$' + q.laborTotal;
  document.getElementById('bdTravel').textContent = '$' + q.travelFee;
  document.getElementById('bdStairs').textContent = '$' + q.stairsTotal;
  document.getElementById('bdExtras').textContent = '$' + Math.round(q.specialtyTotal + q.suppliesTotal);
}

async function autoCalculateDistance() {
  const origin = document.getElementById('originAddress').value.trim();
  const destination = document.getElementById('destinationAddress').value.trim();
  if ((origin.length < 5 && !originCoords) || (destination.length < 5 && !destCoords)) return;

  const statusEl = document.getElementById('distanceStatus');
  statusEl.textContent = 'Calculating driving route...';

  try {
    const res = await fetch('/api/distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin, destination, originCoords, destCoords })
    });
    const data = await res.json();
    if (data.miles) {
      document.getElementById('distanceMiles').value = data.miles;
      statusEl.textContent = 'Driving miles calculated';
      await refreshQuote();
    } else {
      statusEl.textContent = 'Adjust miles manually if needed';
    }
  } catch (_) {
    statusEl.textContent = 'Adjust miles manually';
  }
}

function scheduleDistanceLookup() {
  clearTimeout(distanceTimer);
  distanceTimer = setTimeout(autoCalculateDistance, 700);
}

async function initApp() {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  document.getElementById('moveDate').min = tomorrow;
  document.getElementById('moveDate').value = tomorrow;

  setupAutocomplete('originAddress', 'originSuggestions', true);
  setupAutocomplete('destinationAddress', 'destSuggestions', false);

  try {
    const cfgRes = await fetch('/api/config');
    const cfg = await cfgRes.json();
    if (cfg.companyName) {
      document.getElementById('brandName').textContent = cfg.companyName.toUpperCase();
      document.getElementById('footerBrand').textContent = cfg.companyName.toUpperCase() + ' MOVING & HOME LOGISTICS';
    }
    if (cfg.companyPhone) {
      const phoneEl = document.getElementById('topPhoneLink');
      phoneEl.textContent = cfg.companyPhone;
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

  await refreshQuote();
}

document.getElementById('bookingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('formError');
  errEl.classList.add('hidden');

  const payload = getFormPayload();
  if (!payload.originAddress || !payload.destinationAddress) {
    goToStep(1);
    errEl.textContent = 'Please enter both pickup and drop-off addresses.';
    errEl.classList.remove('hidden');
    return;
  }

  const btn = document.getElementById('submitQuoteBtn');
  btn.disabled = true;
  btn.textContent = 'Reserving Your Rate...';

  try {
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Unable to lock in quote');

    document.getElementById('bookingForm').classList.add('hidden');
    document.querySelector('.wizard-tabs').classList.add('hidden');
    const conf = document.getElementById('confirmationCard');
    conf.classList.remove('hidden');

    document.getElementById('confId').textContent = data.booking.id;
    document.getElementById('confStatus').textContent = data.booking.paymentStatus;
    document.getElementById('confSummary').textContent =
      `Estimated $${data.booking.quote.lowEstimate} – $${data.booking.quote.highEstimate} for ${data.booking.crewSize} movers (${data.booking.hours} hrs) on ${data.booking.moveDate} (${data.booking.timeWindow}) from ${data.booking.originAddress} to ${data.booking.destinationAddress}.`;
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
    btn.disabled = false;
    btn.textContent = 'Lock In My Quote ($0 Today) →';
  }
});

initApp();
