// vault3d.js - Lightweight zero-dependency 3D Vault Core & tactile card tilt

const TAU = Math.PI * 2;

const PALETTES = {
  dark: {
    plaintext: { edge: [226, 183, 91], glow: [226, 183, 91], facetBase: [24, 29, 42], facetSpec: [76, 68, 48], ring: [168, 179, 201] },
    unlocked:  { edge: [16, 185, 129], glow: [16, 185, 129], facetBase: [18, 32, 34], facetSpec: [46, 98, 84], ring: [110, 231, 183] },
    locked:    { edge: [245, 158, 11], glow: [245, 158, 11], facetBase: [34, 26, 20], facetSpec: [104, 72, 32], ring: [251, 191, 36] }
  },
  light: {
    plaintext: { edge: [176, 122, 18], glow: [198, 142, 30], facetBase: [226, 232, 240], facetSpec: [255, 250, 235], ring: [100, 116, 139] },
    unlocked:  { edge: [5, 150, 105],  glow: [16, 185, 129], facetBase: [214, 240, 230], facetSpec: [242, 253, 248], ring: [5, 150, 105] },
    locked:    { edge: [217, 119, 6],  glow: [245, 158, 11], facetBase: [245, 232, 212], facetSpec: [255, 247, 235], ring: [180, 83, 9] }
  }
};

// Unit octahedron vertices & faces (counter-clockwise outward winding)
const OCTA_VERTS = [
  [ 0, -1.18,  0], // top
  [ 1,  0,     0], // right
  [ 0,  0,     1], // front
  [-1,  0,     0], // left
  [ 0,  0,    -1], // back
  [ 0,  1.18,  0]  // bottom
];

const OCTA_FACES = [
  [0, 2, 1],
  [0, 3, 2],
  [0, 4, 3],
  [0, 1, 4],
  [5, 1, 2],
  [5, 2, 3],
  [5, 3, 4],
  [5, 4, 1]
];

const OCTA_EDGES = [
  [0, 1], [0, 2], [0, 3], [0, 4],
  [5, 1], [5, 2], [5, 3], [5, 4],
  [1, 2], [2, 3], [3, 4], [4, 1]
];

// Inner core cube vertices (subtle suspended inner jewel)
const INNER_VERTS = [
  [-0.32, -0.32, -0.32], [ 0.32, -0.32, -0.32],
  [ 0.32,  0.32, -0.32], [-0.32,  0.32, -0.32],
  [-0.32, -0.32,  0.32], [ 0.32, -0.32,  0.32],
  [ 0.32,  0.32,  0.32], [-0.32,  0.32,  0.32]
];

const INNER_EDGES = [
  [0,1],[1,2],[2,3],[3,0],
  [4,5],[5,6],[6,7],[7,4],
  [0,4],[1,5],[2,6],[3,7]
];

function rotatePoint([x, y, z], rx, ry, rz) {
  // X rotation
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  // Y rotation
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const x2 = x * cy + z1 * sy;
  const z2 = -x * sy + z1 * cy;
  // Z rotation
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const x3 = x2 * cz - y1 * sz;
  const y3 = x2 * sz + y1 * cz;
  return [x3, y3, z2];
}

function normalize([x, y, z]) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function rgba([r, g, b], a) {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t)
  ];
}

/**
 * Initialize a real-time 3D cryptographic vault core on a <canvas>.
 * Returns a controller with setState(), pulse(), and destroy().
 */
