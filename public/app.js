let currentStep = 1;
let originCoords = null;
let destCoords = null;
let approximateMode = { origin: false, dest: false };

function goToStep(step) {
  currentStep = Math.max(1, Math.min(3, step));
  document.querySelectorAll('.w-tab').forEach((tab) => {
    tab.classList.toggle('active', Number(tab.dataset.step) === currentStep);
  });
  document.querySelectorAll('.wizard-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${currentStep}`);
  });
}

function toggleApproximate(which) {
  approximateMode[which] = !approximateMode[which];
  const isApprox = approximateMode[which];
  const btn = document.getElementById(which === 'origin' ? 'approxOriginBtn' : 'approxDestBtn');
  const input = document.getElementById(which === 'origin' ? 'originAddress' : 'destinationAddress');

  if (btn) btn.classList.toggle('active', isApprox);
  if (input) {
    input.placeholder = isApprox
      ? 'Approximate: enter city, neighborhood, or ZIP (e.g. San Marcos, CA)...'
      : which === 'origin'
        ? 'Enter street address, city, or ZIP...'
        : 'Enter drop-off address, city, or ZIP...';
  }
  refreshQuoteDisplay();
}

function gatherQuotePayload() {
  const supplies = {};
  document.querySelectorAll('[data-supply]').forEach((input) => {
    supplies[input.dataset.supply] = Number(input.value) || 0;
  });

  const specialtyItems = Array.from(
    document.querySelectorAll('input[name="specialtyItems"]:checked')
  ).map((el) => el.value);

  return {
    truckNeeded: document.getElementById('truckNeeded')?.value || 'with-truck',
    crewSize: Number(document.getElementById('crewSize')?.value) || 2,
    hours: Number(document.getElementById('hours')?.value) || 2,
    distanceMiles: Number(document.getElementById('distanceMiles')?.value) || 0,
    stairsPickup: document.getElementById('stairsPickup')?.value || '0',
    stairsDropoff: document.getElementById('stairsDropoff')?.value || '0',
    specialtyItems,
    supplies
  };
}

function computeClientEstimate(payload) {
  const truckIncluded = payload.truckNeeded !== 'labor-only';
  const crew = [2, 3, 4].includes(Number(payload.crewSize)) ? Number(payload.crewSize) : 2;
  const truckRates = { 2: 109, 3: 149, 4: 189 };
  const laborRates = { 2: 79, 3: 109, 4: 139 };
  const hourlyRate = truckIncluded ? truckRates[crew] : laborRates[crew];
  const billedHours = Math.max(2, Math.min(16, Number(payload.hours) || 2));
  const laborTotal = hourlyRate * billedHours;

  const miles = Math.max(0, Number(payload.distanceMiles) || 0);
  let travelFee = 0;
  if (truckIncluded) {
    const billableMiles = Math.max(0, miles - 10);
    const longDistSurcharge = miles >= 50 ? 75 : 0;
    travelFee = Math.round(35 + longDistSurcharge + billableMiles * 1.5);
  }

  const stairMap = { '0': 0, '1': 20, '2': 40, '3': 60, '4': 80 };
  const stairsTotal =
    (stairMap[String(payload.stairsPickup)] || 0) +
    (stairMap[String(payload.stairsDropoff)] || 0);

  const specMap = {
    over200: 125,
    piano_upright: 295,
    safe_small: 295,
    pool_table: 350,
    piano_grand: 525,
    safe_large: 525
  };
  const specialtyTotal = (payload.specialtyItems || []).reduce(
    (sum, k) => sum + (specMap[k] || 0),
    0
  );

  const supMap = {
    smallBox: 2.5,
    mediumBox: 4,
    packingTape: 4,
    largeBox: 6,
    movingStraps: 9,
    bubbleWrap: 9,
    movingBlankets: 12,
    shrinkWrap: 20,
    wardrobeBox: 20
  };
  let suppliesTotal = 0;
  if (payload.supplies) {
    for (const [k, qty] of Object.entries(payload.supplies)) {
      suppliesTotal += Math.max(0, Number(qty) || 0) * (supMap[k] || 0);
    }
  }
  suppliesTotal = Math.round(suppliesTotal * 100) / 100;

  const extrasTotal = Math.round(specialtyTotal + suppliesTotal);
  const lowEstimate = Math.round(laborTotal + travelFee + stairsTotal + extrasTotal);
  const highEstimate = Math.round(lowEstimate * 1.12);

  return {
    truckIncluded,
    crew,
    billedHours,
    miles,
    laborTotal,
    travelFee,
    stairsTotal,
    extrasTotal,
    lowEstimate,
    highEstimate
  };
}

