export function renderRing(c: CanvasRenderingContext2D, rot: number) {
    const N = 64;
    const W = c.canvas.width, faces: {
        p: number[][];
        z: number;
        col: string;
    }[] = [];
    c.clearRect(0, 0, W, W);
    const unit = (q: number[]) => { let m = Math.hypot(...q) || 1; return q.map(v => v / m); };
    for (let i = 0; i < N; i++) {
        const tailWeight = Math.min(1, Math.max(0, (i - (N - 6)) / 6));
        const join = tailWeight * tailWeight * (3 - 2 * tailWeight);
        const spin = i * 2 * Math.PI / N + rot, ca = Math.cos(spin), sa = Math.sin(spin), tilt = .80 + .13 * Math.sin(rot), cy = Math.cos(tilt), sy = Math.sin(tilt), az = -.43 + .11 * Math.cos(rot), cz = Math.cos(az), sz = Math.sin(az);
        function pt(u: number, v: number, k: number) {
            let twist = spin * .5 + rot * .5 + .05 + .12 * (u - .5) * (1 - 2 * join) + .05 * (v - .5), band = (u - .5) * 185, cross = (v - .5) * 15.4 * 70 / N, depth = (k - join) * 3.3;
            let edge = band * Math.cos(twist) + depth * Math.sin(twist), r = 223 + edge;
            let x = r * ca - cross * sa, y = r * sa + cross * ca, z = band * Math.sin(twist) + 43 * Math.sin(2 * spin + .4) + depth * Math.cos(twist);
            let hy = y * cy - z * sy, hz = y * sy + z * cy;
            return [(x * cz - hy * sz) * 1.14, (x * sz + hy * cz) * 1.14, hz * 1.06];
        }
        const rows = [];
        for (let j = 0; j <= 3; j++) {
            let u = j / 3;
            rows.push([pt(u, 0, 0), pt(u, 1, 0), pt(u, 0, 1), pt(u, 1, 1)]);
        }
        function face(p: number[][], kind: number, j: number) {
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
        if (i < 2 || i > N - 7)
            face([rows[0][0], rows[0][2], rows[0][3], rows[0][1]], 1, 0);
    }
    for (let { p, col } of faces.sort((a, b) => a.z - b.z)) {
        c.fillStyle = col;
        c.beginPath();
        p.forEach(([x, y, z], i) => { let s = W / 875 * 1090 / (1090 - z); let a = W * .5 + x * s, b = W * .50 + y * s; i ? c.lineTo(a, b) : c.moveTo(a, b); });
        c.closePath();
        c.fill();
    }
}
