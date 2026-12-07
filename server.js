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

      const reviews = Array.isArray(data.reviews) ? data.reviews : [];
      if (reviews.length > 0 && data.rating) {
        if (scoreEl) {
          scoreEl.textContent = `★ ${Number(data.rating).toFixed(1)} / 5.0`;
        }
        if (countEl) {
          countEl.textContent = `${data.userRatingsTotal} Verified Customer Review${data.userRatingsTotal === 1 ? '' : 's'}`;
        }
        if (subEl) {
          subEl.textContent = 'Real feedback from 24/7 moving, cleaning, and junk removal customers across CA & NV.';
        }
        if (gridEl) {
          gridEl.innerHTML = reviews
            .slice(0, 6)
            .map((r) => {
              const stars = '★'.repeat(Math.max(1, Math.min(5, Math.round(r.rating || 5))));
              return `
                <article class="review-card">
                  <div class="review-top">
                    <span class="review-stars">${stars}</span>
                    <span class="review-time">${escapeHtml(r.relative_time_description || 'Verified Review')}</span>
                  </div>
                  <p class="review-text">"${escapeHtml(r.text || '')}"</p>
                  <strong class="review-author">— ${escapeHtml(r.author_name || 'Verified Customer')}</strong>
                </article>
              `;
            })
            .join('');
        }
      } else {
        if (scoreEl) scoreEl.textContent = '24/7 Verified Dispatch';
        if (countEl) countEl.textContent = 'Click "Leave a Google Review" to share feedback';
        if (subEl) {
          subEl.textContent = 'Completed a move, cleanout, or hauling job with QUDRA? Leave us a review on Google.';
        }
        if (gridEl) {
          gridEl.innerHTML = `
            <div class="review-empty-card">
              <h3>Customer Reviews &amp; Google Feedback</h3>
              <p>We serve homeowners, renters, and businesses 24/7 across California and Nevada. Use the <strong>Leave a Google Review</strong> button above to post your experience directly on our Google Business Profile.</p>
            </div>
          `;
        }
      }
    } catch (_) {}
  }
