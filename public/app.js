document.addEventListener('DOMContentLoaded', () => {
  const state = {
    step: 1,
    originCoords: null,
    destCoords: null,
    miles: 10
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 1. Load live company variables (/api/config)
  async function loadRuntimeConfig() {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) return;
      const cfg = await res.json();

      const brandName = document.getElementById('brandName');
      const brandTagline = document.getElementById('brandTagline');
      const topPhone = document.getElementById('topPhoneLink');
      const footerBrand = document.getElementById('footerBrand');

      if (brandName && cfg.companyName) brandName.textContent = cfg.companyName;
      if (brandTagline && cfg.companyTagline) brandTagline.textContent = cfg.companyTagline;
      if (topPhone && cfg.companyPhone) {
        topPhone.textContent = cfg.companyPhone;
        topPhone.href = cfg.companyPhoneHref;
      }
      if (footerBrand && cfg.companyName) {
        footerBrand.textContent = `${cfg.companyName.toUpperCase()} — 24/7 MOVING, CLEANING & JUNK REMOVAL`;
      }
    } catch (_) {}
  }

  // 2. Load Live Google Reviews (/api/reviews)
  async function loadGoogleReviews() {
    const scoreEl = document.getElementById('liveRatingScore') || document.querySelector('.rating-summary-box strong');
    const countEl = document.getElementById('liveRatingCount') || document.querySelector('.rating-summary-box span');
    const btnEl = document.getElementById('writeReviewBtn') || document.querySelector('.reviews-actions a');
    const gridEl = document.getElementById('reviewsGrid') || document.querySelector('.reviews-grid');
    const subEl = document.getElementById('reviewsSubheading') || document.querySelector('.reviews-header p');

    try {
      const res = await fetch('/api/reviews');
      if (!res.ok) return;
      const data = await res.json();

      if (btnEl && data.reviewUrl) {
        btnEl.href = data.reviewUrl;
      }

      if (data.live) {
        if (scoreEl) {
          scoreEl.textContent = `★ ${Number(data.rating || 5).toFixed(1)} Google Rating`;
        }
        if (countEl) {
          countEl.textContent =
            data.userRatingsTotal > 0
              ? `Based on ${data.userRatingsTotal} verified Google review${data.userRatingsTotal === 1 ? '' : 's'}`
              : `${data.businessName || 'QUDRA'} • Verified Google Business Profile`;
        }
        if (subEl) {
          subEl.textContent = 'Verified customer ratings synced directly from our Google Business Profile.';
        }

        if (gridEl && Array.isArray(data.reviews) && data.reviews.length > 0) {
          gridEl.innerHTML = data.reviews
            .slice(0, 6)
            .map((r) => {
              const stars = '★'.repeat(Math.max(1, Math.min(5, Math.round(r.rating || 5))));
              return `
                <article class="review-card">
                  <div class="review-top">
                    <span class="review-stars">${stars}</span>
                    <span class="review-time">${escapeHtml(r.relative_time_description || 'Verified')}</span>
                  </div>
                  <p class="review-text">"${escapeHtml(r.text || 'Fast, careful, and professional 24/7 service.')}"</p>
                  <strong class="review-author">— ${escapeHtml(r.author_name || 'Verified Customer')}</strong>
                </article>
              `;
            })
            .join('');
        } else if (gridEl) {
          gridEl.innerHTML = `
            <div class="review-empty-card">
              <h3>Google Business Profile Connected (${escapeHtml(data.businessName || 'QUDRA')})</h3>
              <p>Your Google Business Profile is live and connected. Customer reviews submitted via "Leave a Google Review" will appear here automatically.</p>
            </div>
          `;
        }
      } else if (data.reason && gridEl) {
        // Show exact Google API error so you can fix it immediately in Google Cloud
        const existingBox = gridEl.querySelector('.review-empty-card p');
        if (existingBox) {
          existingBox.textContent = `Google API status: ${data.reason}`;
        }
      }
    } catch (_) {}
  }

  // 3. Approximate Location / Address Handler (Works regardless of button ID)
  async function handleApproxClick(btn) {
    const fieldWrap = btn.closest('.field') || btn.parentElement?.parentElement;
    let input =
      (btn.dataset.target && document.getElementById(btn.dataset.target)) ||
      (fieldWrap && fieldWrap.querySelector('input[type="text"]'));

    if (!input) {
      const isDest = /dest|drop/i.test(btn.id + ' ' + (btn.dataset.target || ''));
      input = document.getElementById(isDest ? 'destInput' : 'originInput');
    }
    if (!input) return;

    const isOrigin = input.id === 'originInput';
    btn.disabled = true;
    btn.textContent = 'Detecting...';
    input.placeholder = 'Finding nearby street...';

    const applyLookup = async (lat, lon) => {
      try {
        const res = await fetch('/api/reverse-geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat, lon })
        });
        const data = await res.json();
        if (data.ok && data.address) {
          input.value = data.address;
          if (isOrigin) {
            state.originCoords = data.lat && data.lon ? { lat: data.lat, lon: data.lon } : null;
          } else {
            state.destCoords = data.lat && data.lon ? { lat: data.lat, lon: data.lon } : null;
          }
          btn.classList.add('active');
          btn.textContent = 'Approximate Location ✓';
          await refreshDistance();
        } else {
          input.placeholder = 'Enter neighborhood, city, or ZIP...';
          btn.textContent = 'Approximate Location';
        }
      } catch (_) {
        input.placeholder = 'Enter neighborhood, city, or ZIP...';
        btn.textContent = 'Approximate Location';
      } finally {
        btn.disabled = false;
      }
    };

    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => applyLookup(pos.coords.latitude, pos.coords.longitude),
        () => applyLookup(null, null),
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
      );
    } else {
      applyLookup(null, null);
    }
  }

  // Attach to all .approx-btn buttons (and #approxOriginBtn / #approxDestBtn)
  document.querySelectorAll('.approx-btn, #approxOriginBtn, #approxDestBtn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      handleApproxClick(btn);
    });
  });

  // 4. Address Autocomplete Wiring
  function setupAutocomplete(inputId, listId, coordKey) {
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);
    if (!input || !list) return;

    let timer = null;
    input.addEventListener('input', () => {
      state[coordKey] = null;
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 3) {
        list.classList.add('hidden');
        list.innerHTML = '';
        return;
      }
      timer = setTimeout(async () => {
        try {
          const res = await fetch(`/api/places/autocomplete?q=${encodeURIComponent(q)}`);
          const data = await res.json();
          const items = data.suggestions || [];
          if (!items.length) {
            list.classList.add('hidden');
            return;
          }
          list.innerHTML = items
            .map((item, idx) => `<li data-idx="${idx}">${escapeHtml(item.label)}</li>`)
            .join('');
          list.classList.remove('hidden');

          list.querySelectorAll('li').forEach((li) => {
            li.addEventListener('click', async () => {
              const picked = items[Number(li.dataset.idx)];
              if (!picked) return;
              input.value = picked.label;
              state[coordKey] = { lat: picked.lat, lon: picked.lon };
              list.classList.add('hidden');
              await refreshDistance();
            });
          });
        } catch (_) {
          list.classList.add('hidden');
        }
      }, 280);
    });

    input.addEventListener('blur', () => {
      setTimeout(() => list.classList.add('hidden'), 180);
      refreshDistance();
    });
  }

  setupAutocomplete('originInput', 'originSuggestions', 'originCoords');
  setupAutocomplete('destInput', 'destSuggestions', 'destCoords');

  // 5. Distance & Live Pricing Calculation
  async function refreshDistance() {
    const origin = (document.getElementById('originInput')?.value || '').trim();
    const destination = (document.getElementById('destInput')?.value || '').trim();
    const badge = document.getElementById('routeBadge');
    const manualInput = document.getElementById('manualMiles');

    if (!origin || !destination) {
      updateLiveEstimate();
      return;
    }

    if (badge) badge.textContent = 'Calculating route distance...';

    try {
      const res = await fetch('/api/distance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin,
          destination,
          originCoords: state.originCoords,
          destCoords: state.destCoords
        })
      });
      const data = await res.json();
      if (data && Number.isFinite(data.miles)) {
        state.miles = data.miles;
        if (manualInput) manualInput.value = data.miles;
        if (badge) {
          badge.textContent = `Estimated Route: ~${data.miles} miles (${data.miles <= 10 ? 'First 10 mi free' : `${(data.miles - 10).toFixed(1)} billable mi`})`;
        }
      }
    } catch (_) {}
    updateLiveEstimate();
  }

  function updateLiveEstimate() {
    const crewSel = document.getElementById('crewSelect');
    const hoursInput = document.getElementById('hoursInput');
    const manualMiles = document.getElementById('manualMiles');
    const stairsSelect = document.getElementById('stairsSelect');

    const rate = crewSel ? Number(crewSel.value || 109) : 109;
    const hours = Math.max(2, hoursInput ? Number(hoursInput.value || 2) : 2);
    const miles = manualMiles ? Math.max(0, Number(manualMiles.value || state.miles || 10)) : 10;
    const stairsCost = stairsSelect ? Number(stairsSelect.value || 0) : 0;

    let extrasCost = 0;
    document.querySelectorAll('.extra-chk:checked').forEach((el) => {
      extrasCost += Number(el.dataset.cost || 0);
    });
    document.querySelectorAll('.supply-qty').forEach((el) => {
      const qty = Math.max(0, Number(el.value || 0));
      const price = Number(el.dataset.price || 0);
      extrasCost += qty * price;
    });

    const crewTotal = rate * hours;
    const mileageFee = rate === 79 ? 0 : 35 + Math.max(0, Math.round((miles - 10) * 2.5));
    const low = Math.round(crewTotal + mileageFee + stairsCost + extrasCost);
    const high = Math.round(low + rate * 0.28);

    const lowEl = document.getElementById('liveLow');
    const highEl = document.getElementById('liveHigh');
    const sumEl = document.getElementById('liveSummary');
    const bdCrew = document.getElementById('bdCrew');
    const bdTruck = document.getElementById('bdTruck');
    const bdStairs = document.getElementById('bdStairs');
    const bdExtras = document.getElementById('bdExtras');

    if (lowEl) lowEl.textContent = `$${low}`;
    if (highEl) highEl.textContent = `$${high}`;
    if (bdCrew) bdCrew.textContent = `$${crewTotal}`;
    if (bdTruck) bdTruck.textContent = `$${mileageFee}`;
    if (bdStairs) bdStairs.textContent = `$${stairsCost}`;
    if (bdExtras) bdExtras.textContent = `$${extrasCost}`;

    if (sumEl && crewSel) {
      const crewLabel = crewSel.options[crewSel.selectedIndex]?.text.split('—')[0].trim() || '2 Movers + Truck';
      sumEl.textContent = `${crewLabel} • ${hours} hrs • ~${miles} miles`;
    }
  }

  ['crewSelect', 'hoursInput', 'manualMiles', 'stairsSelect'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', updateLiveEstimate);
      el.addEventListener('change', updateLiveEstimate);
    }
  });
  document.querySelectorAll('.extra-chk, .supply-qty').forEach((el) => {
    el.addEventListener('change', updateLiveEstimate);
    el.addEventListener('input', updateLiveEstimate);
  });

  // 6. Wizard Step Navigation
  function goToStep(stepNum) {
    state.step = stepNum;
    document.querySelectorAll('.w-tab').forEach((tab) => {
      tab.classList.toggle('active', Number(tab.dataset.step) === stepNum);
    });
    document.querySelectorAll('.wizard-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `panel-${stepNum}`);
    });
  }

  document.querySelectorAll('.w-tab').forEach((tab) => {
    tab.addEventListener('click', () => goToStep(Number(tab.dataset.step)));
  });
  document.querySelectorAll('[data-next]').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.next)));
  });
  document.querySelectorAll('[data-prev]').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.prev)));
  });

  const lockRateBtn = document.getElementById('lockRateBtn');
  if (lockRateBtn) {
    lockRateBtn.addEventListener('click', () => {
      goToStep(3);
      document.getElementById('calculator')?.scrollIntoView({ behavior: 'smooth' });
    });
  }

  // 7. Service Area City Pills -> Pre-fill Calculator
  document.querySelectorAll('.city-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const city = pill.dataset.city || pill.textContent.trim();
      const originInput = document.getElementById('originInput');
      if (originInput) {
        originInput.value = city;
        state.originCoords = null;
      }
      goToStep(1);
      document.getElementById('calculator')?.scrollIntoView({ behavior: 'smooth' });
      refreshDistance();
    });
  });

  // 8. Final Quote Submission
  const quoteForm = document.getElementById('quoteForm');
  if (quoteForm) {
    quoteForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('formError');
      if (errEl) errEl.classList.add('hidden');

      const payload = {
        origin: document.getElementById('originInput')?.value || '',
        destination: document.getElementById('destInput')?.value || '',
        moveDate: document.getElementById('moveDate')?.value || '',
        crew: document.getElementById('crewSelect')?.value || '109',
        hours: document.getElementById('hoursInput')?.value || '2',
        miles: document.getElementById('manualMiles')?.value || state.miles,
        estimateRange: `${document.getElementById('liveLow')?.textContent || '$253'} – ${document.getElementById('liveHigh')?.textContent || '$283'}`,
        fullName: document.getElementById('fullName')?.value || '',
        phone: document.getElementById('phoneInput')?.value || '',
        email: document.getElementById('emailInput')?.value || '',
        notes: document.getElementById('notesInput')?.value || ''
      };

      try {
        const res = await fetch('/api/quotes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
          if (errEl) {
            errEl.textContent = data.error || 'Please fill out your name and phone number.';
            errEl.classList.remove('hidden');
          }
          return;
        }
        const shell = document.getElementById('wizardShell');
        const confirmCard = document.getElementById('confirmCard');
        if (shell) shell.classList.add('hidden');
        if (confirmCard) {
          confirmCard.classList.remove('hidden');
          const refEl = document.getElementById('confirmRef');
          const detEl = document.getElementById('confirmDetails');
          if (refEl) refEl.textContent = data.quote.id;
          if (detEl) {
            detEl.textContent = `We locked in your estimate (${payload.estimateRange}) for ${payload.fullName}. Our 24/7 dispatch team will text/call ${payload.phone} shortly.`;
          }
        }
      } catch (_) {
        if (errEl) {
          errEl.textContent = 'Network error submitting quote. Please call our 24/7 dispatch line.';
          errEl.classList.remove('hidden');
        }
      }
    });
  }

  // Initialize defaults
  const moveDateEl = document.getElementById('moveDate');
  if (moveDateEl && !moveDateEl.value) {
    moveDateEl.value = new Date().toISOString().split('T')[0];
  }
  loadRuntimeConfig();
  loadGoogleReviews();
  updateLiveEstimate();
});
