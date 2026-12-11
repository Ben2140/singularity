'use strict';

const promotions = document.querySelectorAll('.intro-promo');
const selectedPromotion = Math.floor(Math.random() * promotions.length);
promotions.forEach((promotion, index) => { promotion.hidden = index !== selectedPromotion; });
