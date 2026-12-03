(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const arena = $('arena');
  const player = $('player');
  const entitiesEl = $('entities');
  const overlay = $('overlay');
  const startButton = $('start-button');
  const laneButtons = [...document.querySelectorAll('[data-lane]')];
  const roleButtons = [...document.querySelectorAll('[data-role]')];
  const LANES = 3;
  const MAX_SHIELDS = 3;
  const RACE_SECONDS = 60;
  const PLAYER_BOTTOM = 92;

  let running = false;
  let role = null;
  let lane = 1;
  let score = 0;
  let shields = MAX_SHIELDS;
  let elapsed = 0;
  let lastFrame = 0;
  let nextObstacle = 1.2;
  let entities = [];
  let animationId;
  let pointerStartX = null;
  let pointerStartY = null;

  function setNotice(message, tone = '') {
    const notice = $('notice');
    notice.textContent = message;
    notice.classList.toggle('danger', tone === 'danger');
    notice.classList.toggle('reward', tone === 'reward');
  }

  function updateHud() {
    $('score').textContent = String(score).padStart(4, '0');
    $('time').textContent = String(Math.floor(elapsed));
    $('shields').textContent = '◆'.repeat(shields) + '◇'.repeat(MAX_SHIELDS - shields);
    $('shields').setAttribute('aria-label', `${shields} of ${MAX_SHIELDS} shields`);
    $('role-status').textContent = role ? role.toUpperCase() : 'CHOOSE SIDE';
  }

  function chooseRole(nextRole) {
    if (running || !['bull', 'bear'].includes(nextRole)) return;
    role = nextRole;
    roleButtons.forEach((button) => {
      const selected = button.dataset.role === role;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    startButton.disabled = false;
    $('car-label').textContent = role === 'bull' ? 'BULL' : 'BEAR';
    player.classList.toggle('bull-car', role === 'bull');
    player.classList.toggle('bear-car', role === 'bear');
    $('role-hint').textContent = role === 'bull'
      ? 'BULL GRID · dodge Short liquidation traffic'
      : 'BEAR GRID · dodge Long liquidation traffic';
    updateHud();
  }

  function setLane(nextLane) {
    lane = Math.max(0, Math.min(LANES - 1, nextLane));
    player.style.setProperty('--lane', lane);
    laneButtons.forEach((button, index) => {
      button.classList.toggle('active', index === lane);
      button.setAttribute('aria-pressed', String(index === lane));
    });
    if (navigator.vibrate && running) navigator.vibrate(8);
  }

  function createObstacle() {
    const side = Math.random() < 0.5 ? 'long' : 'short';
    const kind = side === role ? 'flow' : 'hazard';
    const value = Math.round((30 + Math.random() * 470) / 10) * 1000;
    const targetLane = Math.floor(Math.random() * LANES);
    const element = document.createElement('div');
    element.className = `race-event ${kind} ${side}`;
    element.style.setProperty('--event-lane', targetLane);

    const icon = kind === 'hazard' ? '✹' : '↗';
    const title = kind === 'hazard' ? `#BTC ${side.toUpperCase()} LIQ.` : `${side.toUpperCase()} FLOW`;
    element.innerHTML = `<span class="event-icon" aria-hidden="true">${icon}</span><strong>${title}</strong><small>$${(value / 1000).toFixed(1)}K SIM</small>`;
    entitiesEl.appendChild(element);

    const entity = {
      side,
      kind,
      lane: targetLane,
      value,
      element,
      y: -84,
      settled: false,
    };
    entities.push(entity);
    $('market-state').textContent = kind === 'hazard' ? 'TRAFFIC AHEAD' : 'SAFE FLOW';
    $('market-state').style.color = kind === 'hazard' ? 'var(--red)' : 'var(--cyan)';
    $('ticker-text').textContent = `SIMULATED ${side.toUpperCase()} ${kind === 'hazard' ? 'LIQUIDATION HAZARD' : 'FLOW BONUS'} · lane ${targetLane + 1}`;
    return entity;
  }

  function resolveEntity(entity, collision) {
    if (entity.settled) return;
    entity.settled = true;
    if (entity.kind === 'hazard' && collision) {
      shields = Math.max(0, shields - 1);
      score = Math.max(0, score - 75);
      entity.element.classList.add('crash');
      setNotice(shields > 0 ? 'CRASH! SHIELD LOST — SWITCH LANES' : 'WRECKED! RACE OVER', 'danger');
      if (navigator.vibrate) navigator.vibrate([70, 40, 100]);
      if (shields <= 0) endRace(true);
    } else if (entity.kind === 'flow' && collision) {
      const points = 25 + Math.floor(entity.value / 10_000);
      score += points;
      entity.element.classList.add('collected');
      setNotice(`CLEAN DRAFT +${points}`, 'reward');
      if (navigator.vibrate) navigator.vibrate(16);
    } else if (entity.kind === 'hazard') {
      score += 15;
      setNotice('CLOSE CALL +15', 'reward');
    }
    updateHud();
  }

  function endRace(crashed = false) {
    if (!running) return;
    running = false;
    cancelAnimationFrame(animationId);
    $('market-state').textContent = crashed ? 'RACE OVER' : 'FINISH';
    $('market-state').style.color = crashed ? 'var(--red)' : 'var(--cyan)';
    $('ticker-text').textContent = 'SIMULATION COMPLETE — no real positions or orders were involved';
    $('overlay-icon').textContent = crashed ? '💥' : '🏁';
    $('overlay-eyebrow').textContent = 'RACE COMPLETE';
    $('overlay-title').textContent = crashed ? 'Out of shields!' : 'Finish line!';
    $('overlay-copy').textContent = `${role.toUpperCase()} racer · score ${score} · survived ${Math.floor(elapsed)} seconds. All traffic was fictional and generated in your browser.`;
    startButton.innerHTML = 'RACE AGAIN <span>→</span>';
    overlay.classList.remove('hidden');
  }

  function frame(timestamp) {
    if (!running) return;
    if (!lastFrame) lastFrame = timestamp;
    const delta = Math.min((timestamp - lastFrame) / 1000, 0.05);
    lastFrame = timestamp;
    elapsed += delta;

    if (elapsed >= RACE_SECONDS) {
      score += shields * 100;
      updateHud();
      endRace(false);
      return;
    }

    if (elapsed >= nextObstacle) {
      createObstacle();
      const pace = Math.min(1.05, elapsed * 0.009);
      nextObstacle = elapsed + Math.max(0.9, 1.8 - pace) + Math.random() * 0.75;
    }

    const eventSpeed = Math.min(285, 155 + elapsed * 1.7);
    const playerY = arena.clientHeight - PLAYER_BOTTOM;
    for (const entity of entities) {
      if (entity.settled) continue;
      entity.y += eventSpeed * delta;
      entity.element.style.top = `${entity.y}px`;
      if (!entity.checked && entity.y + 46 >= playerY - 20) {
        entity.checked = true;
        resolveEntity(entity, entity.lane === lane);
      }
      if (entity.y > arena.clientHeight + 90) entity.settled = true;
    }

    entities = entities.filter((entity) => {
      if (!entity.settled) return true;
      entity.element.remove();
      return false;
    });

    score += Math.floor(delta * 3);
    updateHud();
    if (running) animationId = requestAnimationFrame(frame);
  }

  function startRace() {
    if (!role) return;
    cancelAnimationFrame(animationId);
    entities.forEach((entity) => entity.element.remove());
    entities = [];
    score = 0;
    shields = MAX_SHIELDS;
    elapsed = 0;
    lastFrame = 0;
    nextObstacle = 1.2;
    running = true;
    setLane(1);
    updateHud();
    $('market-state').textContent = 'RACE LIVE';
    $('market-state').style.color = 'var(--cyan)';
    $('ticker-text').textContent = 'SIMULATED TRAFFIC ONLY — no live market data or real orders';
    $('overlay-icon').textContent = '🏁';
    $('overlay-eyebrow').textContent = 'SIMULATION RACE';
    $('overlay-title').textContent = 'Race the market!';
    $('overlay-copy').textContent = 'Swipe or tap a lane to steer. Avoid opposing liquidation hazards and draft through matching-side flows.';
    startButton.innerHTML = 'START RACE <span>→</span>';
    overlay.classList.add('hidden');
    animationId = requestAnimationFrame(frame);
  }

  roleButtons.forEach((button) => button.addEventListener('click', () => chooseRole(button.dataset.role)));
  laneButtons.forEach((button, index) => button.addEventListener('click', () => setLane(index)));
  startButton.addEventListener('click', startRace);

  arena.addEventListener('pointerdown', (event) => {
    if (!running || event.target.closest('.lane-controls')) return;
    pointerStartX = event.clientX;
    pointerStartY = event.clientY;
    if (event.pointerType === 'mouse') {
      const rect = arena.getBoundingClientRect();
      setLane(Math.floor(((event.clientX - rect.left) / rect.width) * LANES));
    }
  });
  arena.addEventListener('pointerup', (event) => {
    if (!running || pointerStartX === null) return;
    const dx = event.clientX - pointerStartX;
    const dy = event.clientY - pointerStartY;
    if (Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy)) {
      setLane(lane + (dx < 0 ? -1 : 1));
    } else if (event.pointerType !== 'mouse') {
      const rect = arena.getBoundingClientRect();
      setLane(Math.floor(((event.clientX - rect.left) / rect.width) * LANES));
    }
    pointerStartX = null;
    pointerStartY = null;
  });
  arena.addEventListener('pointercancel', () => { pointerStartX = null; pointerStartY = null; });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === '1') setLane(lane - 1);
    if (event.key === 'ArrowRight' || event.key === 'd' || event.key === '3') setLane(lane + 1);
    if (event.key === 'ArrowUp' || event.key === '2') setLane(1);
  });

  startButton.disabled = true;
  setLane(1);
  updateHud();
})();
