let stripe = null;
let elements = null;
let currentPaymentIntentId = null;
let stripeReady = false;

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
  document.getElementById('sumDeposit').textContent = '$' + q.depositAmount;
  document.getElementById('btnDepositText').textContent = '$' + q.depositAmount;
}

async function initApp() {
  // Set min date to tomorrow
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

  const notice = document.getElementById('stripeNotice');
  if (cfg.stripeConfigured && cfg.stripePublishableKey && window.Stripe) {
    stripe = Stripe(cfg.stripePublishableKey);
    stripeReady = true;
    notice.textContent = '256-bit SSL Encrypted Checkout powered by Stripe.';
  } else {
    notice.textContent = 'Live card checkout is in setup mode (add Stripe keys in Railway to accept cards). You can still submit quote requests below.';
    document.getElementById('initPayBtn').classList.add('hidden');
  }

  // Adjust default hours when home size changes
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

// Step 1 of payment: mount embedded Stripe Payment Element
document.getElementById('initPayBtn').addEventListener('click', async () => {
  hideError();
  const form = document.getElementById('bookingForm');
  if (!form.reportValidity()) return;

  const btn = document.getElementById('initPayBtn');
  btn.disabled = true;
  btn.textContent = 'Preparing Secure Checkout...';

  try {
    const payload = getFormPayload();
    const res = await fetch('/api/create-payment-intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingData: payload })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not initialize payment');

    elements = stripe.elements({ clientSecret: data.clientSecret });
    const paymentElement = elements.create('payment');
    document.getElementById('stripeContainer').classList.remove('hidden');
    paymentElement.mount('#payment-element');

    btn.classList.add('hidden');
    document.getElementById('confirmPayBtn').classList.remove('hidden');
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
    btn.textContent = 'Proceed to Deposit Payment';
  }
});

// Step 2 of payment: confirm card & save booking
document.getElementById('bookingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideError();
  if (!stripe || !elements) return;

  const confirmBtn = document.getElementById('confirmPayBtn');
  confirmBtn.disabled = true;
  confirmBtn.textContent = 'Processing Payment...';

  const { error, paymentIntent } = await stripe.confirmPayment({
    elements,
    redirect: 'if_required'
  });

  if (error) {
    showError(error.message);
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Pay Deposit & Confirm Booking';
    return;
  }

  if (paymentIntent && paymentIntent.status === 'succeeded') {
    await saveBooking(paymentIntent.id);
  }
});

// Alternative: save quote request without upfront payment
document.getElementById('requestQuoteOnlyBtn').addEventListener('click', async () => {
  hideError();
  const form = document.getElementById('bookingForm');
  if (!form.reportValidity()) return;
  await saveBooking(null);
});

async function saveBooking(paymentIntentId) {
  const payload = getFormPayload();
  payload.paymentIntentId = paymentIntentId;

  const res = await fetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    showError(data.error || 'Failed to save booking');
    return;
  }

  document.querySelector('.booking-layout').classList.add('hidden');
  const conf = document.getElementById('confirmationCard');
  conf.classList.remove('hidden');
  document.getElementById('confId').textContent = data.booking.id;
  document.getElementById('confStatus').textContent = data.booking.paymentStatus;
  document.getElementById('confDetails').textContent =
    `Scheduled for ${data.booking.moveDate} (${data.booking.timeWindow}) from ${data.booking.originAddress} to ${data.booking.destinationAddress}.`;
}

initApp();
