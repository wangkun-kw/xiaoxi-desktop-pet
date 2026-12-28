(() => {
  'use strict';

  const api = window.petApi;
  const bubble = document.getElementById('bubble');
  const bubbleText = document.getElementById('bubble-text');
  const bubbleSource = document.getElementById('bubble-source');
  const petHit = document.getElementById('pet-hit');
  const petAnim = document.getElementById('pet-anim');
  const petRig = document.getElementById('pet-rig');
  const fxLayer = document.getElementById('fx-layer');
  let visual = { petHeight: 260, soundEnabled: false, showSource: true, bubbleDurationMs: 5000 };
  let bubbleTimer = null;
  let fxTimer = null;
  let soundTimer = null;
  let audioCtx = null;
  let ignored = true;
  let drag = null;
  let currentAction = 'idle';
  let blinkActive = false;
  let eyeOverride = null;
  let blinkTimer = null;
  let eyeOverrideTimer = null;
  const EYE_BASE = { idle: 'open', drowsy: 'half', snore: 'closed', dance: 'happy', run: 'open', work: 'open', punch: 'open' };

  function setIgnored(value) {
    const next = Boolean(value);
    if (next === ignored) return;
    ignored = next;
    if (api) api.setIgnoreMouse(next);
  }

  function refreshEyes() {
    if (!petRig) return;
    petRig.dataset.eyes = blinkActive ? 'blink' : (eyeOverride || EYE_BASE[currentAction] || 'open');
  }

  function scheduleBlink() {
    clearTimeout(blinkTimer);
    blinkTimer = setTimeout(() => {
      if (!petRig) return;
      const base = EYE_BASE[currentAction] || 'open';
      if (!eyeOverride && currentAction !== 'punch' && (base === 'open' || base === 'half')) {
        blinkActive = true;
        refreshEyes();
        setTimeout(() => {
          blinkActive = false;
          refreshEyes();
        }, base === 'half' ? 170 : 125);
      }
      scheduleBlink();
    }, 2200 + Math.random() * 3800);
  }

  function applyConfig(next) {
    if (!next) return;
    visual = { ...visual, ...next };
    document.documentElement.style.setProperty('--pet-height', `${visual.petHeight}px`);
    document.documentElement.style.setProperty('--pet-width', `${Math.round(visual.petHeight * 1664 / 2464)}px`);
  }

  function showBubble(quote) {
    if (!quote || typeof quote.text !== 'string') return;
    bubbleText.textContent = quote.text;
    const showSource = Boolean(visual.showSource && quote.source);
    bubbleSource.textContent = showSource ? `— ${quote.source}` : '';
    bubbleSource.classList.toggle('has-source', showSource);
    bubble.classList.remove('is-hidden');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.add('is-hidden'), visual.bubbleDurationMs || 5000);
  }

  function spawnFx(symbol, options = {}) {
    const span = document.createElement('span');
    span.className = `fx ${options.className || ''}`.trim();
    span.textContent = symbol;
    const dx = options.dx ?? (Math.random() * 20 - 6);
    const dy = options.dy ?? -(36 + Math.random() * 22);
    const dur = options.dur ?? 1600;
    const size = options.size ?? 16;
    span.style.left = `calc(50% + ${options.x ?? 0}px)`;
    span.style.bottom = `${options.y ?? visual.petHeight + 2}px`;
    span.style.fontSize = `${size}px`;
    span.style.setProperty('--dx', `${dx}px`);
    span.style.setProperty('--dy', `${dy}px`);
    span.style.setProperty('--dur', `${dur}ms`);
    span.style.setProperty('--rot', `${options.rot ?? 10}deg`);
    fxLayer.appendChild(span);
    setTimeout(() => span.remove(), dur + 200);
  }

  function stopFx() {
    if (fxTimer) clearInterval(fxTimer);
    if (soundTimer) clearInterval(soundTimer);
    fxTimer = null;
    soundTimer = null;
    fxLayer.replaceChildren();
  }

  function ensureAudio() {
    if (!audioCtx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playSnorePuff() {
    if (!visual.soundEnabled) return;
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(92, t);
      osc.frequency.exponentialRampToValueAtTime(58, t + 0.75);
      filter.type = 'lowpass';
      filter.frequency.value = 430;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.038, t + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.88);
      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.9);
    } catch {
      // audio is optional
    }
  }

  function playAction(event) {
    if (!event || !event.action) return;
    const action = ['idle', 'drowsy', 'snore', 'dance', 'run', 'work', 'punch'].includes(event.action)
      ? event.action
      : 'idle';
    currentAction = action;
    document.body.dataset.action = action;
    refreshEyes();
    stopFx();
    if (action === 'idle') {
      fxTimer = setInterval(() => {
        spawnFx('✦', {
          className: 'fx-sparkle',
          x: 58 + Math.random() * 16,
          y: visual.petHeight - 16 + Math.random() * 36,
          dx: 4,
          dy: -24,
          dur: 1800,
          size: 11,
          rot: 25,
        });
      }, 3600);
    } else if (action === 'drowsy') {
      const zzz = () => spawnFx('z', {
        className: 'fx-z',
        x: 42 + Math.random() * 18,
        y: visual.petHeight + Math.random() * 10,
        dx: 16 + Math.random() * 12,
        dy: -38 - Math.random() * 18,
        dur: 1900,
        size: 14 + Math.random() * 7,
        rot: 12,
      });
      zzz();
      fxTimer = setInterval(zzz, 1250);
    } else if (action === 'snore') {
      const zzz = () => spawnFx(Math.random() > 0.5 ? 'Zzz' : 'zZ', {
        className: 'fx-z',
        x: 36 + Math.random() * 22,
        y: visual.petHeight + Math.random() * 8,
        dx: 18 + Math.random() * 16,
        dy: -42 - Math.random() * 22,
        dur: 2100,
        size: 15 + Math.random() * 7,
        rot: 15,
      });
      zzz();
      fxTimer = setInterval(zzz, 850);
      if (visual.soundEnabled) {
        playSnorePuff();
        soundTimer = setInterval(playSnorePuff, 1850);
      }
    } else if (action === 'dance') {
      const notes = ['♪', '♫', '✨', '★', '♪'];
      const emit = () => {
        const left = Math.random() > 0.5;
        const symbol = notes[Math.floor(Math.random() * notes.length)];
        spawnFx(symbol, {
          className: symbol === '✨' || symbol === '★' ? 'fx-star' : 'fx-note',
          x: left ? -42 - Math.random() * 18 : 40 + Math.random() * 18,
          y: visual.petHeight * (0.35 + Math.random() * 0.35),
          dx: left ? -12 - Math.random() * 12 : 12 + Math.random() * 12,
          dy: -32 - Math.random() * 20,
          dur: 1400,
          size: 15 + Math.random() * 8,
          rot: left ? -20 : 20,
        });
      };
      emit();
      fxTimer = setInterval(emit, 300);
    } else if (action === 'run') {
      const dust = () => spawnFx('•', {
        className: 'fx-dust',
        x: -30 + Math.random() * 60,
        y: 2 + Math.random() * 5,
        dx: -20 - Math.random() * 16,
        dy: -8 - Math.random() * 8,
        dur: 800,
        size: 12 + Math.random() * 4,
        rot: 0,
      });
      dust();
      fxTimer = setInterval(dust, 230);
    } else if (action === 'work') {
      const tokens = ['</>', '{}', '✦', '—', '01'];
      const emit = () => spawnFx(tokens[Math.floor(Math.random() * tokens.length)], {
        className: Math.random() > 0.5 ? 'fx-code' : 'fx-sparkle',
        x: 24 + Math.random() * 46,
        y: visual.petHeight * 0.22 + Math.random() * 20,
        dx: 8 + Math.random() * 8,
        dy: -24 - Math.random() * 16,
        dur: 1500,
        size: 12 + Math.random() * 3,
        rot: 8,
      });
      emit();
      fxTimer = setInterval(emit, 430);
    }
  }

  function react() {
    try {
      if (!petRig) return;
      petRig.getAnimations().forEach((animation) => animation.cancel());
      petRig.animate(
        [
          { transform: 'scale(1, 1)' },
          { transform: 'scale(1.045, 0.965)', offset: 0.35 },
          { transform: 'scale(0.985, 1.02)', offset: 0.7 },
          { transform: 'scale(1, 1)' },
        ],
        { duration: 340, easing: 'ease-out' },
      );
      if ((EYE_BASE[currentAction] || 'open') === 'open') {
        eyeOverride = 'happy';
        refreshEyes();
        clearTimeout(eyeOverrideTimer);
        eyeOverrideTimer = setTimeout(() => {
          eyeOverride = null;
          refreshEyes();
        }, 320);
      }
    } catch {
      // optional click feedback
    }
  }

  function requestQuote() {
    if (!api) return;
    react();
    api.clicked().then((quote) => {
      if (quote) showBubble(quote);
    }).catch(() => {});
  }

  petHit.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag = {
      pointerId: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      moved: false,
    };
    try {
      petHit.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is best effort
    }
    setIgnored(false);
    if (api) api.dragBegin({ offsetX: event.clientX, offsetY: event.clientY });
  });

  petHit.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.hypot(event.screenX - drag.startX, event.screenY - drag.startY) >= 4) {
      drag.moved = true;
    }
  });

  function endPointer(event, cancelled) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = drag;
    drag = null;
    try {
      petHit.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (api) api.dragEnd();
    if (!cancelled && !current.moved) requestQuote();
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest('#pet-hit');
    if (!hit) setIgnored(true);
  }

  petHit.addEventListener('pointerup', (event) => endPointer(event, false));
  petHit.addEventListener('pointercancel', (event) => endPointer(event, true));
  petHit.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (api) api.contextMenu();
  });

  document.addEventListener('mousemove', (event) => {
    if (drag) return;
    const hit = Boolean(document.elementFromPoint(event.clientX, event.clientY)?.closest('#pet-hit'));
    setIgnored(!hit);
  });
  document.addEventListener('mouseleave', () => {
    if (!drag) setIgnored(true);
  });

  refreshEyes();
  scheduleBlink();

  if (api) {
    api.onInit((payload) => {
      if (!payload) return;
      applyConfig(payload.config);
      if (payload.action) playAction(payload.action);
    });
    api.onAction(playAction);
    api.onConfig(applyConfig);
    api.onQuote(showBubble);
    api.onDragState((dragging) => {
      document.body.classList.toggle('dragging', Boolean(dragging));
    });
    api.ready();
  }
})();
