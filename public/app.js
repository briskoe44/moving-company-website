const minHoursMap = {
  studio: 2,
  '1bed': 3,
  '2bed': 4,
  '3bed': 5,
  '4bed': 6,
  commercial: 5
};

function getFormPayload() {
  const extras = Array.from(document.querySelectorAll('input[name="extras"]:checked')).map(el => el.value);
  return {
    moveType: document.getElementById('moveType').value,
    homeSize: document.getElementById('homeSize').value,
    crewSize: document.getElementById('crewSize').value,
    hours: document.getElementById('hours').value,
    distanceMiles: document.getElementById('distanceMiles').value,
    extras,
    moveDate: document.getElementById('moveDate').value,
    timeWindow: document.getElementById('timeWindow').value,
    originAddress: document.getElementById('originAddress').value,
    destinationAddress: document.getElementById('destinationAddress').value,
    fullName: document.getElementById('fullName').value,
    phone: document.getElementById('phone').value,
    email: document.getElementById('email').value,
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

  document.getElementById('sumCrew').textContent = payload.crewSize;
  document.getElementById('sumRate').textContent = q.hourlyRate;
  document.getElementById('sumHours').textContent = q.billedHours;
  document.getElementById('sumLabor').textContent = '$' + q.laborTotal;
  document.getElementById('sumMiles').textContent = payload.distanceMiles || 0;
  document.getElementById('sumTravel').textContent = '$' + q.travelFee;
  document.getElementById('sumExtras').textContent = '$' + q.extrasTotal;
  document.getElementById('sumSubtotal').textContent = '$' + q.subtotal;
}

async function initApp() {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  document.getElementById('moveDate').min = tomorrow;
  document.getElementById('moveDate').value = tomorrow;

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

  document.getElementById('homeSize').addEventListener('change', (e) => {
    const minH = minHoursMap[e.target.value] || 3;
    document.getElementById('hours').value = minH;
    refreshQuote();
  });

  ['moveType', 'crewSize', 'hours', 'distanceMiles'].forEach(id => {
    document.getElementById(id).addEventListener('change', refreshQuote);
    document.getElementById(id).addEventListener('input', refreshQuote);
  });
  document.querySelectorAll('input[name="extras"]').forEach(cb => {
    cb.addEventListener('change', refreshQuote);
  });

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

  const btn = document.getElementById('confirmBookingBtn');
  btn.disabled = true;
  btn.textContent = 'Saving Booking...';

  try {
    const payload = getFormPayload();
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save booking');

    document.querySelector('.booking-layout').classList.add('hidden');
    const conf = document.getElementById('confirmationCard');
    conf.classList.remove('hidden');
    document.getElementById('confId').textContent = data.booking.id;
    document.getElementById('confStatus').textContent = data.booking.paymentStatus;
    document.getElementById('confDetails').textContent =
      `Scheduled for ${data.booking.moveDate} (${data.booking.timeWindow}) from ${data.booking.originAddress} to ${data.booking.destinationAddress}.`;
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
    btn.textContent = 'Confirm Move Booking (Pay In Person)';
  }
});

initApp();
