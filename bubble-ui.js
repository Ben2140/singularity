(() => {
  'use strict';

  const container = document.getElementById('entities');
  const arena = document.getElementById('arena');
  if (!container || !arena) return;

  function sizeBubble(element) {
    if (!element.matches('.entity') || element.dataset.sized === 'true') return;
    const details = element.querySelector('.bubble-details')?.textContent || '';
    const match = details.match(/\$([\d.]+)\s*([KMB])?/i);
    const multiplier = match ? ({ K: 1e3, M: 1e6, B: 1e9 }[String(match[2] || '').toUpperCase()] || 1) : 1;
    const amount = match ? Number(match[1]) * multiplier : 100_000;
    const relative = Math.max(0, Math.min(1, (amount - 100_000) / 900_000));
    const width = arena.clientWidth;
    const mobileCap = width < 600 ? width * 0.34 : 174;
    const diameter = Math.round(Math.min(mobileCap, 104 + relative * 66));
    element.style.setProperty('--bubble-diameter', `${diameter}px`);
    element.dataset.sized = 'true';
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        sizeBubble(node);
        node.querySelectorAll?.('.entity').forEach(sizeBubble);
      }
    }
  });

  observer.observe(container, { childList: true, subtree: true });
  window.addEventListener('resize', () => {
    container.querySelectorAll('.entity').forEach((bubble) => {
      bubble.dataset.sized = 'false';
      sizeBubble(bubble);
    });
  }, { passive: true });
})();