async function refreshQuoteDisplay() {
  const payload = gatherQuotePayload();
  let est = computeClientEstimate(payload);

  try {
    const res = await fetch('/api/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const data = await res.json();
      est = {
        truckIncluded: data.truckIncluded,
        crew: data.crew,
        billedHours: data.billedHours,
        miles: data.miles,
        laborTotal: data.laborTotal,
        travelFee: data.travelFee,
        stairsTotal: data.stairsTotal,
        extrasTotal: Math.round((data.specialtyTotal || 0) + (data.suppliesTotal || 0)),
        lowEstimate: data.lowEstimate,
        highEstimate: data.highEstimate
      };
    }
  } catch (_) {}

  const elLow = document.getElementById('estLow');
  const elHigh = document.getElementById('estHigh');
  const elMeta = document.getElementById('estMeta');
  const bdLabor = document.getElementById('bdLabor');
  const bdTravel = document.getElementById('bdTravel');
  const bdStairs = document.getElementById('bdStairs');
  const bdExtras = document.getElementById('bdExtras');
  const distPill = document.getElementById('distancePill');
  const isAnyApprox = approximateMode.origin || approximateMode.dest;

  if (elLow) elLow.textContent = '$' + est.lowEstimate.toLocaleString();
  if (elHigh) elHigh.textContent = '$' + est.highEstimate.toLocaleString();
  if (elMeta) {
    const modeLabel = est.truckIncluded ? `${est.crew} movers + truck` : `${est.crew} labor/junk crew`;
    elMeta.textContent = `${modeLabel} • ${est.billedHours} hrs • ~${est.miles} miles`;
  }
  if (bdLabor) bdLabor.textContent = '$' + est.laborTotal.toLocaleString();
  if (bdTravel) bdTravel.textContent = '$' + est.travelFee.toLocaleString();
  if (bdStairs) bdStairs.textContent = '$' + est.stairsTotal.toLocaleString();
  if (bdExtras) bdExtras.textContent = '$' + est.extrasTotal.toLocaleString();
  if (distPill) {
    distPill.textContent = isAnyApprox
      ? `Approximate Distance: ~${est.miles} miles (First 10 mi FREE)`
      : `Estimated Distance: ~${est.miles} miles (First 10 mi FREE)`;
  }
}

async function tryAutoDistance() {
  const origin = document.getElementById('originAddress')?.value || '';
  const destination = document.getElementById('destinationAddress')?.value || '';
  const statusEl = document.getElementById('distanceStatus');
  if (!origin.trim() || !destination.trim()) return;

  try {
    const res = await fetch('/api/distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin, destination, originCoords, destCoords })
    });
    if (res.ok) {
      const data = await res.json();
      if (typeof data.miles === 'number' && data.miles >= 0) {
        const milesInput = document.getElementById('distanceMiles');
        if (milesInput) milesInput.value = data.miles;
        if (statusEl) statusEl.textContent = 'Updated from route';
        refreshQuoteDisplay();
      }
    }
  } catch (_) {}
}

function setupAutocomplete(inputId, listId, isOrigin) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  if (!input || !list) return;

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) {
      list.classList.add('hidden');
      return;
    }
    timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/autocomplete?q=${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = await res.json();
        const suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
        if (!suggestions.length) {
          list.classList.add('hidden');
          return;
        }
        list.innerHTML = suggestions
          .map(
            (s) =>
              `<li data-label="${s.label.replace(/"/g, '&quot;')}" data-lat="${s.lat ?? ''}" data-lon="${s.lon ?? ''}">${s.label}</li>`
          )
          .join('');
        list.classList.remove('hidden');
      } catch (_) {}
    }, 240);
  });

  list.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    input.value = li.dataset.label || '';
    const coords =
      li.dataset.lat && li.dataset.lon
        ? { lat: parseFloat(li.dataset.lat), lon: parseFloat(li.dataset.lon) }
        : null;
    if (isOrigin) originCoords = coords;
    else destCoords = coords;
    list.classList.add('hidden');
    tryAutoDistance();
  });

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !list.contains(e.target)) {
      list.classList.add('hidden');
    }
  });
}

