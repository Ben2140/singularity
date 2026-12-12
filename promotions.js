'use strict';

const promotions = document.querySelectorAll('.intro-promo');
const ROTATE_MIN_MS = 3 * 60000, ROTATE_MAX_MS = 5 * 60000;
let selectedPromotion = Math.floor(Math.random() * promotions.length);
function showPromotion() {
  promotions.forEach((promotion, index) => { promotion.hidden = index !== selectedPromotion; });
}
// Rotates to a different promotion every 3-5 minutes so long-open tabs keep varying.
function rotatePromotion() {
  if (promotions.length > 1) selectedPromotion = (selectedPromotion + 1 + Math.floor(Math.random() * (promotions.length - 1))) % promotions.length;
  showPromotion();
  scheduleRotation();
}
function scheduleRotation() {
  if (typeof setTimeout === 'function') setTimeout(rotatePromotion, ROTATE_MIN_MS + Math.random() * (ROTATE_MAX_MS - ROTATE_MIN_MS));
}
showPromotion();
scheduleRotation();
