(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const arena = $('arena');
  const player = $('player');
  const entitiesEl = $('entities');
  const overlay = $('overlay');
  const startButton = $('start-button');
  const laneButtons = [...document.querySelectorAll('[data-lane]')];
  const LANES = 3;
  const MAX_SHIELDS = 3;
  const RUN_SECONDS = 60;

  let running = false;
  let lane = 1;
  let score = 0;
  let shields = MAX_SHIELDS;
  let elapsed = 0;
  let lastFrame = 0;
  let nextEvent = 0;
  let nextWhale = 0;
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

  function addEntity(kind, targetLane) {
    const element = document.createElement('div');
    element.className = `entity ${kind}`;
    element.style.left = `${((targetLane + 0.5) / LANES) * 100}%`;
    entitiesEl.appendChild(element);
    const entity = {
      kind,
      lane: targetLane,
      element,
      age: 0,
      duration: kind === 'liquidation' ? 3.15 : 4.1,
      warned: false,
      settled: false,
    };
    entities.push(entity);
    return entity;
  }

  function renderEntity(entity) {
    const progress = Math.min(entity.age / entity.duration, 1);
    const y = 82 + progress * (arena.clientHeight - 160);
    entity.element.style.top = `${y}px`;
    if (entity.kind === 'liquidation') {
      entity.element.innerHTML = `<span>LIQUIDATION</span><small>${Math.floor(80 + Math.random() * 920)}K SIM</small><span class="bar" style="width:${Math.max(4, (1 - progress) * 100)}%"></span>`;
    } else {
      entity.element.innerHTML = '<span>WHALE OPEN</span><small>SIM SIGNAL · CATCH</small><span class="bar" style="width:100%"></span>';
    }
  }

  function spawnLiquidation() {
    // Each event is a fictional local-game hazard; it does not come from a market feed.
    const targetLane = Math.floor(Math.random() * LANES);
    const entity = addEntity('liquidation', targetLane);
    entity.duration = Math.max(2.2, 3.15 - elapsed * 0.008);
    $('market-state').textContent = 'WAVE INBOUND';
    $('market-state').style.color = 'var(--red)';
    $('ticker-text').textContent = `SIMULATED LIQUIDATION WAVE — lane ${targetLane + 1} · fictional event`;
    setNotice(`WAVE IN LANE ${targetLane + 1} — MOVE!`, 'danger');
  }

  function spawnWhale() {
    const targetLane = Math.floor(Math.random() * LANES);
    const entity = addEntity('whale', targetLane);
    entity.duration = 4.1;
    $('market-state').textContent = 'CALM WINDOW';
    $('market-state').style.color = 'var(--gold)';
    $('ticker-text').textContent = `SIMULATED WHALE OPENING — lane ${targetLane + 1} · fictional event`;
    setNotice(`CALM WINDOW — CATCH THE WHALE`, 'reward');
  }

  function settleEntity(entity) {
    if (entity.settled) return;
    entity.settled = true;
    if (entity.kind === 'liquidation') {
      if (entity.lane === lane) {
        if (shields > 0) {
          shields -= 1;
          score = Math.max(0, score - 50);
          setNotice('WAVE HIT — SHIELD LOST', 'danger');
          if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
          if (shields <= 0) endRun();
        } else {
          endRun();
        }
      } else {
        score += 25;
        setNotice('WAVE DODGED +25');
      }
      $('market-state').textContent = 'AFTERSHOCK';
      $('market-state').style.color = 'var(--muted)';
    } else if (entity.lane === lane) {
      score += 150;
      shields = Math.min(MAX_SHIELDS, shields + 1);
      setNotice('WHALE ABSORBED +150 · SHIELD UP', 'reward');
      $('ticker-text').textContent = 'WHALE SIGNAL ABSORBED — +150 points, shield restored';
      if (navigator.vibrate) navigator.vibrate(20);
    } else {
      setNotice('WHALE MISSED — NEXT CALM WINDOW');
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
    $('overlay-copy').textContent = `Score ${score} · survived ${Math.floor(elapsed)} seconds. Every event was fictional and generated in your browser.`;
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
      nextWhale = elapsed + 1.6 + Math.random() * 1.3;
    }

    const activeWave = entities.some((entity) => entity.kind === 'liquidation' && !entity.settled);
    if (!activeWave && elapsed >= nextWhale && Math.random() < 0.045) {
      spawnWhale();
      nextWhale = elapsed + 4.5;
    }

    for (const entity of entities) {
      if (entity.settled) continue;
      entity.age += delta;
      renderEntity(entity);
      if (!entity.warned && entity.kind === 'liquidation' && entity.age > entity.duration - 0.85) {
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
    animationId = requestAnimationFrame(frame);
  }

  function startRun() {
    cancelAnimationFrame(animationId);
    entities.forEach((entity) => entity.element.remove());
    entities = [];
    score = 0;
    shields = MAX_SHIELDS;
    elapsed = 0;
    lastFrame = 0;
    nextEvent = 1.8;
    nextWhale = 3.2;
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
    overlay.classList.add('hidden');
    animationId = requestAnimationFrame(frame);
  }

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

  moveTo(lane);
  updateHud();
})();