async function loadConfigAndReviews() {
  try {
    const cfgRes = await fetch('/api/config');
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      const brandEl = document.getElementById('brandName');
      const tagEl = document.getElementById('brandTagline');
      const phoneEl = document.getElementById('topPhoneLink');
      const reviewBtn = document.getElementById('writeReviewBtn');

      if (brandEl && cfg.companyName) brandEl.textContent = cfg.companyName;
      if (tagEl && cfg.companyTagline) tagEl.textContent = cfg.companyTagline;
      if (phoneEl && cfg.companyPhone) {
        phoneEl.textContent = cfg.companyPhone;
        phoneEl.href = cfg.companyPhoneHref || `tel:${cfg.companyPhone.replace(/\D/g, '')}`;
      }
      if (reviewBtn && cfg.googleReviewUrl) {
        reviewBtn.href = cfg.googleReviewUrl;
      }
    }
  } catch (_) {}

  try {
    const revRes = await fetch('/api/reviews');
    if (!revRes.ok) return;
    const revData = await revRes.json();
    const scoreEl = document.getElementById('liveRatingScore');
    const countEl = document.getElementById('liveRatingCount');
    const subEl = document.getElementById('reviewsSubtext');
    const gridEl = document.getElementById('reviewsGrid');
    const reviewBtn = document.getElementById('writeReviewBtn');

    if (reviewBtn && revData.reviewUrl) {
      reviewBtn.href = revData.reviewUrl;
    }

    if (revData.live && revData.rating !== null) {
      const stars = '★'.repeat(Math.round(revData.rating)) + '☆'.repeat(5 - Math.round(revData.rating));
      if (scoreEl) scoreEl.textContent = `${Number(revData.rating).toFixed(1)} / 5.0 ${stars}`;
      if (countEl) countEl.textContent = `${revData.totalReviews} Google reviews • ${revData.placeName}`;
      if (subEl) subEl.textContent = `Synced live from Google Business Profile for ${revData.placeName}.`;

      if (gridEl && Array.isArray(revData.reviews) && revData.reviews.length > 0) {
        gridEl.innerHTML = revData.reviews
          .map((r) => {
            const rStars = '★'.repeat(Math.max(1, Math.min(5, Number(r.rating) || 5)));
            return `
              <article class="review-card">
                <div class="review-top">
                  <span class="review-stars">${rStars}</span>
                  <span class="review-time">${r.relativeTime || ''}</span>
                </div>
                <p class="review-text">"${(r.text || '').replace(/</g, '&lt;')}"</p>
                <strong class="review-author">${(r.author || 'Verified Customer').replace(/</g, '&lt;')}</strong>
              </article>
            `;
          })
          .join('');
      }
    }
  } catch (_) {}
}

document.addEventListener('DOMContentLoaded', () => {
  const dateInput = document.getElementById('moveDate');
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().split('T')[0];
  }

  setupAutocomplete('originAddress', 'originSuggestions', true);
  setupAutocomplete('destinationAddress', 'destSuggestions', false);

  document.querySelectorAll('#bookingForm input, #bookingForm select, #bookingForm textarea').forEach((el) => {
    el.addEventListener('change', refreshQuoteDisplay);
    if (el.id === 'distanceMiles' || el.hasAttribute('data-supply')) {
      el.addEventListener('input', refreshQuoteDisplay);
    }
  });

  const form = document.getElementById('bookingForm');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('formError');
      if (errBox) errBox.classList.add('hidden');

      const payload = {
        ...gatherQuotePayload(),
        fullName: document.getElementById('fullName')?.value || '',
        phone: document.getElementById('phone')?.value || '',
        email: document.getElementById('email')?.value || '',
        moveDate: document.getElementById('moveDate')?.value || '',
        timeWindow: document.getElementById('timeWindow')?.value || '',
        originAddress: document.getElementById('originAddress')?.value || '',
        destinationAddress: document.getElementById('destinationAddress')?.value || '',
        approximateAddress: approximateMode.origin || approximateMode.dest,
        notes: document.getElementById('notes')?.value || ''
      };

      try {
        const res = await fetch('/api/bookings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
          if (errBox) {
            errBox.textContent = data.error || 'Please check all required fields.';
            errBox.classList.remove('hidden');
          }
          return;
        }

        form.classList.add('hidden');
        const conf = document.getElementById('confirmationCard');
        if (conf) {
          document.getElementById('confId').textContent = data.booking.id;
          document.getElementById('confStatus').textContent = data.booking.paymentStatus;
          document.getElementById('confSummary').textContent =
            `${data.booking.fullName} • ${data.booking.moveDate} (${data.booking.timeWindow}) • ` +
            `${data.booking.originAddress} -> ${data.booking.destinationAddress} • ` +
            `Estimate: $${data.booking.quote.lowEstimate.toLocaleString()} - $${data.booking.quote.highEstimate.toLocaleString()}`;
          conf.classList.remove('hidden');
        }
      } catch (err) {
        if (errBox) {
          errBox.textContent = 'Network error submitting your quote. Please try again.';
          errBox.classList.remove('hidden');
        }
      }
    });
  }

  refreshQuoteDisplay();
  loadConfigAndReviews();
});
