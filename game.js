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
  const RUN_SECONDS = 60;
  const PLAYER_Y_OFFSET = 74;

  let running = false;
  let role = null;
  let playerX = 0.5;
  let score = 0;
  let shields = MAX_SHIELDS;
  let elapsed = 0;
  let lastFrame = 0;
  let nextEvent = 0;
  let nextPosition = 0;
  let entities = [];
  let noticeTimeout;
  let animationId;
  let pointerActive = false;

  function setNotice(message, tone = '') {
    const notice = $('notice');
    notice.textContent = message;
    notice.style.color = tone === 'danger' ? 'var(--red)' : tone === 'reward' ? 'var(--gold)' : '';
    clearTimeout(noticeTimeout);
    noticeTimeout = setTimeout(() => {
      if (!running) return;
      notice.textContent = 'DRAG TO CATCH · DODGE SPIKES';
      notice.style.color = '';
    }, 1400);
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
    $('role-hint').textContent = role === 'bull'
      ? 'Catch LONG positions · avoid SHORT liquidation spikes'
      : 'Catch SHORT positions · avoid LONG liquidation spikes';
    updateHud();
  }

  function movePlayer(clientX) {
    const bounds = arena.getBoundingClientRect();
    playerX = Math.max(0.08, Math.min(0.92, (clientX - bounds.left) / bounds.width));
    player.style.left = `${playerX * 100}%`;
    const lane = Math.max(0, Math.min(LANES - 1, Math.floor(playerX * LANES)));
    laneButtons.forEach((button, index) => {
      button.classList.toggle('active', index === lane);
      button.setAttribute('aria-pressed', String(index === lane));
    });
  }

  function valueLabel(value) {
    return `$${(value / 1000).toFixed(1)}K`;
  }

  function addEntity(kind, side) {
    const element = document.createElement('div');
    element.className = `entity ${kind} ${side}`;
    const value = Math.round((100 + Math.random() * 900) / 10) * 10_000;
    const entity = {
      kind,
      side,
      value,
      price: 45_000 + Math.random() * 20_000,
      leverage: [10, 20, 25, 40, 50, 75, 100][Math.floor(Math.random() * 7)],
      x: 0.08 + Math.random() * 0.84,
      element,
      age: 0,
      duration: kind === 'liquidation' ? Math.max(2.2, 3.2 - elapsed * 0.008) : 5.2,
      settled: false,
    };
    element.style.left = `${entity.x * 100}%`;
    if (kind === 'liquidation') {
      element.innerHTML = `<span class="bubble-icon" aria-hidden="true">🔴</span><strong class="bubble-title"></strong><small class="bubble-details"></small><small class="bubble-caption">SIMULATED · DODGE</small>`;
    } else {
      element.innerHTML = `<span class="bubble-icon" aria-hidden="true">◉</span><strong class="bubble-title"></strong><small class="bubble-details"></small><small class="bubble-caption">SIMULATED · CATCH</small>`;
    }
    const title = element.querySelector('.bubble-title');
    const details = element.querySelector('.bubble-details');
    if (kind === 'liquidation') {
      title.textContent = `#BTC Liquidated ${side === 'long' ? 'Long' : 'Short'}`;
      details.textContent = `${valueLabel(value)} at $${(entity.price / 1000).toFixed(1)}k`;
    } else {
      title.textContent = `${side === 'long' ? 'Long' : 'Short'} Opened`;
      details.textContent = `${valueLabel(value)} at ${entity.leverage}x`;
    }
    entitiesEl.appendChild(element);
    entities.push(entity);
    return entity;
  }

  function isThreat(entity) {
    return entity.kind === 'liquidation' && entity.side !== role;
  }

  function positionEntity(entity) {
    const progress = Math.min(entity.age / entity.duration, 1);
    const startY = 76;
    const endY = Math.max(startY + 40, arena.clientHeight - PLAYER_Y_OFFSET);
    const y = startY + progress * (endY - startY);
    entity.element.style.top = `${y}px`;
    return { x: entity.x * arena.clientWidth, y, progress };
  }

  function valuePoints(value, base = 25) {
    return base + Math.floor(value / 100_000) * 25;
  }

  function popEntity(entity) {
    const effect = document.createElement('div');
    effect.className = 'pop-effect';
    effect.style.left = `${entity.x * 100}%`;
    effect.style.top = `${Math.max(76, arena.clientHeight - PLAYER_Y_OFFSET)}px`;
    effect.setAttribute('aria-hidden', 'true');
    effect.innerHTML = '<i></i><i></i><i></i><i></i><i></i><i></i><b>✦</b>';
    entitiesEl.appendChild(effect);
    setTimeout(() => effect.remove(), 650);
  }

  function settleEntity(entity, caught) {
    if (entity.settled) return;
    entity.settled = true;
    if (caught) {
      if (entity.kind === 'position') {
        const points = valuePoints(entity.value, 100);
        score += points;
        shields = Math.min(MAX_SHIELDS, shields + 1);
        entity.element.classList.add('popped');
        popEntity(entity);
        setNotice(`${entity.side.toUpperCase()} CAUGHT +${points} · SHIELD UP`, 'reward');
        $('ticker-text').textContent = `${entity.side.toUpperCase()} POSITION CAUGHT — +${points} points, shield restored`;
        if (navigator.vibrate) navigator.vibrate(20);
      } else if (isThreat(entity)) {
        if (shields > 0) {
          shields -= 1;
          score = Math.max(0, score - 50);
          entity.element.classList.add('hit');
          setNotice('SPIKED — SHIELD LOST!', 'danger');
          if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
          if (shields <= 0) endRun();
        } else {
          endRun();
        }
      } else {
        const points = valuePoints(entity.value, 50);
        score += points;
        entity.element.classList.add('popped');
        popEntity(entity);
        setNotice(`LIQUIDATION CAUGHT +${points}`, 'reward');
      }
    } else if (entity.kind === 'position') {
      setNotice(`${entity.side.toUpperCase()} POSITION MISSED`);
    } else if (isThreat(entity)) {
      const points = valuePoints(entity.value);
      score += points;
      setNotice(`DODGED SPIKES +${points}`, 'reward');
    }
    updateHud();
  }

  function spawnLiquidation() {
    const side = Math.random() < 0.5 ? 'long' : 'short';
    const entity = addEntity('liquidation', side);
    const threat = side !== role;
    $('market-state').textContent = threat ? 'SPIKES INBOUND' : 'SAFE FLOW';
    $('market-state').style.color = threat ? 'var(--red)' : 'var(--gold)';
    $('ticker-text').textContent = `SIMULATED ${side.toUpperCase()} LIQUIDATION BUBBLE · fictional event`;
    setNotice(threat ? `${side.toUpperCase()} LIQUIDATION — DODGE!` : 'SAFE FLOW — MOVE THROUGH TO SCORE', threat ? 'danger' : 'reward');
    return entity;
  }

  function spawnPosition() {
    const entity = addEntity('position', role);
    $('market-state').textContent = `${role.toUpperCase()} POSITION`;
    $('market-state').style.color = 'var(--gold)';
    $('ticker-text').textContent = `SIMULATED ${role.toUpperCase()} POSITION BUBBLE · fictional event`;
    setNotice(`CATCH THE ${role.toUpperCase()} BUBBLE`, 'reward');
    return entity;
  }

  function endRun() {
    if (!running) return;
    running = false;
    cancelAnimationFrame(animationId);
    $('market-state').textContent = 'RUN OVER';
    $('market-state').style.color = 'var(--red)';
    $('ticker-text').textContent = 'SIMULATION COMPLETE — no real positions or orders were involved';
    $('overlay-icon').textContent = '◌';
    $('overlay-eyebrow').textContent = 'RUN COMPLETE';
    $('overlay-title').textContent = shields <= 0 ? 'Liquidity depleted.' : 'Simulation complete.';
    $('overlay-copy').textContent = `${role.toUpperCase()} run · score ${score} · survived ${Math.floor(elapsed)} seconds. Higher-value simulated events award more points.`;
    startButton.innerHTML = 'PLAY AGAIN <span>→</span>';
    overlay.classList.remove('hidden');
  }

  function frame(timestamp) {
    if (!running) return;
    if (!lastFrame) lastFrame = timestamp;
    const delta = Math.min((timestamp - lastFrame) / 1000, 0.05);
    lastFrame = timestamp;
    elapsed += delta;

    if (elapsed >= RUN_SECONDS) {
      score += shields * 100;
      updateHud();
      endRun();
      return;
    }

    if (elapsed >= nextEvent) {
      spawnLiquidation();
      nextEvent = elapsed + Math.max(2.5, 5.3 - elapsed * 0.025) + Math.random() * 2.2;
      nextPosition = Math.max(nextPosition, elapsed + 1.1 + Math.random() * 1.2);
    }

    const activeThreat = entities.some((entity) => !entity.settled && isThreat(entity));
    if (!activeThreat && elapsed >= nextPosition) {
      spawnPosition();
      nextPosition = elapsed + 3.8 + Math.random() * 1.8;
    }

    const arenaRect = arena.getBoundingClientRect();
    const playerRect = player.getBoundingClientRect();
    const playerCenterX = playerRect.left - arenaRect.left + playerRect.width / 2;
    const playerCenterY = playerRect.top - arenaRect.top + playerRect.height / 2;

    for (const entity of entities) {
      if (entity.settled) continue;
      entity.age += delta;
      const { x, y } = positionEntity(entity);
      const rect = entity.element.getBoundingClientRect();
      const radiusX = (rect.width + playerRect.width) / 2;
      const radiusY = (rect.height + playerRect.height) / 2;
      const inContactZone = Math.abs(y - playerCenterY) <= Math.max(radiusY * 0.58, 18);
      const overlaps = Math.abs(x - playerCenterX) <= radiusX * 0.72;

      if (inContactZone) {
        settleEntity(entity, overlaps);
      } else if (entity.age >= entity.duration) {
        settleEntity(entity, false);
      }
    }

    entities = entities.filter((entity) => {
      if (!entity.settled) return true;
      entity.element.remove();
      return false;
    });
    updateHud();
    if (running) animationId = requestAnimationFrame(frame);
  }

  function startRun() {
    if (!role) {
      setNotice('PICK BULL OR BEAR FIRST');
      return;
    }
    cancelAnimationFrame(animationId);
    entities.forEach((entity) => entity.element.remove());
    entities = [];
    score = 0;
    shields = MAX_SHIELDS;
    elapsed = 0;
    lastFrame = 0;
    nextEvent = 1.8;
    nextPosition = 2.8;
    running = true;
    playerX = 0.5;
    player.style.left = '50%';
    updateHud();
    $('market-state').textContent = 'SIMULATION LIVE';
    $('market-state').style.color = 'var(--cyan)';
    $('ticker-text').textContent = 'SIMULATED EVENTS ONLY — no live market data or real orders';
    $('notice').textContent = 'DRAG TO CATCH · DODGE SPIKES';
    $('notice').style.color = '';
    $('overlay-icon').textContent = '◈';
    $('overlay-eyebrow').textContent = 'SIMULATION MODE';
    $('overlay-title').textContent = 'Catch bubbles. Dodge spikes.';
    $('overlay-copy').textContent = 'Drag or move your pointer to guide your catcher. Pop matching position bubbles and avoid spiked opposing liquidations.';
    startButton.innerHTML = 'START RUN <span>→</span>';
    overlay.classList.add('hidden');
    animationId = requestAnimationFrame(frame);
  }

  roleButtons.forEach((button) => button.addEventListener('click', () => chooseRole(button.dataset.role)));
  laneButtons.forEach((button, index) => button.addEventListener('click', () => {
    const bounds = arena.getBoundingClientRect();
    movePlayer(bounds.left + bounds.width * ((index + 0.5) / LANES));
  }));
  startButton.addEventListener('click', startRun);

  arena.addEventListener('pointerdown', (event) => {
    if (!running || event.target.closest('.lane-controls')) return;
    pointerActive = true;
    if (arena.setPointerCapture) arena.setPointerCapture(event.pointerId);
    movePlayer(event.clientX);
  });
  arena.addEventListener('pointermove', (event) => {
    if (running && (pointerActive || event.pointerType === 'mouse')) movePlayer(event.clientX);
  });
  const stopPointer = () => { pointerActive = false; };
  arena.addEventListener('pointerup', stopPointer);
  arena.addEventListener('pointercancel', stopPointer);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === '1') movePlayer(arena.getBoundingClientRect().left + arena.getBoundingClientRect().width * Math.max(0.08, playerX - 0.08));
    if (event.key === 'ArrowRight' || event.key === '3') movePlayer(arena.getBoundingClientRect().left + arena.getBoundingClientRect().width * Math.min(0.92, playerX + 0.08));
    if (event.key === '2') movePlayer(arena.getBoundingClientRect().left + arena.getBoundingClientRect().width * 0.5);
  });

  startButton.disabled = true;
  player.style.left = '50%';
  updateHud();
})();
