// Sky Hopper — a tiny platformer used to show playonce.
// It has a bug on purpose: jump on the spring in level 2 and you fall straight through the floor.
(() => {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = 1280;
  const H = 720;

  const keys = new Set();
  addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (['Space', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));

  const level1 = {
    name: 'Level 1',
    platforms: [
      [0, 560, 1280, 14],
      [240, 450, 180, 14],
      [520, 380, 180, 14],
      [820, 450, 180, 14],
    ],
    springs: [],
    coins: 6,
  };

  let level = null;
  let levelNumber = 1;
  let coins = [];
  let collected = 0;
  let birds = [];
  let started = false;
  let startTime = 0;
  const player = { x: 60, y: 500, vx: 0, vy: 0, w: 34, h: 40, onGround: false };

  const sprite = new Image();
  sprite.src = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="40"><rect rx="9" width="34" height="40" fill="#ff6b6b"/><circle cx="11" cy="15" r="5" fill="#fff"/><circle cx="23" cy="15" r="5" fill="#fff"/><circle cx="12" cy="16" r="2.4" fill="#222"/><circle cx="24" cy="16" r="2.4" fill="#222"/><rect x="10" y="27" width="14" height="4" rx="2" fill="#7a1f1f"/></svg>',
  );

  function useLevel(data, number) {
    level = data;
    levelNumber = number;
    coins = [];
    for (let i = 0; i < data.coins; i++) {
      const p = data.platforms[1 + Math.floor(Math.random() * (data.platforms.length - 1))];
      coins.push({ x: p[0] + 20 + Math.random() * (p[2] - 40), y: p[1] - 30 - Math.random() * 40, taken: false });
    }
    player.x = 60;
    player.y = 500;
    player.vx = player.vy = 0;
    document.getElementById('level').textContent = data.name;
  }

  function spawnBird() {
    if (!started) return;
    birds.push({ x: W + 20, y: 60 + Math.random() * 160, speed: 1 + Math.random() * 2 });
  }

  function hits(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function update(dt) {
    const speed = 300;
    player.vx = (keys.has('ArrowRight') || keys.has('KeyD') ? speed : 0) - (keys.has('ArrowLeft') || keys.has('KeyA') ? speed : 0);
    if ((keys.has('Space') || keys.has('ArrowUp') || keys.has('KeyW')) && player.onGround) {
      player.vy = -620;
      player.onGround = false;
    }
    player.vy = Math.min(player.vy + 1500 * dt, 2400);
    player.x = Math.max(0, Math.min(W - player.w, player.x + player.vx * dt));
    player.y += player.vy * dt;

    // springs throw the player high up
    for (const [sx, sy] of level.springs) {
      if (player.vy > 0 && hits(player, { x: sx, y: sy, w: 40, h: 14 })) {
        player.y -= 12; // pop up off the spring
        player.vy = -1900;
      }
    }

    // BUG: only checks where the feet are now, not where they passed through this frame.
    // When the player falls faster than a platform is thick, they go straight through it.
    player.onGround = false;
    for (const [px, py, pw, ph] of level.platforms) {
      const feet = player.y + player.h;
      if (player.vy >= 0 && player.x + player.w > px && player.x < px + pw && feet >= py && feet <= py + ph) {
        player.y = py - player.h;
        player.vy = 0;
        player.onGround = true;
      }
    }

    for (const c of coins) {
      if (!c.taken && hits(player, { x: c.x - 9, y: c.y - 9, w: 18, h: 18 })) {
        c.taken = true;
        collected++;
        document.getElementById('coins').textContent = `Coins ${collected}`;
      }
    }
    for (const b of birds) b.x -= b.speed;
    birds = birds.filter((b) => b.x > -40);

    if (levelNumber === 1 && player.x >= W - player.w - 2) {
      fetch('level2.json')
        .then((r) => r.json())
        .then((data) => useLevel(data, 2));
      levelNumber = 1.5; // loading
    }
  }

  function draw(t) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#5ec8ff');
    g.addColorStop(1, '#c9f0ff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    for (let i = 0; i < 5; i++) {
      const x = ((i * 300 - t * 0.02) % (W + 200)) + 100;
      ctx.beginPath();
      ctx.ellipse(x, 90 + i * 30, 70, 22, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const [px, py, pw, ph] of level.platforms) {
      ctx.fillStyle = '#3a7d44';
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#7bd389';
      ctx.fillRect(px, py, pw, 4);
    }
    for (const [sx, sy] of level.springs) {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(sx, sy, 40, 14);
    }
    for (const c of coins) {
      if (c.taken) continue;
      ctx.fillStyle = '#ffcd3c';
      ctx.beginPath();
      ctx.arc(c.x, c.y, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#33415c';
    ctx.lineWidth = 3;
    for (const b of birds) {
      ctx.beginPath();
      ctx.moveTo(b.x - 12, b.y);
      ctx.quadraticCurveTo(b.x - 6, b.y - 8, b.x, b.y);
      ctx.quadraticCurveTo(b.x + 6, b.y - 8, b.x + 12, b.y);
      ctx.stroke();
    }
    if (sprite.complete) ctx.drawImage(sprite, player.x, player.y);
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    if (started) update(dt);
    draw(now);
    document.getElementById('clock').textContent = started ? `${((Date.now() - startTime) / 1000).toFixed(1)}s` : '0.0s';
    requestAnimationFrame(frame);
  }

  function resize() {
    canvas.width = W;
    canvas.height = H;
  }
  resize();
  useLevel(level1, 1);
  setInterval(spawnBird, 1500);
  document.getElementById('start').addEventListener('click', (e) => {
    e.currentTarget.remove();
    started = true;
    startTime = Date.now();
  });
  requestAnimationFrame(frame);

  // Optional: let playonce read the game's numbers (does nothing outside playonce).
  window.playonce?.watch(() => ({
    level: levelNumber,
    x: Math.round(player.x),
    y: Math.round(player.y),
    vy: Math.round(player.vy),
    onGround: player.onGround,
    coins: collected,
  }));
})();
