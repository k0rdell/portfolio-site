/* CrowdBoost hero "conversation network" background.
   Draws into every <canvas data-network>, sized to its parent. No dependencies.
   Runs on load; window.initHeroNetwork(root?) re-scans and returns the instances. */
(function () {
  'use strict';

  var CORAL = '224,111,71';
  var LABELS = [
    'New mention', '+24 comments', 'Question in thread', 'Reply approved',
    'Ranking up', 'Founder AMA', 'Thread trending', 'Answer pinned',
    'Positive sentiment', 'New follower'
  ];
  var MAX_CHIPS = 2;
  var CHIP_MIN_WIDTH = 720;   // no chips below this canvas width
  var CHIP_ZONE = 0.45;       // chips stay right of this fraction of the width
  var CHIP_HOLD = 2.5;        // seconds fully visible
  var CHIP_FADE_IN = 0.45;
  var CHIP_FADE_OUT = 0.6;
  var CURSOR_RADIUS = 160;
  var RING_DURATION = 2.4;
  var FONT = '500 12px "General Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
  var LINE_BUCKETS = 4;

  var reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var instances = [];

  function rand(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function approach(dt, rate) { return 1 - Math.exp(-dt * rate); }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function Network(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.parent = canvas.parentElement;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.linkDist = 150;
    this.nodes = [];
    this.rings = [];
    this.chips = [];
    this.labelQueue = [];
    this.lastLabel = '';
    this.textWidths = {};
    this.buckets = [];
    for (var b = 0; b < LINE_BUCKETS; b++) this.buckets.push([]);
    this.pointer = { x: 0, y: 0, sx: 0, sy: 0, presence: 0, target: 0, releaseAt: 0, fresh: true };
    this.touch = null;
    this.time = 0;
    this.last = 0;
    this.nextPing = 1.2;
    this.raf = 0;
    this.visible = true;
    this.reduced = !!(reduceQuery && reduceQuery.matches);
    this.frame = this.frame.bind(this);
    this.setup();
  }

  Network.prototype.setup = function () {
    var self = this, canvas = this.canvas, parent = this.parent;

    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    if (getComputedStyle(canvas).position === 'static') {
      canvas.style.position = 'absolute';
      canvas.style.left = '0';
      canvas.style.top = '0';
    }
    canvas.style.display = 'block';
    canvas.style.pointerEvents = 'none';

    this.onResize = function () { self.resize(); };
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(this.onResize);
      this.ro.observe(parent);
    } else {
      window.addEventListener('resize', this.onResize);
    }

    if (window.IntersectionObserver) {
      this.io = new IntersectionObserver(function (entries) {
        self.visible = entries[entries.length - 1].isIntersecting;
        self.updateLoop();
      });
      this.io.observe(canvas);
    }

    this.onVisibility = function () { self.updateLoop(); };
    document.addEventListener('visibilitychange', this.onVisibility);

    this.onMotionChange = function () {
      self.reduced = !!reduceQuery.matches;
      self.pointer.presence = self.pointer.target = 0;
      self.updateLoop();
      if (self.reduced) self.drawStatic();
    };
    if (reduceQuery) {
      if (reduceQuery.addEventListener) reduceQuery.addEventListener('change', this.onMotionChange);
      else if (reduceQuery.addListener) reduceQuery.addListener(this.onMotionChange);
    }

    this.onPointerMove = function (e) { self.pointerMove(e); };
    this.onPointerDown = function (e) { self.pointerDown(e); };
    this.onPointerUp = function (e) { self.pointerUp(e); };
    this.onPointerOut = function (e) { if (!e.relatedTarget) self.pointer.target = 0; };
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    window.addEventListener('pointerup', this.onPointerUp, { passive: true });
    document.addEventListener('pointerout', this.onPointerOut, { passive: true });

    // Canvas text only uses General Sans once the face has loaded; remeasure then.
    if (document.fonts && document.fonts.load) {
      document.fonts.load(FONT).then(function () {
        self.textWidths = {};
        if (self.reduced) self.drawStatic();
      }, function () {});
    }

    this.resize();
    this.updateLoop();
  };

  Network.prototype.destroy = function () {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.ro) this.ro.disconnect(); else window.removeEventListener('resize', this.onResize);
    if (this.io) this.io.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (reduceQuery) {
      if (reduceQuery.removeEventListener) reduceQuery.removeEventListener('change', this.onMotionChange);
      else if (reduceQuery.removeListener) reduceQuery.removeListener(this.onMotionChange);
    }
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    document.removeEventListener('pointerout', this.onPointerOut);
    var i = instances.indexOf(this);
    if (i > -1) instances.splice(i, 1);
  };

  /* ---------- sizing ---------- */

  Network.prototype.resize = function () {
    var w = this.parent.clientWidth, h = this.parent.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var oldW = this.w, oldH = this.h;
    if (w === oldW && h === oldH && dpr === this.dpr) return;

    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.wide = w >= CHIP_MIN_WIDTH;
    this.linkDist = this.wide ? 150 : 118;

    // Keep existing nodes where they were (scaled), then add or drop to match density.
    if (oldW && oldH) {
      var sx = w / oldW, sy = h / oldH;
      for (var i = 0; i < this.nodes.length; i++) {
        this.nodes[i].x *= sx;
        this.nodes[i].y *= sy;
      }
    }
    var target = Math.round(clamp((w * h) / 14500, 24, 96));
    while (this.nodes.length < target) this.nodes.push(this.makeNode(oldW ? 0 : 1));
    if (this.nodes.length > target) this.nodes.length = target;
    this.chips = this.chips.filter(function (c) { return this.nodes.indexOf(c.node) > -1; }, this);

    this.applyShading();
    if (this.reduced) this.drawStatic();
  };

  Network.prototype.makeNode = function (fadeIn) {
    var depth = rand(0.45, 1);
    return {
      x: rand(0, this.w),
      y: rand(0, this.h),
      ox: 0, oy: 0,           // eased offset from the cursor pull
      px: 0, py: 0,           // drawn position
      depth: depth,
      r: 0.9 + depth * 1.3,
      angle: rand(0, Math.PI * 2),
      speed: rand(4, 11) * depth,
      phase: rand(0, 100),
      alpha: fadeIn,          // fades in after spawning or wrapping
      glow: 0,
      glowAt: -1,             // delayed glow from a neighbour's ping
      glowTo: 0
    };
  };

  // Left vignette under the headline, a soft top edge, a fade into the page below,
  // and a faint coral warmth on the right. These are a CSS mask and background on the
  // canvas element rather than canvas fills: blending full-size layers every frame is
  // the most expensive thing the canvas could do. Fading the canvas out over the page
  // background reads the same as darkening it, whatever that background is.
  Network.prototype.applyShading = function () {
    var s = this.canvas.style, mask;
    if (this.wide) {
      mask = 'linear-gradient(90deg, rgba(0,0,0,.08) 0%, rgba(0,0,0,.38) 28%, #000 62%), ' +
        'linear-gradient(180deg, rgba(0,0,0,.45) 0%, #000 14%, #000 80%, rgba(0,0,0,.05) 100%)';
    } else {
      mask = 'linear-gradient(180deg, rgba(0,0,0,.3) 0%, rgba(0,0,0,.58) 14%, rgba(0,0,0,.4) 50%, ' +
        'rgba(0,0,0,.53) 80%, rgba(0,0,0,.04) 100%)';
    }
    s.webkitMaskImage = s.maskImage = mask;
    s.webkitMaskComposite = 'source-in';
    s.maskComposite = 'intersect';
    s.backgroundImage = 'radial-gradient(ellipse 50% 60% at ' + (this.wide ? '78%' : '60%') +
      ' 45%, rgba(' + CORAL + ',.07), rgba(' + CORAL + ',0) 70%)';
  };

  /* ---------- loop control ---------- */

  Network.prototype.updateLoop = function () {
    var run = !this.reduced && this.visible && !document.hidden && this.w > 0;
    if (run && !this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  };

  Network.prototype.frame = function (now) {
    this.raf = requestAnimationFrame(this.frame);
    var dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 1 / 60;
    this.last = now;
    this.step(dt);
    this.draw();
  };

  /* ---------- input ---------- */

  Network.prototype.local = function (e) {
    var r = this.canvas.getBoundingClientRect();
    var x = e.clientX - r.left, y = e.clientY - r.top;
    return { x: x, y: y, inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height };
  };

  Network.prototype.pointerMove = function (e) {
    if (e.pointerType === 'touch' || this.reduced) return;
    var p = this.local(e), ptr = this.pointer;
    ptr.x = p.x;
    ptr.y = p.y;
    ptr.target = p.inside ? 1 : 0;
    ptr.releaseAt = 0;
    if (ptr.fresh || ptr.presence < 0.02) {
      ptr.sx = p.x;
      ptr.sy = p.y;
      ptr.fresh = false;
    }
  };

  Network.prototype.pointerDown = function (e) {
    if (e.pointerType !== 'touch' || this.reduced) return;
    var p = this.local(e);
    this.touch = p.inside ? { x: p.x, y: p.y, at: performance.now() } : null;
  };

  // A short, still touch counts as a tap: ping there and briefly pull nearby nodes in.
  Network.prototype.pointerUp = function (e) {
    var t = this.touch;
    this.touch = null;
    if (!t || e.pointerType !== 'touch' || this.reduced) return;
    var p = this.local(e);
    if (Math.abs(p.x - t.x) > 12 || Math.abs(p.y - t.y) > 12 || performance.now() - t.at > 600) return;
    var ptr = this.pointer;
    ptr.x = ptr.sx = t.x;
    ptr.y = ptr.sy = t.y;
    ptr.target = 1;
    ptr.releaseAt = this.time + 0.9;
    this.rings.push({ x: t.x, y: t.y, node: null, born: this.time });
    var near = this.nearestNode(t.x, t.y, 90);
    if (near) this.ping(near, this.canHostChip(near));
  };

  /* ---------- simulation ---------- */

  Network.prototype.step = function (dt) {
    var w = this.w, h = this.h, nodes = this.nodes, ptr = this.pointer;
    var margin = 40, i, n;
    this.time += dt;

    if (ptr.releaseAt && this.time > ptr.releaseAt) {
      ptr.target = 0;
      ptr.releaseAt = 0;
    }
    ptr.presence += (ptr.target - ptr.presence) * approach(dt, ptr.target ? 5 : 2.5);
    var k = approach(dt, 9);
    ptr.sx += (ptr.x - ptr.sx) * k;
    ptr.sy += (ptr.y - ptr.sy) * k;

    var pull = approach(dt, 3), glowFade = approach(dt, 0.9), fadeIn = dt / 1.6;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      n.angle += Math.sin(this.time * 0.23 + n.phase) * 0.35 * dt;
      n.x += Math.cos(n.angle) * n.speed * dt;
      n.y += Math.sin(n.angle) * n.speed * dt;
      if (n.x < -margin || n.x > w + margin || n.y < -margin || n.y > h + margin) {
        n.x = n.x < -margin ? w + margin : n.x > w + margin ? -margin : n.x;
        n.y = n.y < -margin ? h + margin : n.y > h + margin ? -margin : n.y;
        n.alpha = 0;
      }
      if (n.alpha < 1) n.alpha = Math.min(1, n.alpha + fadeIn);

      var tx = 0, ty = 0;
      if (ptr.presence > 0.01) {
        var dx = ptr.sx - n.x, dy = ptr.sy - n.y, d2 = dx * dx + dy * dy;
        if (d2 < CURSOR_RADIUS * CURSOR_RADIUS) {
          var f = (1 - Math.sqrt(d2) / CURSOR_RADIUS) * 0.3 * ptr.presence;
          tx = dx * f;
          ty = dy * f;
        }
      }
      n.ox += (tx - n.ox) * pull;
      n.oy += (ty - n.oy) * pull;
      n.px = n.x + n.ox;
      n.py = n.y + n.oy;

      if (n.glowAt >= 0 && this.time >= n.glowAt) {
        n.glow = Math.max(n.glow, n.glowTo);
        n.glowAt = -1;
      }
      n.glow -= n.glow * glowFade;
    }

    if (this.time >= this.nextPing) {
      this.nextPing = this.time + rand(2.1, 3.1);
      this.autoPing();
    }

    var t = this.time;
    this.rings = this.rings.filter(function (r) { return t - r.born < RING_DURATION + 0.4; });
    this.chips = this.chips.filter(function (c) { return t - c.born < CHIP_FADE_IN + CHIP_HOLD + CHIP_FADE_OUT; });
  };

  Network.prototype.nearestNode = function (x, y, max) {
    var best = null, bestD = max * max;
    for (var i = 0; i < this.nodes.length; i++) {
      var n = this.nodes[i], dx = n.px - x, dy = n.py - y, d = dx * dx + dy * dy;
      if (d < bestD && n.alpha > 0.5) { best = n; bestD = d; }
    }
    return best;
  };

  Network.prototype.canHostChip = function (n) {
    if (!this.wide || this.chips.length >= MAX_CHIPS) return false;
    var w = this.w, h = this.h;
    if (n.alpha < 1 || n.x < w * 0.5 || n.x > w - 60 || n.y < h * 0.2 || n.y > h * 0.78) return false;
    for (var i = 0; i < this.chips.length; i++) {
      var o = this.chips[i].node;
      if (o === n || (Math.abs(o.px - n.px) < 220 && Math.abs(o.py - n.py) < 70)) return false;
    }
    // Keep chips clear of the hero text: the chip can sit either side of the
    // node, so test a box covering both, padded for the node's drift.
    var boxes = this.textBoxes(), pad = 24;
    var l = n.px - 14 - 180, r = n.px + 14 + 180, t = n.py - 48, b = n.py + 8;
    for (var k = 0; k < boxes.length; k++) {
      var bx = boxes[k];
      if (l < bx.r + pad && r > bx.l - pad && t < bx.b + pad && b > bx.t - pad) return false;
    }
    return true;
  };

  // Headline, sub line and buttons in canvas coordinates, refreshed at most twice a second.
  Network.prototype.textBoxes = function () {
    var now = performance.now();
    if (this._boxes && now - this._boxesAt < 500) return this._boxes;
    var cr = this.canvas.getBoundingClientRect(), els = this.parent.querySelectorAll('h1, .sub, .ctas > *'), out = [];
    for (var i = 0; i < els.length; i++) {
      var e = els[i].getBoundingClientRect();
      out.push({ l: e.left - cr.left, r: e.right - cr.left, t: e.top - cr.top, b: e.bottom - cr.top });
    }
    this._boxes = out; this._boxesAt = now;
    return out;
  };

  Network.prototype.autoPing = function () {
    var w = this.w, h = this.h, chipOk = [], any = [];
    for (var i = 0; i < this.nodes.length; i++) {
      var n = this.nodes[i];
      if (n.alpha < 1 || n.y < h * 0.12 || n.y > h * 0.85) continue;
      if (this.wide && n.x < w * 0.5) continue; // keep activity away from the headline
      any.push(n);
      if (this.canHostChip(n)) chipOk.push(n);
    }
    if (chipOk.length) this.ping(chipOk[(Math.random() * chipOk.length) | 0], true);
    else if (any.length) this.ping(any[(Math.random() * any.length) | 0], false);
  };

  Network.prototype.ping = function (node, withChip) {
    node.glow = 1;
    var L2 = this.linkDist * this.linkDist;
    for (var i = 0; i < this.nodes.length; i++) {
      var m = this.nodes[i];
      if (m === node) continue;
      var dx = m.x - node.x, dy = m.y - node.y;
      if (dx * dx + dy * dy < L2) {
        m.glowTo = 0.45;
        m.glowAt = this.time + 0.25 + Math.random() * 0.2;
      }
    }
    this.rings.push({ x: 0, y: 0, node: node, born: this.time });
    if (withChip) this.chips.push({ node: node, label: this.nextLabel(), born: this.time });
  };

  Network.prototype.nextLabel = function () {
    if (!this.labelQueue.length) {
      this.labelQueue = LABELS.slice();
      for (var i = this.labelQueue.length - 1; i > 0; i--) {
        var j = (Math.random() * (i + 1)) | 0, t = this.labelQueue[i];
        this.labelQueue[i] = this.labelQueue[j];
        this.labelQueue[j] = t;
      }
      if (this.labelQueue[this.labelQueue.length - 1] === this.lastLabel) this.labelQueue.unshift(this.labelQueue.pop());
    }
    this.lastLabel = this.labelQueue.pop();
    return this.lastLabel;
  };

  /* ---------- drawing ---------- */

  Network.prototype.draw = function () {
    var ctx = this.ctx, w = this.w, h = this.h, nodes = this.nodes, ptr = this.pointer;
    var L = this.linkDist, L2 = L * L, buckets = this.buckets, i, j, b, a, n, m, arr;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Gray links, batched into a few alpha buckets; coral links for pinging nodes.
    for (b = 0; b < LINE_BUCKETS; b++) buckets[b].length = 0;
    var coral = [];
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      for (j = i + 1; j < nodes.length; j++) {
        m = nodes[j];
        var dx = n.px - m.px, dy = n.py - m.py, d2 = dx * dx + dy * dy;
        if (d2 > L2) continue;
        a = (1 - Math.sqrt(d2) / L) * Math.min(n.alpha, m.alpha);
        if (a <= 0.02) continue;
        arr = buckets[Math.min(LINE_BUCKETS - 1, (a * LINE_BUCKETS) | 0)];
        arr.push(n.px, n.py, m.px, m.py);
        var g = Math.max(n.glow, m.glow);
        if (g > 0.03) coral.push(n.px, n.py, m.px, m.py, a * g);
      }
    }
    ctx.lineWidth = 1;
    for (b = 0; b < LINE_BUCKETS; b++) {
      arr = buckets[b];
      if (!arr.length) continue;
      ctx.strokeStyle = 'rgba(120,120,132,' + (((b + 0.6) / LINE_BUCKETS) * 0.3).toFixed(3) + ')';
      ctx.beginPath();
      for (i = 0; i < arr.length; i += 4) {
        ctx.moveTo(arr[i], arr[i + 1]);
        ctx.lineTo(arr[i + 2], arr[i + 3]);
      }
      ctx.stroke();
    }
    for (i = 0; i < coral.length; i += 5) {
      ctx.strokeStyle = 'rgba(' + CORAL + ',' + (coral[i + 4] * 0.6).toFixed(3) + ')';
      ctx.beginPath();
      ctx.moveTo(coral[i], coral[i + 1]);
      ctx.lineTo(coral[i + 2], coral[i + 3]);
      ctx.stroke();
    }

    // The visitor joins the conversation: coral threads from the cursor to nearby nodes.
    if (ptr.presence > 0.01) {
      ctx.lineWidth = 1;
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        var cx = n.px - ptr.sx, cy = n.py - ptr.sy, cd2 = cx * cx + cy * cy;
        if (cd2 > CURSOR_RADIUS * CURSOR_RADIUS) continue;
        a = Math.pow(1 - Math.sqrt(cd2) / CURSOR_RADIUS, 1.3) * 0.55 * ptr.presence * n.alpha;
        if (a < 0.01) continue;
        ctx.strokeStyle = 'rgba(' + CORAL + ',' + a.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(ptr.sx, ptr.sy);
        ctx.lineTo(n.px, n.py);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(' + CORAL + ',' + (0.14 * ptr.presence).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(ptr.sx, ptr.sy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(' + CORAL + ',' + (0.9 * ptr.presence).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(ptr.sx, ptr.sy, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    this.drawNodes();
    this.drawRings();

    this.drawChips();
  };

  Network.prototype.drawNodes = function () {
    var ctx = this.ctx, nodes = this.nodes, i, n, tier;
    // Two gray tiers by depth (near nodes slightly brighter), each in one path.
    var tiers = [[0.45, 0.72, 'rgba(113,113,122,'], [0.72, 1.01, 'rgba(161,161,170,']];
    for (tier = 0; tier < 2; tier++) {
      var t = tiers[tier];
      for (var pass = 0; pass < 2; pass++) {
        // pass 0: fully faded-in nodes in one path; pass 1: fading nodes individually
        if (pass === 0) {
          ctx.fillStyle = t[2] + (tier ? 0.75 : 0.6) + ')';
          ctx.beginPath();
        }
        for (i = 0; i < nodes.length; i++) {
          n = nodes[i];
          if (n.depth < t[0] || n.depth >= t[1] || n.glow > 0.2) continue;
          if ((pass === 0) !== (n.alpha >= 1)) continue;
          if (pass === 1) {
            ctx.fillStyle = t[2] + ((tier ? 0.75 : 0.6) * n.alpha).toFixed(3) + ')';
            ctx.beginPath();
          }
          ctx.moveTo(n.px + n.r, n.py);
          ctx.arc(n.px, n.py, n.r, 0, Math.PI * 2);
          if (pass === 1) ctx.fill();
        }
        if (pass === 0) ctx.fill();
      }
    }
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      if (n.glow <= 0.2) continue;
      ctx.fillStyle = 'rgba(' + CORAL + ',' + (0.35 + n.glow * 0.65).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(n.px, n.py, n.r + n.glow * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  Network.prototype.drawRings = function () {
    var ctx = this.ctx;
    ctx.lineWidth = 1.25;
    for (var i = 0; i < this.rings.length; i++) {
      var r = this.rings[i];
      var x = r.node ? r.node.px : r.x, y = r.node ? r.node.py : r.y;
      for (var k = 0; k < 2; k++) {
        var p = (this.time - r.born - k * 0.4) / RING_DURATION;
        if (p <= 0 || p >= 1) continue;
        var e = 1 - Math.pow(1 - p, 3);
        var a = Math.pow(1 - p, 1.6) * (k ? 0.35 : 0.65) * Math.min(1, p * 8);
        ctx.strokeStyle = 'rgba(' + CORAL + ',' + a.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(x, y, 3 + e * (k ? 46 : 34), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  };

  Network.prototype.chipAlpha = function (c) {
    var age = this.time - c.born;
    if (age < CHIP_FADE_IN) return smooth(age / CHIP_FADE_IN);
    if (age < CHIP_FADE_IN + CHIP_HOLD) return 1;
    return 1 - smooth((age - CHIP_FADE_IN - CHIP_HOLD) / CHIP_FADE_OUT);
  };

  Network.prototype.drawChips = function () {
    if (!this.wide || !this.chips.length) return;
    var ctx = this.ctx, w = this.w;
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    for (var i = 0; i < this.chips.length; i++) {
      var c = this.chips[i], a = this.chipAlpha(c);
      if (a <= 0.01) continue;
      var tw = this.textWidths[c.label];
      if (tw === undefined) tw = this.textWidths[c.label] = ctx.measureText(c.label).width;
      var cw = Math.ceil(tw) + 38, ch = 28;
      var nx = c.node.px, ny = c.node.py;
      var x = nx + 14, y = ny - ch - 10 + (1 - a) * 5;
      if (x + cw > w - 16) x = nx - 14 - cw;
      x = Math.max(x, w * CHIP_ZONE);

      ctx.save();
      ctx.globalAlpha = a;

      // hairline from the node to the chip's nearest corner
      var ax = x > nx ? x + 12 : x + cw - 12, ay = y + ch;
      ctx.strokeStyle = 'rgba(' + CORAL + ',0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(nx, ny);
      ctx.lineTo(ax, ay);
      ctx.stroke();

      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = 'rgba(23,23,26,0.94)';
      ctx.beginPath();
      roundRect(ctx, x, y, cw, ch, ch / 2);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.stroke();

      ctx.fillStyle = 'rgb(' + CORAL + ')';
      ctx.beginPath();
      ctx.arc(x + 15, y + ch / 2, 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f4f4f5';
      ctx.fillText(c.label, x + 26, y + ch / 2 + 0.5);
      ctx.restore();
    }
  };

  // Reduced motion: one settled frame with a single ping and chip, no loop.
  Network.prototype.drawStatic = function () {
    if (!this.w) return;
    var nodes = this.nodes, i, n, best = null, bestScore = -1;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      n.alpha = 1;
      n.ox = n.oy = 0;
      n.px = n.x;
      n.py = n.y;
      n.glow = 0;
    }
    this.rings = [];
    this.chips = [];
    this.time = 10;
    var cx = this.w * 0.74, cy = this.h * 0.42;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      if (n.x < 40 || n.x > this.w - 40 || n.y < this.h * 0.2 || n.y > this.h * 0.78) continue;
      var score = 1 / (1 + Math.hypot(n.x - cx, n.y - cy));
      if (score > bestScore) { bestScore = score; best = n; }
    }
    if (best) {
      best.glow = 1;
      var L2 = this.linkDist * this.linkDist;
      for (i = 0; i < nodes.length; i++) {
        n = nodes[i];
        if (n !== best && (n.x - best.x) * (n.x - best.x) + (n.y - best.y) * (n.y - best.y) < L2) n.glow = 0.4;
      }
      this.rings.push({ x: 0, y: 0, node: best, born: this.time - RING_DURATION * 0.3 });
      if (this.wide && best.x >= this.w * 0.5) {
        this.chips.push({ node: best, label: LABELS[0], born: this.time - CHIP_FADE_IN - 1 });
      }
    }
    this.draw();
  };

  /* ---------- bootstrap ---------- */

  function init(root) {
    var list = (root || document).querySelectorAll('canvas[data-network]');
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (!c.getContext || !c.parentElement) continue;
      var known = false;
      for (var j = 0; j < instances.length; j++) if (instances[j].canvas === c) known = true;
      if (!known) instances.push(new Network(c));
    }
    return instances.slice();
  }

  window.initHeroNetwork = init;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); });
  else init();
})();