export function initVault3DCanvas(canvas, options = {}) {
  if (!canvas || typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const mode = options.mode || 'hero';
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;

  let state = 'plaintext';
  let animId = 0;
  let isVisible = true;
  let isIntersecting = true;
  let lastTime = performance.now();

  let angleY = 0.55;
  let angleX = 0.34;
  let ringPhase = 0;
  let targetTiltX = 0;
  let targetTiltY = 0;
  let tiltX = 0;
  let tiltY = 0;
  let pulseEnergy = 0;

  let cssWidth = canvas.clientWidth || Number(canvas.getAttribute('width')) || 140;
  let cssHeight = canvas.clientHeight || Number(canvas.getAttribute('height')) || 140;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cssWidth = canvas.clientWidth || Number(canvas.getAttribute('width')) || 140;
    cssHeight = canvas.clientHeight || Number(canvas.getAttribute('height')) || 140;
    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(cssHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize();

  const lightDir = normalize([-0.55, -0.75, 0.85]);

  const project = ([x, y, z], scale, cx, cy) => {
    const camDist = 4.2;
    const factor = camDist / (camDist - z);
    return [cx + x * scale * factor, cy + y * scale * factor, z, factor];
  };

  const drawFrame = () => {
    const w = cssWidth;
    const h = cssHeight;
    const cx = w / 2;
    const cy = h / 2;
    const scale = Math.min(w, h) * (mode === 'lock' ? 0.255 : 0.275);

    ctx.clearRect(0, 0, w, h);

    const isLight = document.body.classList.contains('theme-light');
    const themePal = isLight ? PALETTES.light : PALETTES.dark;
    const pal = themePal[state] || themePal.plaintext;

    // Ambient core halo
    const haloRadius = Math.min(w, h) * (0.45 + pulseEnergy * 0.08);
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, haloRadius);
    halo.addColorStop(0, rgba(pal.glow, (isLight ? 0.16 : 0.22) + pulseEnergy * 0.14));
    halo.addColorStop(0.55, rgba(pal.glow, isLight ? 0.04 : 0.06));
    halo.addColorStop(1, rgba(pal.glow, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, haloRadius, 0, TAU);
    ctx.fill();

    const rx = angleX + tiltX;
    const ry = angleY + tiltY;
    const rz = Math.sin(angleY * 0.5) * 0.08;

    // Helper to build a 3D ring with front/back depth segmentation
    const drawGyroRing = (radius, tiltA, tiltB, phase, lineWidth, alphaFront, alphaBack, showNodes) => {
      const steps = 48;
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * TAU + phase;
        const p0 = [Math.cos(t) * radius, Math.sin(t) * radius, 0];
        const p1 = rotatePoint(p0, tiltA, tiltB, 0);
        const p2 = rotatePoint(p1, tiltX * 0.7, tiltY * 0.7, 0);
        pts.push(project(p2, scale, cx, cy));
      }

      // Draw back half first, then front half
      for (const passFront of [false, true]) {
        ctx.lineWidth = lineWidth;
        for (let i = 0; i < steps; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const isFront = (a[2] + b[2]) * 0.5 >= 0;
          if (isFront !== passFront) continue;
          ctx.strokeStyle = rgba(pal.ring, passFront ? alphaFront : alphaBack);
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        }
      }

      if (showNodes) {
        for (const idx of [0, 16, 32]) {
          const p = pts[idx];
          if (!p) continue;
          const isFront = p[2] >= 0;
          ctx.fillStyle = rgba(pal.edge, isFront ? 0.9 : 0.3);
          ctx.beginPath();
          ctx.arc(p[0], p[1], isFront ? 2.1 : 1.4, 0, TAU);
          ctx.fill();
        }
      }
    };

    // Back-to-front outer gyro ring (back arcs go behind octahedron, handled cleanly via low alpha)
    drawGyroRing(1.56, 1.12 + ringPhase * 0.15, 0.38, ringPhase * 0.5, 1, 0.36 + pulseEnergy * 0.25, 0.11, true);
    drawGyroRing(1.36, -0.78, -0.52 + ringPhase * 0.12, -ringPhase * 0.75, 0.9, 0.28 + pulseEnergy * 0.2, 0.08, false);

    // Transform & project outer octahedron
    const rotOcta = OCTA_VERTS.map(v => rotatePoint(v, rx, ry, rz));
    const projOcta = rotOcta.map(v => project(v, scale, cx, cy));

    // Inner floating cube
    const rotInner = INNER_VERTS.map(v => rotatePoint(v, -rx * 1.15, -ry * 1.4, rz));
    const projInner = rotInner.map(v => project(v, scale, cx, cy));

    // Sort octahedron faces back-to-front
    const faceList = OCTA_FACES.map(indices => {
      const a = rotOcta[indices[0]];
      const b = rotOcta[indices[1]];
      const c = rotOcta[indices[2]];
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const normal = normalize([
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0]
      ]);
      const avgZ = (a[2] + b[2] + c[2]) / 3;
      return { indices, normal, avgZ };
    }).sort((f1, f2) => f1.avgZ - f2.avgZ);

    // Render back faces subtly for glass-crystal depth
    for (const face of faceList) {
      if (face.normal[2] >= 0) continue;
      const [i0, i1, i2] = face.indices;
      const p0 = projOcta[i0], p1 = projOcta[i1], p2 = projOcta[i2];
      ctx.fillStyle = rgba(pal.facetBase, isLight ? 0.22 : 0.28);
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.closePath();
      ctx.fill();
    }

    // Inner core wireframe inside translucent shell
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(pal.edge, (isLight ? 0.42 : 0.48) + pulseEnergy * 0.28);
    for (const [i, j] of INNER_EDGES) {
      const a = projInner[i];
      const b = projInner[j];
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    // Render front faces with directional specular shading
    for (const face of faceList) {
      if (face.normal[2] < 0) continue;
      const [i0, i1, i2] = face.indices;
      const p0 = projOcta[i0], p1 = projOcta[i1], p2 = projOcta[i2];
      const diffuse = Math.max(0, face.normal[0] * lightDir[0] + face.normal[1] * lightDir[1] + face.normal[2] * lightDir[2]);
      const spec = Math.pow(diffuse, 2.2);
      const col = mixRgb(pal.facetBase, pal.facetSpec, Math.min(1, diffuse * 0.65 + spec * 0.45));

      ctx.fillStyle = rgba(col, isLight ? 0.72 : 0.78);
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp outer edges (front vs back depth weighting)
    for (const [i, j] of OCTA_EDGES) {
      const a = projOcta[i];
      const b = projOcta[j];
      const depth = (a[2] + b[2]) * 0.5;
      const front = depth > -0.15;
      ctx.lineWidth = front ? 1.35 : 0.85;
      ctx.strokeStyle = rgba(pal.edge, (front ? 0.85 : 0.24) + pulseEnergy * 0.15);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    // Specular vertex pins
    for (const p of projOcta) {
      if (p[2] < -0.2) continue;
      ctx.fillStyle = rgba(pal.edge, 0.95);
      ctx.beginPath();
      ctx.arc(p[0], p[1], p[2] > 0.35 ? 2.2 : 1.5, 0, TAU);
      ctx.fill();
    }
  };

  const tick = (now) => {
    animId = 0;
    if (reducedMotion || !isVisible || !isIntersecting) return;

    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    const baseSpeed = (mode === 'lock' ? 0.36 : 0.28) + pulseEnergy * 1.15;
    angleY = (angleY + dt * baseSpeed) % TAU;
    ringPhase = (ringPhase + dt * (0.42 + pulseEnergy * 0.9)) % TAU;
    angleX = 0.32 + Math.sin(angleY * 0.7) * 0.09;

    tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 7);
    tiltY += (targetTiltY - tiltY) * Math.min(1, dt * 7);
    pulseEnergy = Math.max(0, pulseEnergy - dt * 1.6);

    drawFrame();
    animId = requestAnimationFrame(tick);
  };

  const startLoop = () => {
    if (reducedMotion) {
      drawFrame();
      return;
    }
    if (!animId && isVisible && isIntersecting) {
      lastTime = performance.now();
      animId = requestAnimationFrame(tick);
    }
  };

  const stopLoop = () => {
    if (animId) {
      cancelAnimationFrame(animId);
      animId = 0;
    }
  };

  // Pointer parallax relative to canvas center (bounded and smooth)
  const onPointerMove = (e) => {
    if (reducedMotion) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = ((e.clientX - (rect.left + rect.width / 2)) / Math.max(window.innerWidth * 0.35, rect.width));
    const dy = ((e.clientY - (rect.top + rect.height / 2)) / Math.max(window.innerHeight * 0.35, rect.height));
    targetTiltY = Math.max(-0.45, Math.min(0.45, dx * 0.42));
    targetTiltX = Math.max(-0.35, Math.min(0.35, -dy * 0.35));
  };

  const onVisibility = () => {
    isVisible = !document.hidden;
    if (isVisible) startLoop();
    else stopLoop();
  };

  let observer = null;
  if (typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver((entries) => {
      isIntersecting = entries.some(entry => entry.isIntersecting);
      if (isIntersecting) startLoop();
      else stopLoop();
    }, { threshold: 0.05 });
    observer.observe(canvas);
  }

  const onReducedMotionChange = (e) => {
    reducedMotion = e.matches;
    if (reducedMotion) {
      stopLoop();
      drawFrame();
    } else {
      startLoop();
    }
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  reducedMotionQuery.addEventListener?.('change', onReducedMotionChange);

  // Initial paint + animation start
  drawFrame();
  startLoop();

  return {
    setState(nextState) {
      if (nextState && nextState !== state) {
        state = nextState;
        pulseEnergy = Math.min(1, pulseEnergy + 0.55);
        drawFrame();
      }
    },
    pulse(strength = 0.75) {
      pulseEnergy = Math.min(1, Math.max(pulseEnergy, strength));
      if (reducedMotion) drawFrame();
    },
    redraw() {
      resize();
      drawFrame();
    },
    destroy() {
      stopLoop();
      observer?.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotionQuery.removeEventListener?.('change', onReducedMotionChange);
    }
  };
}

/**
 * Bind smooth 3D perspective tilt + cursor specular spotlight on .provider-card items.
 */
export function bindCardTilt3D(container) {
  if (!container || typeof window === 'undefined') return () => {};
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!canHover || reducedMotion) return () => {};

  let activeCard = null;
  let rafId = 0;
  let pendingEvent = null;

  const updateCard = () => {
    rafId = 0;
    if (!pendingEvent || !activeCard) return;
    const rect = activeCard.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const px = Math.max(0, Math.min(1, (pendingEvent.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (pendingEvent.clientY - rect.top) / rect.height));
    const rx = (0.5 - py) * 5.5;
    const ry = (px - 0.5) * 6.5;

    activeCard.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
    activeCard.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
    activeCard.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
    activeCard.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
  };

  const resetCard = (card) => {
    if (!card) return;
    card.style.removeProperty('--rx');
    card.style.removeProperty('--ry');
    card.style.removeProperty('--mx');
    card.style.removeProperty('--my');
  };

  const onPointerMove = (e) => {
    const card = e.target.closest('.provider-card');
    if (!card || !container.contains(card)) {
      if (activeCard) {
        resetCard(activeCard);
        activeCard = null;
      }
      return;
    }
    if (activeCard && activeCard !== card) {
      resetCard(activeCard);
    }
    activeCard = card;
    pendingEvent = e;
    if (!rafId) {
      rafId = requestAnimationFrame(updateCard);
    }
  };

  const onPointerLeave = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    resetCard(activeCard);
    activeCard = null;
    pendingEvent = null;
  };

  container.addEventListener('pointermove', onPointerMove, { passive: true });
  container.addEventListener('pointerleave', onPointerLeave, { passive: true });

  return () => {
    onPointerLeave();
    container.removeEventListener('pointermove', onPointerMove);
    container.removeEventListener('pointerleave', onPointerLeave);
  };
}
