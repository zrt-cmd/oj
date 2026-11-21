(async function () {
    const scene = document.querySelector('.scene'), video = document.querySelector('video'), c = document.querySelector('canvas'), button = document.querySelector('button');
    const tex = new Image();
    tex.src = 'seal.png';
    const hint = document.querySelector('.hint');
    let toggled = false;
    const W = 1536, H = 720, T = 2 * Math.PI, a = c.getContext('2d', { alpha: false });
    let polygons = [], amount = 0, speed = 0, target = 0, phase = 1.25, request = 0, previous = 0, active = false;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let inView = false;
    // 自动形态循环：校徽⇄折环定时互换；用户点击打断并重置周期；离屏/后台/reduced-motion 暂停
    let autoTimer = 0;
    function scheduleAuto(delay) {
        clearTimeout(autoTimer);
        autoTimer = setTimeout(() => {
            if (!active || motion.matches || document.hidden || !inView) { scheduleAuto(2500); return; }
            target = 1 - target;
            button.setAttribute('aria-pressed', String(Boolean(target)));
            wake();
            scheduleAuto(target ? 8000 : 6000);
        }, delay);
    }
    const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    function ramp(x, l, r) { return ease((x - l) / (r - l)); }
    function radial(x, y, rx, ry, stops) { a.save(); a.translate(x, y); a.scale(rx, ry); let gr = a.createRadialGradient(0, 0, 0, 0, 0, 1); for (let [s, col] of stops)
        gr.addColorStop(s, col); a.fillStyle = gr; a.fillRect(-1, -1, 2, 2); a.restore(); }
    function poly(pts, color) { a.beginPath(); a.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++)
        a.lineTo(pts[i][0], pts[i][1]); a.closePath(); a.fillStyle = color; a.fill(); }
    function mix(x, y, v) { return x + (y - x) * v; }
    const clip = (v) => Math.min(1, Math.max(0, v));
    const backdrop = document.createElement('canvas');
    function resize() {
        const width = Math.max(320, Math.min(2400, Math.round(scene.clientWidth * devicePixelRatio)));
        c.width = width;
        c.height = Math.round(width * H / W);
        a.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);
        let bg = a.createLinearGradient(0, 0, W, H);
        bg.addColorStop(0, '#f1f5ff');
        bg.addColorStop(.35, '#e1eafa');
        bg.addColorStop(.69, '#c0d1f1');
        bg.addColorStop(1, '#94afd9');
        a.fillStyle = bg;
        a.fillRect(0, 0, W, H);
        radial(1050, 248, 562, 450, [[0, 'rgba(255,255,255,.88)'], [.5, 'rgba(250,252,255,.39)'], [1, 'rgba(255,255,255,0)']]);
        backdrop.width = c.width;
        backdrop.height = c.height;
        backdrop.getContext('2d').drawImage(c, 0, 0);
        if (active)
            render(amount, phase);
    }
    function drawRepairedRibbon(main, rot, X, Y) {
        const N = 64, repair = true;
        const faces = [];
        const unit = q => { let m = Math.hypot(...q) || 1; return q.map(v => v / m); };
        for (let i = 0; i < N; i++) {
            const tailWeight = repair ? Math.min(1, Math.max(0, (i - (N - 6)) / 6)) : 0;
            const join = tailWeight * tailWeight * (3 - 2 * tailWeight);
            const spin = i * 2 * Math.PI / N + rot, ca = Math.cos(spin), sa = Math.sin(spin), tilt = .80 + .13 * Math.sin(rot), cy = Math.cos(tilt), sy = Math.sin(tilt), az = -.43 + .11 * Math.cos(rot), cz = Math.cos(az), sz = Math.sin(az);
            function pt(u, v, k) {
                let twist = spin * .5 + rot * .5 + .05 + .12 * (u - .5) * (1 - 2 * join) + .05 * (v - .5), band = (u - .5) * 185, cross = (v - .5) * 15.4 * 70 / N, depth = (k - join) * 3.3;
                let edge = band * Math.cos(twist) + depth * Math.sin(twist), r = 223 + edge;
                let x = r * ca - cross * sa, y = r * sa + cross * ca, z = band * Math.sin(twist) + 43 * Math.sin(2 * spin + .4) + depth * Math.cos(twist);
                let hy = y * cy - z * sy, hz = y * sy + z * cy;
                const folded = [(x * cz - hy * sz) * 1.14, (x * sz + hy * cz) * 1.14, hz * 1.06];
                if (main === 1)
                    return folded;
                const bearing = (i + (v - .5) * .94) * T / N, radius = 60 + u * 152;
                return [mix(radius * Math.cos(bearing), folded[0], main), mix(radius * Math.sin(bearing), folded[1], main), mix(k * 6, folded[2], main)];
            }
            const rows = [];
            for (let j = 0; j <= 3; j++) {
                let u = j / 3;
                rows.push([pt(u, 0, 0), pt(u, 1, 0), pt(u, 0, 1), pt(u, 1, 1)]);
            }
            function face(p, kind, j) {
                const a = p[0], b = p[1], d = p[2], u = b.map((v, k) => v - a[k]), v = d.map((x, k) => x - a[k]);
                let [x, y, z] = unit([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
                if (z < 0) {
                    x = -x;
                    y = -y;
                    z = -z;
                }
                let l = .40 - .38 * x - .45 * y + .16 * z, shine = Math.pow(Math.max(0, -.42 * x - .64 * y + .64 * z), 13), rim = Math.pow(Math.max(0, .80 * x + .15 * y + .57 * z), 17);
                let refl = (.5 + .5 * Math.cos(spin * 2.1 + .5 + rot * .20 + j * .18)) ** 7, pale = .5 + .5 * Math.cos(spin * 1.4 - .8), lo, hi, h;
                if (join > 0) {
                    const wrappedAngle = spin - 2 * Math.PI;
                    const wrappedPale = .5 + .5 * Math.cos(wrappedAngle * 1.4 - .8);
                    const wrappedRefl = (.5 + .5 * Math.cos(wrappedAngle * 2.1 + .5 + rot * .20 + (2 - j) * .18)) ** 7;
                    pale += (wrappedPale - pale) * join;
                    refl += (wrappedRefl - refl) * join;
                }
                if (kind === 1) {
                    lo = [85, 134, 199];
                    hi = [249, 255, 255];
                    h = .42 + (.34 * shine + .19 * rim + l) * .54 + refl * .27;
                }
                else if (kind === 2) {
                    lo = [6, 20, 64];
                    hi = [109, 161, 231];
                    h = .05 + l * .89 + refl * .24;
                }
                else {
                    lo = [6 + 12 * pale, 23 + 23 * pale, 66 + 40 * pale];
                    hi = [120 + 117 * pale, 177 + 62 * pale, 251];
                    h = .85 * l + .69 * shine + .67 * rim + .28 * refl;
                }
                h = Math.max(0, Math.min(1, h));
                let col = 'rgb(' + lo.map((v, k) => Math.round(v + (hi[k] - v) * h)).join(',') + ')';
                faces.push({ p, z: p.reduce((s, b) => s + b[2], 0), col });
            }
            for (let j = 0; j < 3; j++) {
                let a = rows[j], b = rows[j + 1];
                face([a[0], a[1], b[1], b[0]], 0, j);
                face([a[2], b[2], b[3], a[3]], 0, j);
                face([a[0], b[0], b[2], a[2]], 2, j);
                face([a[1], a[3], b[3], b[1]], 1, j);
            }
            face([rows[3][0], rows[3][1], rows[3][3], rows[3][2]], 1, 3);
            if (repair && (i < 2 || i > N - 7))
                face([rows[0][0], rows[0][2], rows[0][3], rows[0][1]], 1, 0);
        }
        polygons = faces.sort((a, b) => a.z - b.z).map(({ p, col }) => {
            const pts = p.map(([x, y, z]) => { const scale = 1090 / (1090 - z); return [X + x * scale, Y + y * scale]; });
            poly(pts, col);
            return { pts };
        });
    }
    function render(main, rot) {
        if (main === 0) {
            a.drawImage(tex, 0, 0, W, H);
            polygons = [];
            return;
        }
        a.drawImage(backdrop, 0, 0, W, H);
        radial(1100, 612, 270 + 99 * main, 23 + 14 * main, [[0, 'rgba(24,60,134,.23)'], [.52, 'rgba(61,94,158,.10)'], [1, 'rgba(70,98,157,0)']]);
        const X = 1060, Y = 330, delta = 1 - ramp(main, .02, .44);
        drawRepairedRibbon(main, rot, X, Y);
        if (delta > 0) {
            const scale = 1 - .20 * (1 - delta);
            a.save();
            a.globalAlpha = delta;
            a.translate(X, Y);
            a.scale(scale, scale);
            a.beginPath();
            a.ellipse(0, 2, 218, 219, 0, 0, T);
            a.clip();
            a.drawImage(tex, -X, -Y, W, H);
            a.restore();
        }
        const overlay = 1 - ramp(main, 0, .14);
        if (overlay > 0) {
            a.save();
            a.globalAlpha = overlay;
            a.drawImage(tex, 0, 0, W, H);
            a.restore();
        }
    }
    function intersects(x, y) {
        if (amount < .34 && Math.hypot(x - 1060, y - 330) < 216 * (1 - .18 * amount))
            return true;
        return polygons.some(({ pts }) => { let inside = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            let [ax, ay] = pts[i], [bx, by] = pts[j];
            if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax)
                inside = !inside;
        } return inside; });
    }
    function tick(now) {
        const dt = Math.min(.06, Math.max(0, (now - previous) / 1000));
        previous = now;
        for (let n = 0; n < 6; n++) {
            const h = dt / 6;
            speed += (34 * (target - amount) - 10 * speed) * h;
            amount = clip(amount + speed * h);
            phase += .67 * amount * h;
        }
        if (Math.abs(target - amount) < .001 && Math.abs(speed) < .01) {
            amount = target;
            speed = 0;
        }
        render(amount, phase);
        if (amount || target)
            request = requestAnimationFrame(tick);
        else
            request = 0;
    }
    function toggle() { if (!active)
        return; toggled = true; hint.style.visibility = 'hidden'; target = 1 - target; button.setAttribute('aria-pressed', String(Boolean(target))); if (motion.matches) {
        amount = target;
        speed = 0;
        render(amount, phase);
    }
    else
        wake();
        scheduleAuto(target ? 8000 : 6000); }
    scene.addEventListener('click', e => { if (e.target === button)
        return; if (!active) {
        if (video.paused && !video.ended)
            video.play().catch(() => { });
        return;
    } const r = scene.getBoundingClientRect(); if (intersects((e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height))
        toggle(); });
    button.addEventListener('click', toggle);
    function finish(open = false) {
        if (active) return;
        active = true;
        amount = target = open ? 1 : 0;
        button.disabled = false;
        button.setAttribute('aria-pressed', String(open));
        render(amount, phase);
        c.style.visibility = 'visible';
        video.style.visibility = 'hidden';
        scene.style.cursor = 'pointer';
        if (!open && !toggled) hint.style.visibility = 'visible';
        scheduleAuto(target ? 8000 : 6000);
    }
    function wake() {
        if (!inView || document.hidden)
            return;
        if (!active) {
            if (!video.getAttribute('src'))
                video.src = 'opening.mp4?v=blades';
            void video.play().catch(error => { if (error.name !== 'AbortError')
                finish(true); });
        }
        else if (!motion.matches && (target || amount) && !request) {
            previous = performance.now();
            request = requestAnimationFrame(tick);
        }
    }
    function syncPlayback() {
        if (!inView || document.hidden || motion.matches) {
            video.pause();
            cancelAnimationFrame(request);
            request = 0;
        }
        if (motion.matches) {
            finish(true);
            amount = target;
            speed = 0;
            render(amount, phase);
        }
        wake();
    }
    await tex.decode();
    resize();
    new ResizeObserver(resize).observe(scene);
    new IntersectionObserver(([entry]) => { inView = entry.isIntersecting && entry.intersectionRatio > 0; syncPlayback(); }).observe(scene);
    document.addEventListener('visibilitychange', syncPlayback);
    motion.addEventListener('change', syncPlayback);
    video.addEventListener('error', () => finish(true));
    video.addEventListener('ended', () => finish());
})();
