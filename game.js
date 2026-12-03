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

  let running = false;
  let role = null;
  let lane = 1;
  let score = 0;
  let shields = MAX_SHIELDS;
  let elapsed = 0;
  let lastFrame = 0;
  let nextEvent = 0;
  let nextPosition = 0;
  let entities = [];
  let noticeTimeout;
  let animationId;

  function setNotice(message, tone = '') {
    const notice = $('notice');
    notice.textContent = message;
    notice.style.color = tone === 'danger' ? 'var(--red)' : tone === 'reward' ? 'var(--gold)' : '';
    clearTimeout(noticeTimeout);
    noticeTimeout = setTimeout(() => {
      if (!running) return;
      notice.textContent = 'WATCH THE LANES';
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
      ? 'Catch LONG positions · avoid SHORT liquidations'
      : 'Catch SHORT positions · avoid LONG liquidations';
    updateHud();
  }

  function moveTo(targetLane) {
    if (!Number.isInteger(targetLane) || targetLane < 0 || targetLane >= LANES) return;
    lane = targetLane;
    player.style.left = `${((lane + 0.5) / LANES) * 100}%`;
    laneButtons.forEach((button, index) => {
      button.classList.toggle('active', index === lane);
      button.setAttribute('aria-pressed', String(index === lane));
    });
    if (navigator.vibrate && running) navigator.vibrate(8);
  }

  function addEntity(kind, side, targetLane) {
    const element = document.createElement('div');
    element.className = `entity ${kind} ${side}`;
    element.style.left = `${((targetLane + 0.5) / LANES) * 100}%`;
    entitiesEl.appendChild(element);
    const entity = {
      kind,
      side,
      lane: targetLane,
      value: Math.round((100 + Math.random() * 900) / 10) * 10_000,
      element,
      age: 0,
      duration: kind === 'liquidation' ? Math.max(2.2, 3.15 - elapsed * 0.008) : 4.1,
      warned: false,
      settled: false,
    };
    entities.push(entity);
    return entity;
  }

  function isThreat(entity) {
    return entity.kind === 'liquidation' && entity.side !== role;
  }

  function renderEntity(entity) {
    const progress = Math.min(entity.age / entity.duration, 1);
    const y = 82 + progress * (arena.clientHeight - 160);
    entity.element.style.top = `${y}px`;
    const value = `$${Math.round(entity.value / 1000)}K SIM`;
    if (entity.kind === 'liquidation') {
      const label = entity.side === 'long' ? 'LONG LIQUIDATION' : 'SHORT LIQUIDATION';
      entity.element.innerHTML = `<span>${label}</span><small>${value}</small><span class="bar" style="width:${Math.max(4, (1 - progress) * 100)}%"></span>`;
    } else {
      entity.element.innerHTML = `<span>${entity.side.toUpperCase()} POSITION</span><small>${value} · CATCH</small><span class="bar" style="width:${Math.max(4, (1 - progress) * 100)}%"></span>`;
    }
  }

  function spawnLiquidation() {
    const side = Math.random() < 0.5 ? 'long' : 'short';
    const targetLane = Math.floor(Math.random() * LANES);
    addEntity('liquidation', side, targetLane);
    const threat = side !== role;
    $('market-state').textContent = threat ? 'DANGER INBOUND' : 'LIQUIDATION FLOW';
    $('market-state').style.color = threat ? 'var(--red)' : 'var(--gold)';
    $('ticker-text').textContent = `SIMULATED ${side.toUpperCase()} LIQUIDATION — lane ${targetLane + 1} · fictional event`;
    setNotice(threat ? `${side.toUpperCase()} LIQUIDATION — MOVE!` : `${side.toUpperCase()} FLOW — WATCH FOR VALUE`, threat ? 'danger' : 'reward');
  }

  function spawnPosition() {
    const targetLane = Math.floor(Math.random() * LANES);
    const entity = addEntity('position', role, targetLane);
    entity.duration = 4.1;
    $('market-state').textContent = `${role.toUpperCase()} SETUP`;
    $('market-state').style.color = 'var(--gold)';
    $('ticker-text').textContent = `SIMULATED ${role.toUpperCase()} POSITION — lane ${targetLane + 1} · fictional event`;
    setNotice(`CATCH THE ${role.toUpperCase()} POSITION`, 'reward');
  }

  function valuePoints(value, base = 25) {
    return base + Math.floor(value / 100_000) * 25;
  }

  function settleEntity(entity) {
    if (entity.settled) return;
    entity.settled = true;
    if (entity.kind === 'liquidation') {
      if (isThreat(entity)) {
        if (entity.lane === lane) {
          if (shields > 0) {
            shields -= 1;
            score = Math.max(0, score - 50);
            setNotice('LIQUIDATED — SHIELD LOST', 'danger');
            if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
            if (shields <= 0) endRun();
          } else {
            endRun();
          }
        } else {
          const points = valuePoints(entity.value);
          score += points;
          setNotice(`DODGED ${entity.side.toUpperCase()} WAVE +${points}`, 'reward');
        }
      } else if (entity.lane === lane) {
        const points = valuePoints(entity.value, 50);
        score += points;
        setNotice(`CAUGHT ${entity.side.toUpperCase()} FLOW +${points}`, 'reward');
      }
      $('market-state').textContent = 'AFTERSHOCK';
      $('market-state').style.color = 'var(--muted)';
    } else if (entity.lane === lane) {
      const points = valuePoints(entity.value, 100);
      score += points;
      shields = Math.min(MAX_SHIELDS, shields + 1);
      setNotice(`${entity.side.toUpperCase()} CAUGHT +${points} · SHIELD UP`, 'reward');
      $('ticker-text').textContent = `${entity.side.toUpperCase()} POSITION CAUGHT — +${points} points, shield restored`;
      if (navigator.vibrate) navigator.vibrate(20);
    } else {
      setNotice(`${entity.side.toUpperCase()} POSITION MISSED`, '');
    }
    updateHud();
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
      nextPosition = Math.max(nextPosition, elapsed + 1.6 + Math.random() * 1.3);
    }

    const activeThreat = entities.some((entity) => !entity.settled && isThreat(entity));
    if (!activeThreat && elapsed >= nextPosition) {
      spawnPosition();
      nextPosition = elapsed + 4.5 + Math.random() * 2;
    }

    for (const entity of entities) {
      if (entity.settled) continue;
      entity.age += delta;
      renderEntity(entity);
      if (!entity.warned && isThreat(entity) && entity.age > entity.duration - 0.85) {
        entity.warned = true;
        if (entity.lane === lane) setNotice('IMPACT IMMINENT — SWITCH LANES!', 'danger');
      }
      if (entity.age >= entity.duration) settleEntity(entity);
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
    nextPosition = 3.2;
    lane = 1;
    running = true;
    moveTo(lane);
    updateHud();
    $('market-state').textContent = 'SIMULATION LIVE';
    $('market-state').style.color = 'var(--cyan)';
    $('ticker-text').textContent = 'SIMULATED EVENTS ONLY — no live market data or real orders';
    $('notice').textContent = 'WATCH THE LANES';
    $('notice').style.color = '';
    $('overlay-icon').textContent = '◈';
    $('overlay-eyebrow').textContent = 'SIMULATION MODE';
    $('overlay-title').textContent = 'Can you stay liquid?';
    $('overlay-copy').textContent = 'Catch positions that match your side and dodge the opposing side’s liquidation waves.';
    startButton.innerHTML = 'START RUN <span>→</span>';
    overlay.classList.add('hidden');
    animationId = requestAnimationFrame(frame);
  }

  roleButtons.forEach((button) => button.addEventListener('click', () => chooseRole(button.dataset.role)));
  laneButtons.forEach((button) => button.addEventListener('click', () => moveTo(Number(button.dataset.lane))));
  startButton.addEventListener('click', startRun);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === '1') moveTo(Math.max(0, lane - 1));
    if (event.key === 'ArrowRight' || event.key === '3') moveTo(Math.min(LANES - 1, lane + 1));
    if (event.key === '2') moveTo(1);
  });
  let touchStartX = null;
  arena.addEventListener('touchstart', (event) => { touchStartX = event.changedTouches[0].clientX; }, { passive: true });
  arena.addEventListener('touchend', (event) => {
    if (touchStartX === null) return;
    const deltaX = event.changedTouches[0].clientX - touchStartX;
    if (Math.abs(deltaX) > 30) moveTo(deltaX < 0 ? Math.max(0, lane - 1) : Math.min(LANES - 1, lane + 1));
    touchStartX = null;
  }, { passive: true });

  startButton.disabled = true;
  moveTo(lane);
  updateHud();
})();
