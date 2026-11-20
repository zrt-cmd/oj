const c = document.querySelector('canvas'), a = c.getContext('2d', { alpha: false }), W = 1536, H = 720, T = 2 * Math.PI;
let introTime = 0, polygons = [];
a.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);
const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
function ramp(x, l, r) { return ease((x - l) / (r - l)); }
function radial(x, y, rx, ry, stops) {
    a.save();
    a.translate(x, y);
    a.scale(rx, ry);
    let gr = a.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let [s, col] of stops)
        gr.addColorStop(s, col);
    a.fillStyle = gr;
    a.fillRect(-1, -1, 2, 2);
    a.restore();
}
function poly(pts, color) {
    a.beginPath();
    a.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++)
        a.lineTo(pts[i][0], pts[i][1]);
    a.closePath();
    a.fillStyle = color;
    a.fill();
}
function mix(x, y, v) { return x + (y - x) * v; }
const clip = (v) => Math.min(1, Math.max(0, v));
// Use the same backdrop pixels from the first blade to the final live shape.
const background = document.createElement('canvas');
background.width = c.width;
background.height = c.height;
let bg = a.createLinearGradient(0, 0, W, H);
bg.addColorStop(0, '#f1f5ff');
bg.addColorStop(.35, '#e1eafa');
bg.addColorStop(.69, '#c0d1f1');
bg.addColorStop(1, '#94afd9');
a.fillStyle = bg;
a.fillRect(0, 0, W, H);
radial(1050, 248, 562, 450, [[0, 'rgba(255,255,255,.88)'], [.5, 'rgba(250,252,255,.39)'], [1, 'rgba(255,255,255,0)']]);
radial(1100, 612, 393, 29, [[0, 'rgba(24,60,134,.23)'], [.52, 'rgba(61,94,158,.10)'], [1, 'rgba(70,98,157,0)']]);
background.getContext('2d').drawImage(c, 0, 0);
function paint(m, rot, glint = 4, introOffset = 0) { a.drawImage(background, 0, 0, W, H); ribbon(m, rot, glint, 1060 + m * 16, 330 + m * 4, introOffset); }
function ribbon(m, rot, glint, X, Y, introOffset) {
    const N = 64, repair = true;
    const faces = [];
    const unit = q => { let m = Math.hypot(...q) || 1; return q.map(v => v / m); };
    for (let i = 0; i < N; i++) {
        const tailWeight = repair ? Math.min(1, Math.max(0, (i - (N - 6)) / 6)) : 0;
        const join = tailWeight * tailWeight * (3 - 2 * tailWeight);
        const spin = i * T / N + rot + introOffset, ca = Math.cos(spin), sa = Math.sin(spin), tilt = .80 + .13 * Math.sin(rot), cy = Math.cos(tilt), sy = Math.sin(tilt), az = -.43 + .11 * Math.cos(rot), cz = Math.cos(az), sz = Math.sin(az);
        // Return a blade corner on the selected sculpture, in the original camera space.
        function formPoint(form, u, v, k) {
            if (form === 5) {
                let twist = spin * .5 + rot * .5 + .05 + .12 * (u - .5) * (1 - 2 * join) + .05 * (v - .5), band = (u - .5) * 185, cross = (v - .5) * 15.4 * 70 / N, depth = (k - join) * 3.3;
                let edge = band * Math.cos(twist) + depth * Math.sin(twist), r = 223 + edge;
                let x = r * ca - cross * sa, y = r * sa + cross * ca, z = band * Math.sin(twist) + 43 * Math.sin(2 * spin + .4) + depth * Math.cos(twist);
                let hy = y * cy - z * sy, hz = y * sy + z * cy;
                const folded = [(x * cz - hy * sz) * 1.14, (x * sz + hy * cz) * 1.14, hz * 1.06];
                if (opening && introTime < 1.65) {
                    const theta = i * T / N, group = Math.floor(i / (N / 4)), seq = (i % (N / 4)) / (N / 4 - 1);
                    const arrival = [.39, .58, .75, .45][group] + .56 * seq;
                    const fly = group === 3 ? 0 : 1 - ramp(2 + introTime, arrival, arrival + 1.56 + .20 * seq);
                    const f = ramp(2 + introTime, .49 + .28 * (.5 + .5 * Math.sin(theta)), 2.54 + .28 * Math.sin(theta));
                    const bearing = theta + (v - .5) * T / N * .94, radius = 60 + 152 * u;
                    const arc = Math.sin(fly * Math.PI);
                    folded[0] = mix(radius * Math.cos(bearing), folded[0], f) + fly * [1030, 330, 235, 0][group] + arc * [95, 130, 90, 0][group];
                    folded[1] = mix(radius * Math.sin(bearing), folded[1], f) + fly * [-150 + seq * 390, -880, 920, 0][group] + arc * [-72, -28, 38, 0][group];
                    folded[2] = mix(k * 6, folded[2], f) + fly * (135 + seq * 83);
                }
                return folded;
            }
            const q = spin + (v - .5) * T / N * .86, C = Math.cos(q), S = Math.sin(q);
            const along = (i + .5 + (v - .5) * .86) / N, side = u - .5, depth = (k - join) * 3.3;
            if (form === 0) {
                const bx = 330 * C * (1 - .12 * C), by = 110 * Math.sin(2 * q) * (1 - .14 * C) - .13 * bx;
                const dx = -330 * S * (1 - .24 * C), dy = 220 * Math.cos(2 * q) * (1 - .14 * C) + 15.4 * Math.sin(2 * q) * S - .13 * dx;
                const len = Math.hypot(dx, dy);
                const twist = q * .5 + .78 + .32 * (rot - T) + .16 * side * (1 - 2 * join);
                const flat = side * 101 * Math.cos(twist) + depth * Math.sin(twist);
                return [bx + dy / len * flat, by - dx / len * flat, 66 * S + side * 101 * Math.sin(twist) + depth * Math.cos(twist)];
            }
            if (form === 1) {
                // Lay 32 blades on each page, from edge to spine to edge, in reading order.
                const span = 2 * along - 1, distance = Math.abs(span);
                const turn = Math.sin(rot - 1.4 * distance);
                const lift = span < 0 ? 1.15 + .22 * turn : .88 - .18 * turn;
                const arch = 87 * Math.sin(Math.PI * distance) + 55 * distance;
                const x = 380 * span - 75 + side * (38 + 7 * Math.cos(rot));
                const y = 56 - arch * lift + side * 138 - 32 * span;
                const z = 108 * side + 18 * distance * turn + (k - .5) * 1.8;
                // Keep the seam width in screen space, including the two outermost blades.
                const inverseScale = 1 - z / 1090;
                return [x * inverseScale, (y + (1-k) * 1.2) * inverseScale, z];
            }
            if (form === 2) {
                // Flat metallic treads advance around a tilted helical axis.
                const h = (i + .5) / N, theta = h * T * 1.55 + rot;
                const radius = 77 + side * 110, step = (v - .5) * 12;
                return [-459 + 782 * h + radius * .53 * Math.cos(theta) + step,
                    145 - 278 * h + radius * .72 * Math.sin(theta) + step * .22 + depth,
                    radius * Math.cos(theta) - step * .4 + depth * .35];
            }
            if (form === 3) {
                const curve = t => {
                    const radius = 2 + .82 * Math.cos(3 * t), x = 104 * radius * Math.cos(2 * t), y = 82 * radius * Math.sin(2 * t), z = 90 * Math.sin(3 * t);
                    const yaw = .48 * Math.sin(rot * .72), cy = Math.cos(yaw), sy = Math.sin(yaw);
                    return [x * cy + z * sy - 56, .81 * y - .41 * (z * cy - x * sy), .48 * y + .82 * (z * cy - x * sy)];
                };
                const a = curve(q), b = curve(q + .002), dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy) || 1;
                const twist = q * .5 + .18 * rot + .16 * side * (1 - 2 * join), width = side * 58 * Math.cos(twist) + depth * Math.sin(twist);
                return [a[0] + dy / n * width, a[1] - dx / n * width, a[2] + side * 58 * Math.sin(twist) + depth * Math.cos(twist)];
            }
            // An open S-wave: its two tips remain in the frame as the wave travels.
            const t = along * T, swing = t - .52 + .55 * Math.sin(rot * .62), x = -510 + 865 * along;
            const y = 90 * Math.sin(swing) - 110 * (along - .5), dy = 90 * Math.cos(swing) * T - 110;
            const bank = .78 * Math.cos(t - rot), w = side * 119 * Math.cos(bank), n = Math.hypot(865, dy);
            return [x + dy / n * w, y - 865 / n * w, 62 * Math.cos(swing) + side * 119 * Math.sin(bank) + depth];
        }
        function pt(u, v, k) {
            const p = [0, 0, 0];
            for (let f = 0; f < weights.length; f++) {
                if (weights[f] === 0)
                    continue;
                const q = formPoint(f, u, v, k);
                for (let d = 0; d < 3; d++)
                    p[d] += q[d] * weights[f];
            }
            return p;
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
            const spark = Math.max(0, 1 - Math.abs(ca - glint) / .30);
            h = Math.max(0, Math.min(1, h + m * .33 * spark * spark));
            let col = 'rgb(' + lo.map((v, k) => Math.round(v + (hi[k] - v) * h)).join(',') + ')';
            faces.push({ p, z: p.reduce((s, b) => s + b[2], 0), col });
        }
        if (weights[1] === 1) {
            // The open book faces the viewer throughout its turn. Draw each slat as one
            // top face and a narrow front lip; hidden back faces can bleed through the gaps.
            const back = rows[0], front = rows[3];
            face([back[2], front[2], front[3], back[3]], 0, 1);
            face([front[0], front[1], front[3], front[2]], 1, 3);
            continue;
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
const button = document.querySelector('button');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const labels = ['横八字', '翻书', '螺旋阶梯', '三叶结', '长波', '圆环'];
let target = 0, weights = [1, 0, 0, 0, 0, 0], from = weights.slice(), progress = 1, angle = T, spinSpeed = .46;
let frame = 0, lastTime = 0, gesture = null;
const dwellSeconds = 4, afterInputSeconds = 6;
let remaining = dwellSeconds;
const morphSeconds = 2.25, openingTurnSeconds = 2.5, openingMorphSeconds = 4.4;
let opening = !reduced.matches;
function drawOpening(dt) {
    introTime += dt;
    const elapsed = Math.max(0, introTime - openingTurnSeconds);
    const f = ease(elapsed / openingMorphSeconds);
    const base = T * ramp(2 + introTime, .55, 6.48);
    // Integrate a smooth ramp to the same cruising speed as the interactive shapes.
    const u = Math.min(1, elapsed / openingMorphSeconds);
    angle = base + .46 * (openingMorphSeconds * (u ** 3 - .5 * u ** 4) + Math.max(0, elapsed - openingMorphSeconds));
    weights = [f, 0, 0, 0, 0, 1 - f];
    paint(1, angle, 4, (.12 - .66 * base) * (1 - f));
    if (f === 1) {
        opening = false;
        button.disabled = false;
        from = weights.slice();
    }
}
let inView = false;
function wake() {
    if (!inView || document.hidden || frame)
        return;
    lastTime = performance.now();
    frame = requestAnimationFrame(tick);
}
function tick(time) {
    frame = 0;
    const lastTickStart = lastTime;
    const dt = Math.min(.06, (time - lastTickStart) / 1000);
    lastTime = time;
    if (opening) {
        drawOpening(dt);
        frame = requestAnimationFrame(tick);
        return;
    }
    if (progress === 1 && !gesture && !reduced.matches) {
        remaining -= Math.min(.25, (time - lastTickStart) / 1000);
        if (remaining <= 0)
            advance(false);
    }
    progress = reduced.matches ? 1 : Math.min(1, progress + dt / morphSeconds);
    const blend = ease(progress);
    weights = from.map((w, i) => mix(w, Number(i === target), blend));
    if (!gesture && !reduced.matches) {
        const cruise = .46 - .22 * Math.sin(Math.PI * progress) ** 2;
        spinSpeed += (cruise - spinSpeed) * (1 - Math.exp(-2.6 * dt));
        angle += spinSpeed * dt;
    }
    paint(1, angle);
    if (!document.hidden && (!reduced.matches || progress < 1))
        frame = requestAnimationFrame(tick);
}
function toggle() { advance(true); wake(); }
function advance(manual) {
    remaining = manual ? afterInputSeconds : dwellSeconds;
    from = weights.slice();
    progress = 0;
    target = (target + 1) % labels.length;
    button.setAttribute('aria-label', '当前形态：' + labels[target] + '，切换到' + labels[(target + 1) % labels.length]);
}
function hitsRibbon(x, y) {
    const rect = c.getBoundingClientRect();
    x = (x - rect.left) * W / rect.width;
    y = (y - rect.top) * H / rect.height;
    return polygons.some(({ pts }) => {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [ax, ay] = pts[i], [bx, by] = pts[j];
            const dx = bx - ax, dy = by - ay;
            const t = clip(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
            if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < 5 * W / rect.width)
                return true;
            if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax)
                inside = !inside;
        }
        return inside;
    });
}
c.onpointerdown = e => {
    if (opening || gesture || !e.isPrimary || e.button !== 0 || !hitsRibbon(e.clientX, e.clientY))
        return;
    gesture = { id: e.pointerId, startX: e.clientX, startY: e.clientY, startAngle: angle, drag: false, speed: 0, lastX: e.clientX, time: e.timeStamp };
    c.setPointerCapture(e.pointerId);
    c.style.cursor = 'grabbing';
};
c.onpointermove = e => {
    if (!gesture) {
        if (e.pointerType === 'mouse')
            c.style.cursor = hitsRibbon(e.clientX, e.clientY) ? 'grab' : '';
        return;
    }
    if (e.pointerId !== gesture.id)
        return;
    const dx = e.clientX - gesture.startX;
    if (!gesture.drag && Math.abs(dx) < 5)
        return;
    gesture.drag = true;
    const gain = 8 / c.getBoundingClientRect().width;
    const elapsed = Math.max(8, e.timeStamp - gesture.time);
    const sample = (e.clientX - gesture.lastX) * gain * 1000 / elapsed;
    gesture.speed = .45 * gesture.speed + .55 * Math.max(-4, Math.min(4, sample));
    gesture.time = e.timeStamp;
    gesture.lastX = e.clientX;
    angle = gesture.startAngle + dx * gain;
    wake();
};
function release(e) {
    if (!gesture || gesture.id !== e.pointerId)
        return;
    const g = gesture;
    remaining = afterInputSeconds;
    gesture = null;
    if (c.hasPointerCapture(e.pointerId))
        c.releasePointerCapture(e.pointerId);
    c.style.cursor = '';
    if (e.type === 'pointerup' && !g.drag && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < 7)
        toggle();
    if (g.drag)
        spinSpeed = e.type === 'pointerup' && e.timeStamp - g.time < 100 ? g.speed : 0;
    wake();
}
c.onpointerup = c.onpointercancel = c.onlostpointercapture = release;
button.onclick = toggle;
button.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')
        return;
    e.preventDefault();
    remaining = afterInputSeconds;
    angle += e.key === 'ArrowLeft' ? -.18 : .18;
    wake();
};
function applyMotion() {
    if (reduced.matches && opening) {
        opening = false;
        weights = [1, 0, 0, 0, 0, 0];
        from = weights.slice();
    }
    button.disabled = opening;
    if (opening)
        drawOpening(0);
    else
        paint(1, angle);
    wake();
}
reduced.addEventListener('change', applyMotion);
applyMotion();
new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting && entry.intersectionRatio > 0;
    if (inView)
        wake();
    else {
        cancelAnimationFrame(frame);
        frame = 0;
    }
}).observe(c);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
    }
    else
        wake();
});
