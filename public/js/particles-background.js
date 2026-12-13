/** Draws the mbio-core particle network behind the Juno desktop and account forms. */
(() => {
  "use strict";

  const count = 80;
  const connectDistance = 140;
  const speed = 0.4;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  canvas.className = "particles-background";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let particles = [];
  let width;
  let height;
  let animationId;
  let previousTime;

  /** Chooses the initial position and velocity of one particle. */
  function createParticle() {
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * speed,
      vy: (Math.random() - 0.5) * speed,
    };
  }

  /** Redraws the network at the current viewport size and display density. */
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    particles = Array.from({ length: count }, createParticle);
    draw();
  }

  /** Advances particle positions and reflects them at the viewport edges. */
  function moveParticles(elapsed) {
    for (const particle of particles) {
      particle.x += particle.vx * elapsed;
      particle.y += particle.vy * elapsed;
      if (particle.x < 0 || particle.x > width) {
        particle.vx *= -1;
      }
      if (particle.y < 0 || particle.y > height) {
        particle.vy *= -1;
      }
      particle.x = Math.max(0, Math.min(width, particle.x));
      particle.y = Math.max(0, Math.min(height, particle.y));
    }
  }

  /** Draws links between nearby particles with distance-based opacity. */
  function drawConnections() {
    context.strokeStyle = "#656565";
    context.lineWidth = 0.8;
    for (let left = 0; left < particles.length; left++) {
      for (let right = left + 1; right < particles.length; right++) {
        const from = particles[left];
        const to = particles[right];
        const distance = Math.hypot(to.x - from.x, to.y - from.y);
        if (distance >= connectDistance) {
          continue;
        }
        const proximity = 1 - distance / connectDistance;
        context.globalAlpha = 0.65 * proximity * proximity;
        context.beginPath();
        context.moveTo(from.x, from.y);
        context.lineTo(to.x, to.y);
        context.stroke();
      }
    }
  }

  /** Repaints the network and the dots above its connecting lines. */
  function draw() {
    context.clearRect(0, 0, width, height);
    drawConnections();
    context.globalAlpha = 1;
    context.fillStyle = "rgba(101, 101, 101, 0.6)";
    for (const { x, y } of particles) {
      context.beginPath();
      context.arc(x, y, 1.7, 0, Math.PI * 2);
      context.fill();
    }
  }

  /** Moves the particles at a consistent speed across display refresh rates. */
  function animate(time) {
    const elapsed = Math.min(time - (previousTime ?? time), 32);
    previousTime = time;
    moveParticles(elapsed / (1000 / 60));
    draw();
    animationId = requestAnimationFrame(animate);
  }

  /** Stops the loop and clears the timestamp before a future resume. */
  function stopAnimation() {
    if (animationId !== undefined) {
      cancelAnimationFrame(animationId);
      animationId = undefined;
    }
    previousTime = undefined;
  }

  /** Keeps one running loop only while motion is allowed and the page is visible. */
  function syncMotion() {
    stopAnimation();
    if (!reducedMotion.matches && !document.hidden) {
      animationId = requestAnimationFrame(animate);
    }
  }

  resize();
  syncMotion();
  window.addEventListener("resize", resize);
  window.addEventListener("pagehide", stopAnimation);
  window.addEventListener("pageshow", syncMotion);
  document.addEventListener("visibilitychange", syncMotion);
  reducedMotion.addEventListener("change", syncMotion);
})();
